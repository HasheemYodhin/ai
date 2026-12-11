import asyncio
import json
from threading import Event
from types import SimpleNamespace

import httpx
import openai
import pytest

from dabba.agent.mcp_handler import McpHandler
from dabba.api import agent_endpoints
from dabba.platform import core
from dabba.platform.provider_gateway import ProviderFailure
from dabba.providers.base import ReasoningDelta
from dabba.providers.registry import ProviderRegistry


FREEMODEL_HOST = (
    "freemodel/glm-5.3-flash",
    "glm-5.3-flash",
    "https://freemodel.in/v1",
    "FREEMODEL_API_KEY",
)


@pytest.fixture(
    params=[
        (
            "vyceai/glm-5.3-flash",
            "glm-5.3-flash",
            "https://vyceai.com/v1",
            "VYCEAI_API_KEY",
        ),
        (
            "gemini-4-hydrogen",
            "gemini-4-hydrogen",
            "https://generativelanguage.googleapis.com/v1beta/openai",
            "GEMINI_API_KEY",
        ),
        FREEMODEL_HOST,
    ]
)
def hosted(request, monkeypatch, tmp_path):
    model, upstream_model, base_url, env = request.param
    monkeypatch.setenv(env, "test-key")
    monkeypatch.setattr(
        core,
        "_default_store",
        core.PlatformStore(tmp_path / "platform.db", postgres_url=""),
    )
    registry = ProviderRegistry(
        SimpleNamespace(
            api_endpoint="http://localhost:8080", api_keys={}, default_model=model
        ),
    )
    requests = []
    real_client = openai.OpenAI

    def handle(request):
        assert str(request.url) == f"{base_url}/chat/completions"
        assert request.headers["authorization"] == "Bearer test-key"
        body = json.loads(request.content)
        requests.append(body)
        expected = upstream_model
        if model.startswith("gemini") and body["messages"] == [
            {"role": "user", "content": "Reply OK."}
        ]:
            expected = "gemini-3.5-flash-lite"
        assert body["model"] == expected
        if model.startswith("vyceai/") and body["messages"] == [
            {"role": "user", "content": "Reject test"}
        ]:
            return httpx.Response(
                403, json={"error": {"message": "Account verification required"}}
            )
        if model.startswith("freemodel/"):
            simulated_failure = {
                "Verification required": (403, "telegram_verification_required"),
                "Missing scope": (403, "insufficient_scope"),
                "Quota exhausted": (402, "tokens_exhausted"),
            }.get(body["messages"][-1]["content"])
            if simulated_failure:
                status, code = simulated_failure
                return httpx.Response(
                    status,
                    json={"error": {"message": "Upstream diagnostic", "code": code}},
                )
        common = {"id": "response", "created": 1, "model": body["model"]}
        usage = {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5}
        if not body.get("stream"):
            return httpx.Response(
                200,
                json={
                    **common,
                    "object": "chat.completion",
                    "usage": usage,
                    "choices": [
                        {
                            "index": 0,
                            "finish_reason": "stop",
                            "message": {"role": "assistant", "content": "OK"},
                        }
                    ],
                },
            )
        deltas = [
            {"reasoning_content": "Working"},
            {"content": "Checking"},
            {
                "tool_calls": [
                    {
                        "index": 0,
                        "id": "call-1",
                        "type": "function",
                        "function": {"name": "get_weather", "arguments": '{"city": '},
                    }
                ]
            },
            {"tool_calls": [{"index": 0, "function": {"arguments": '"Paris"}'}}]},
        ]
        if not body.get("tools"):
            deltas = deltas[:2]
        frames = [
            {
                **common,
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": delta}],
            }
            for delta in deltas
        ]
        frames.append(
            {
                **common,
                "object": "chat.completion.chunk",
                "choices": [
                    {
                        "index": 0,
                        "delta": {},
                        "finish_reason": "tool_calls"
                        if body.get("tools")
                        else "length",
                    }
                ],
            }
        )
        frames.append(
            {**common, "object": "chat.completion.chunk", "choices": [], "usage": usage}
        )
        return httpx.Response(
            200,
            headers={"Content-Type": "text/event-stream"},
            text="".join(f"data: {json.dumps(frame)}\n\n" for frame in frames)
            + "data: [DONE]\n\n",
        )

    monkeypatch.setattr(
        openai,
        "OpenAI",
        lambda **kwargs: real_client(
            **kwargs,
            http_client=httpx.Client(transport=httpx.MockTransport(handle)),
        ),
    )
    return registry, model, requests


def test_hosted_provider_catalog_and_chat(hosted, monkeypatch):
    registry, model, requests = hosted
    proxy = SimpleNamespace(
        _get_provider_registry=lambda: registry, cli_config=registry.config
    )
    monkeypatch.setattr(agent_endpoints, "_get_agent_proxy", lambda: proxy)
    routes = {
        route.endpoint.__name__: route.endpoint
        for route in agent_endpoints.create_agent_router().routes
    }
    catalog = asyncio.run(routes["agent_models"]())["models"]
    entry = next(item for item in catalog if item["id"] == model)
    assert entry["has_key"] and entry["provider"] == registry.provider_name(model)
    assert not {"gemini-2.0-flash", "gemini-2.5-pro"} & {item["id"] for item in catalog}
    assert registry.provider_name("gemini-2.5-pro") == "google"

    usage = {}
    assert (
        registry.chat([{"role": "user", "content": "Hello"}], model, usage_out=usage)
        == "OK"
    )
    assert usage == {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5}
    assert requests[0].get("reasoning_effort") == (
        "medium" if model.startswith("gemini") else None
    )

    status = asyncio.run(routes["list_api_keys"]())["providers"]
    assert {
        "provider": entry["provider"],
        "hasKey": True,
        "fromEnvironment": True,
    } in status
    verified = asyncio.run(
        routes["test_api_key"](
            agent_endpoints.VerifyApiKeyRequest(provider=entry["provider"])
        )
    )
    assert verified["model"].startswith(("gemini-", "vyceai/", "freemodel/"))
    if model.startswith("freemodel/"):
        assert {item["id"] for item in catalog if item["provider"] == "freemodel"} == {
            "freemodel/claude-haiku-5.5",
            "freemodel/deepseek-v4.1-flash-1017",
            "freemodel/glm-5.3-flash",
            "freemodel/gpt-6.2-astra",
            "freemodel/grok-4.7",
        }
        assert requests[-1]["max_tokens"] == 2048


def test_hosted_provider_streaming_tool_call(hosted):
    registry, model, requests = hosted
    usage = {}
    output = list(
        registry.stream_chat(
            [
                {"role": "system", "content": "Instructions"},
                {"role": "user", "content": "Weather?"},
            ],
            model,
            tools=[{"name": "get_weather"}],
            include_reasoning=True,
            usage_out=usage,
        )
    )
    assert isinstance(output[0], ReasoningDelta)
    assert output[1] == "Checking"
    assert '"arguments": {"city": "Paris"}' in output[2]
    assert McpHandler().parse_tool_calls(output[2])[0].tool_name == "get_weather"
    assert requests[0]["messages"][0]["role"] == "system"
    assert (
        requests[0]["stream"]
        and requests[0]["tools"][0]["function"]["name"] == "get_weather"
    )
    assert usage["total_tokens"] == 5

    cancel = Event()
    cancel.set()
    assert list(registry.stream_chat([], model, cancel_event=cancel)) == []
    assert len(requests) == 1


def test_vyceai_rejection_identifies_the_provider(hosted):
    registry, model, _ = hosted
    if not model.startswith("vyceai/"):
        return
    with pytest.raises(ProviderFailure, match="VyceAI rejected the request"):
        registry.chat([{"role": "user", "content": "Reject test"}], model)


def test_hosted_stream_preserves_output_limit_finish(hosted):
    registry, model, _ = hosted
    finish_out = {}
    output = list(
        registry.stream_chat(
            [{"role": "user", "content": "Write a long reply."}],
            model,
            max_tokens=5,
            finish_out=finish_out,
        )
    )
    assert output == ["Checking"]
    assert finish_out["reason"] == "length"


@pytest.mark.parametrize("hosted", [FREEMODEL_HOST], indirect=True)
@pytest.mark.parametrize(
    ("prompt", "message"),
    [
        ("Verification required", "Complete Telegram verification"),
        ("Missing scope", "inference scope"),
        ("Quota exhausted", "Check your FreeModel token balance"),
    ],
)
def test_freemodel_returns_actionable_errors_without_retry(hosted, prompt, message):
    registry, model, requests = hosted
    with pytest.raises(ProviderFailure, match=message) as error:
        registry.chat([{"role": "user", "content": prompt}], model)
    assert "Upstream diagnostic" not in str(error.value)
    assert not error.value.retryable
    assert len(requests) == 1
