"""Submit an image request to AI Horde and wait for its result."""

import asyncio
import base64
import binascii
import os
import time
from uuid import UUID

import httpx
from fastapi import HTTPException, Request

HORDE_IMAGE_MODEL = "aihorde/image"
_API_URL = "https://aihorde.net/api/v2"
_WAIT_SECONDS = 90
_POLL_SECONDS = 3
_MAX_IMAGE_BASE64_LENGTH = 12 * 1024 * 1024
_INVALID_KEY = (
    502,
    "AI Horde did not recognize HORDE_API_KEY. Copy a current key into the Dabba server environment and restart the service.",
)
_NO_WORKER = (
    503,
    "No AI Horde worker can accept this image request right now. Try again later.",
)
_REQUEST_ERRORS = {
    "InvalidAPIKey": _INVALID_KEY,
    "AnonForbidden": (
        403,
        "AI Horde requires a registered account for this request. Set HORDE_API_KEY to your account's key.",
    ),
    "SharedKeyScopeDenied": (
        403,
        "This AI Horde shared key does not allow image generation. Enable its image_generation permission in AI Horde.",
    ),
    "SharedKeyNetworkDenied": (
        403,
        "The AI Horde shared key does not allow requests from this server's network. Check the key's allowed networks in AI Horde.",
    ),
    "SharedKeyModelDenied": (
        403,
        "This AI Horde shared key restricts which models it can use. Check its model permissions or use a personal AI Horde key.",
    ),
    "SharedKeySuspended": (
        403,
        "This AI Horde shared key is suspended. Check its status in AI Horde.",
    ),
    "SharedKeyEmpty": (
        403,
        "This AI Horde shared key has no kudos remaining. Check its allowance in AI Horde.",
    ),
    "KudosUpfront": (
        403,
        "AI Horde requires more kudos to accept this image request. Check your account balance or try a smaller image.",
    ),
    "TimeoutIP": (
        503,
        "AI Horde has temporarily restricted requests from this server's IP. Wait before retrying.",
    ),
    "NoEligibleWorker": _NO_WORKER,
    "NoValidWorkers": _NO_WORKER,
    "MaintenanceMode": (503, "AI Horde is undergoing maintenance. Try again later."),
    "CorruptPrompt": (422, "AI Horde rejected the prompt under its content policy."),
    "RequestExpired": (
        504,
        "The AI Horde image job expired before it finished. Retry to start a new job.",
    ),
}


def horde_api_key() -> str:
    return os.getenv("HORDE_API_KEY", "").strip()


def _response_object(response: httpx.Response) -> dict:
    if response.is_success:
        payload = response.json()
        if not isinstance(payload, dict):
            raise ValueError("Expected an object from AI Horde")
        return payload

    # Use documented return codes only. Upstream messages may contain sensitive data.
    try:
        payload = response.json()
    except ValueError:
        payload = None
    code = payload.get("rc") if isinstance(payload, dict) else None
    if isinstance(code, str) and code in _REQUEST_ERRORS:
        raise HTTPException(*_REQUEST_ERRORS[code])
    if response.status_code == 401:
        raise HTTPException(*_INVALID_KEY)
    if response.status_code == 403:
        raise HTTPException(
            502,
            "AI Horde refused the request without specifying a reason. Verify the key and check your account's image access in AI Horde.",
        )
    if response.status_code == 429:
        raise HTTPException(
            429, "AI Horde is rate limited. Wait a moment and try again."
        )
    if response.status_code == 400:
        raise HTTPException(
            422,
            "AI Horde rejected the prompt or image settings. Try a different prompt or a smaller image.",
        )
    raise HTTPException(502, "AI Horde is temporarily unavailable. Try again later.")


def _image_result(status: dict) -> dict:
    filtered = False
    for item in status.get("generations") or []:
        if item.get("censored") or item.get("state") in {"censored", "csam"}:
            filtered = True
            continue
        if item.get("state") == "faulted":
            continue
        encoded = item.get("img")
        if not isinstance(encoded, str) or len(encoded) > _MAX_IMAGE_BASE64_LENGTH:
            continue
        try:
            decoded = base64.b64decode(encoded, validate=True)
        except binascii.Error:
            continue
        if decoded.startswith(b"\x89PNG\r\n\x1a\n"):
            mime_type = "image/png"
        elif decoded.startswith(b"\xff\xd8\xff"):
            mime_type = "image/jpeg"
        elif decoded.startswith(b"RIFF") and decoded[8:12] == b"WEBP":
            mime_type = "image/webp"
        else:
            continue
        return {
            "created": int(time.time()),
            "data": [{"b64_json": encoded, "mime_type": mime_type}],
        }
    if filtered:
        raise HTTPException(
            422, "AI Horde filtered the generated image. Try a different prompt."
        )
    raise HTTPException(
        502,
        "AI Horde did not return a usable image. Try again with a different prompt.",
    )


async def generate_horde_image(
    request: Request, prompt: str, key: str, size: str
) -> dict:
    width, height = map(int, size.split("x"))
    payload = {
        "prompt": prompt,
        "models": ["AlbedoBase XL (SDXL)", "SDXL 1.0"],
        "params": {"width": width, "height": height, "steps": 25, "n": 1},
        "nsfw": False,
        "censor_nsfw": True,
        "r2": False,
        "shared": False,
    }
    headers = {"apikey": key, "Client-Agent": "Dabba:1.0:github.com/HasheemYodhin/ai"}
    job_id = None
    finished = False
    async with httpx.AsyncClient(
        base_url=_API_URL, headers=headers, timeout=10
    ) as client:
        try:
            async with asyncio.timeout(_WAIT_SECONDS):
                submitted = _response_object(
                    await client.post("generate/async", json=payload)
                )
                job_id = str(UUID(submitted["id"]))
                while True:
                    if await request.is_disconnected():
                        raise HTTPException(499, "Image generation stopped.")
                    status = _response_object(
                        await client.get(f"generate/check/{job_id}")
                    )
                    if status.get("faulted"):
                        finished = True
                        raise HTTPException(
                            502,
                            "AI Horde could not finish the image request. Try again.",
                        )
                    if status.get("done"):
                        finished = True
                        result = _response_object(
                            await client.get(f"generate/status/{job_id}")
                        )
                        return _image_result(result)
                    await asyncio.sleep(_POLL_SECONDS)
        except TimeoutError:
            raise HTTPException(
                504,
                "AI Horde did not finish within 90 seconds. Try again when its queue is less busy.",
            ) from None
        except (httpx.HTTPError, KeyError, TypeError, ValueError, AttributeError):
            raise HTTPException(
                502, "AI Horde did not respond as expected. Try again later."
            ) from None
        finally:
            if job_id and not finished:
                try:
                    await client.delete(f"generate/status/{job_id}", timeout=3)
                except httpx.HTTPError:
                    pass
