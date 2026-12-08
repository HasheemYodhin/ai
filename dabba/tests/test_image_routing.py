import asyncio
import base64
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
import requests
from fastapi import HTTPException, Request
from fastapi.testclient import TestClient

from dabba.api import agent_endpoints, horde_images
from dabba.api.image_endpoints import ImageGenerationRequest, create_image_router
from dabba.api.server import create_app
from dabba.platform.services import IdentityService
from dabba.providers.nvidia_provider import FLUX_IMAGE_MODEL
from dabba.providers.registry import ProviderRegistry


def test_horde_queue_uses_one_submission_and_binds_jobs_to_the_account(monkeypatch):
    job_id = "d80ada21-25e7-4f9c-b166-c94d485e00ab"
    encoded = base64.b64encode(b"RIFF\x04\x00\x00\x00WEBP").decode()
    calls = []
    checks = iter([{"done": False}, {"done": False, "processing": 1}, {"done": True}])

    def upstream(request):
        calls.append(request.method)
        if request.method == "POST":
            return httpx.Response(202, json={"id": job_id})
        if request.method == "DELETE":
            return httpx.Response(404, json={"rc": "RequestNotFound"})
        if "/generate/check/" in request.url.path:
            return httpx.Response(200, json=next(checks))
        assert request.url.path == f"/api/v2/generate/status/{job_id}"
        return httpx.Response(200, json={"generations": [{"img": encoded}]})

    monkeypatch.setenv("HORDE_API_KEY", "fixture-horde-key")
    monkeypatch.setattr(
        IdentityService, "authenticate", lambda _, token: {"id": token, "role": "admin"}
    )
    async_client = httpx.AsyncClient
    monkeypatch.setattr(
        horde_images.httpx,
        "AsyncClient",
        lambda **kwargs: async_client(
            **kwargs, transport=httpx.MockTransport(upstream)
        ),
    )
    client = TestClient(create_app(model_engine=Mock()))
    owner = {"Authorization": "Bearer owner"}
    response = client.post(
        "/v1/images/generations?async_job=true",
        headers=owner,
        json={"prompt": "A mountain", "model": horde_images.HORDE_IMAGE_MODEL},
    )
    assert response.status_code == 202
    assert "fixture-horde-key" not in response.text
    ticket = response.json()["jobId"]
    headers = {**owner, "X-Dabba-Image-Job": ticket}
    path = "/v1/images/horde/job"

    assert client.get(path, headers={"X-Dabba-Image-Job": ticket}).status_code == 401
    assert (
        client.delete(
            path, headers={**headers, "Authorization": "Bearer other"}
        ).status_code
        == 404
    )
    assert (
        client.get(
            path, headers={**owner, "X-Dabba-Image-Job": ticket + "bad"}
        ).status_code
        == 404
    )
    assert calls == ["POST"]
    assert client.get(path, headers=headers).json() == {"status": "queued"}
    assert client.get(path, headers=headers).json() == {"status": "generating"}
    result = client.get(path, headers=headers).json()
    assert result["status"] == "completed"
    assert result["data"] == [{"b64_json": encoded, "mime_type": "image/webp"}]
    assert client.delete(path, headers=headers).status_code == 204
    assert calls == ["POST", "GET", "GET", "GET", "GET", "DELETE"]


@pytest.mark.parametrize(
    ("upstream_status", "code", "expected_status", "detail"),
    [
        (401, "InvalidAPIKey", 502, "did not recognize HORDE_API_KEY"),
        (403, "SharedKeyScopeDenied", 403, "does not allow image generation"),
        (
            403,
            "SharedKeyNetworkDenied",
            403,
            "does not allow requests from this server's network",
        ),
        (403, "KudosUpfront", 403, "requires more kudos"),
        (403, "TimeoutIP", 503, "restricted requests from this server's IP"),
        (403, "NoEligibleWorker", 503, "No AI Horde worker"),
        (400, "MaintenanceMode", 503, "undergoing maintenance"),
        (400, "CorruptPrompt", 422, "rejected the prompt"),
        (403, "unrecognized-fixture", 502, "without specifying a reason"),
        (403, ["InvalidAPIKey"], 502, "without specifying a reason"),
        (403, None, 502, "without specifying a reason"),
    ],
)
def test_horde_explains_known_refusals_without_exposing_provider_details(
    upstream_status, code, expected_status, detail
):
    secret = "fixture-private-upstream-detail"
    response = (
        httpx.Response(upstream_status, text=secret)
        if code is None
        else httpx.Response(upstream_status, json={"rc": code, "message": secret})
    )

    with pytest.raises(HTTPException) as error:
        horde_images._response_object(response)

    assert error.value.status_code == expected_status
    assert detail in error.value.detail
    assert secret not in error.value.detail
    assert "unrecognized-fixture" not in error.value.detail


@pytest.mark.parametrize("status", [200, 403])
def test_explicit_flux_uses_render_key_and_image_api(monkeypatch, status):
    registry = ProviderRegistry.__new__(ProviderRegistry)
    registry.config = SimpleNamespace(api_keys={"openai": "unrelated-test"})
    monkeypatch.setenv("NVIDIA_API_KEY", "nvidia-test")
    proxy = SimpleNamespace(_get_provider_registry=lambda: registry)
    monkeypatch.setattr(agent_endpoints, "_get_agent_proxy", lambda: proxy)

    def generate(url, *, headers, json, timeout):
        assert url == f"https://ai.api.nvidia.com/v1/genai/{FLUX_IMAGE_MODEL}"
        assert headers["Authorization"] == "Bearer nvidia-test"
        assert json == {"prompt": "A mountain", "seed": 0, "steps": 50}
        return SimpleNamespace(
            status_code=status,
            json=lambda: (
                {"artifacts": [{"base64": "image"}]}
                if status == 200
                else {"detail": "upstream error with sensitive data"}
            ),
        )

    monkeypatch.setattr(requests, "post", generate)
    generate_images = create_image_router().routes[0].endpoint
    request = ImageGenerationRequest(prompt="A mountain", model=FLUX_IMAGE_MODEL)
    if status == 200:
        assert asyncio.run(generate_images(request, Request({"type": "http"})))[
            "data"
        ] == [{"b64_json": "image"}]
    else:
        with pytest.raises(
            HTTPException, match="NVIDIA rejected the image request"
        ) as error:
            asyncio.run(generate_images(request, Request({"type": "http"})))
        assert error.value.status_code == 401
        assert "sensitive data" not in error.value.detail


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "scenario", ["success", "missing_key", "rejected", "filtered", "stopped", "timeout"]
)
async def test_explicit_horde_routes_and_cancels_jobs(monkeypatch, scenario):
    job_id = "d80ada21-25e7-4f9c-b166-c94d485e00ab"
    fake_key = "fixture-horde-key"
    encoded = base64.b64encode(b"RIFF\x04\x00\x00\x00WEBP").decode()
    calls = []

    def upstream(request):
        endpoint = (request.method, request.url.path)
        calls.append(endpoint)
        assert request.headers["apikey"] == fake_key
        assert request.headers["client-agent"].startswith("Dabba:")
        if endpoint == ("POST", "/api/v2/generate/async"):
            assert json.loads(request.content) == {
                "prompt": "A mountain",
                "models": ["AlbedoBase XL (SDXL)", "SDXL 1.0"],
                "params": {"width": 768, "height": 512, "steps": 25, "n": 1},
                "nsfw": False,
                "censor_nsfw": True,
                "r2": False,
                "shared": False,
            }
            if scenario == "rejected":
                return httpx.Response(401, json={"message": fake_key})
            return httpx.Response(202, json={"id": job_id})
        if endpoint == ("GET", f"/api/v2/generate/check/{job_id}"):
            return httpx.Response(
                200, json={"done": scenario in {"success", "filtered"}}
            )
        if endpoint == ("GET", f"/api/v2/generate/status/{job_id}"):
            return httpx.Response(
                200,
                json={
                    "generations": [
                        {"img": encoded, "censored": scenario == "filtered"}
                    ]
                },
            )
        assert endpoint == ("DELETE", f"/api/v2/generate/status/{job_id}")
        return httpx.Response(200)

    if scenario == "missing_key":
        monkeypatch.delenv("HORDE_API_KEY", raising=False)
    else:
        monkeypatch.setenv("HORDE_API_KEY", fake_key)
    async_client = httpx.AsyncClient
    monkeypatch.setattr(
        horde_images.httpx,
        "AsyncClient",
        lambda **kwargs: async_client(
            **kwargs, transport=httpx.MockTransport(upstream)
        ),
    )
    monkeypatch.setattr(
        horde_images, "_WAIT_SECONDS", 0.01 if scenario == "timeout" else 2
    )
    request = SimpleNamespace(
        is_disconnected=AsyncMock(return_value=scenario == "stopped")
    )
    generate_images = create_image_router().routes[0].endpoint
    payload = ImageGenerationRequest(
        prompt=" A mountain ", model=horde_images.HORDE_IMAGE_MODEL, size="auto"
    )

    if scenario == "success":
        result = await generate_images(payload, request)
        assert result["data"] == [{"b64_json": encoded, "mime_type": "image/webp"}]
        assert [method for method, _ in calls] == ["POST", "GET", "GET"]
        return

    with pytest.raises(HTTPException) as error:
        await generate_images(payload, request)
    assert (
        error.value.status_code
        == {
            "missing_key": 400,
            "rejected": 502,
            "filtered": 422,
            "stopped": 499,
            "timeout": 504,
        }[scenario]
    )
    assert fake_key not in error.value.detail
    expected_calls = {
        "missing_key": [],
        "rejected": ["POST"],
        "filtered": ["POST", "GET", "GET"],
        "stopped": ["POST", "DELETE"],
        "timeout": ["POST", "GET", "DELETE"],
    }
    assert [method for method, _ in calls] == expected_calls[scenario]
    if scenario == "filtered":
        assert "filtered the generated image" in error.value.detail
