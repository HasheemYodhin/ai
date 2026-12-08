"""
Image generation endpoint — OpenAI-compatible POST /v1/images/generations.

AI Horde is available when explicitly selected and HORDE_API_KEY is set.

Provider priority (first with a configured key wins):
  1. NVIDIA NIM (FLUX.1-dev) — uses the existing NVIDIA API key, no extra signup needed.
  2. Google Imagen 3           — high quality, requires a Google AI Studio key.
  3. OpenAI DALL-E / gpt-image-1  — classic fallback (if billing not exhausted).
  4. Hugging Face              — free-tier fallback.

HF model priority (first actively-served wins):
  1. black-forest-labs/FLUX.1-dev
  2. stabilityai/stable-diffusion-xl-base-1.0
  3. stabilityai/stable-diffusion-3.5-medium
"""

from __future__ import annotations

import asyncio
import base64
import time
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from dabba.api.horde_images import (
    HORDE_IMAGE_MODEL,
    cancel_horde_image,
    check_horde_image,
    generate_horde_image,
    horde_api_key,
    horde_image_client,
    horde_image_result,
    horde_job_ticket,
    submit_horde_image,
    verify_horde_job_ticket,
)
from dabba.platform.provider_gateway import normalize_provider_error
from dabba.providers.nvidia_provider import FLUX_IMAGE_MODEL


class ImageGenerationRequest(BaseModel):
    prompt: str
    model: Optional[str] = None
    size: Optional[
        Literal[
            "auto",
            "256x256",
            "512x512",
            "768x512",
            "1024x1024",
            "1024x1792",
            "1792x1024",
            "1024x1536",
            "1536x1024",
        ]
    ] = "1024x1024"
    n: int = 1


# ── NVIDIA NIM Image (FLUX.1-dev via NvidiaProvider) ─────────────────────────


def _generate_via_nvidia(prompt: str, api_key: str, n: int) -> dict:
    """
    Delegates to NvidiaProvider.generate_image() — single source of truth.
    """
    from dabba.providers.nvidia_provider import NvidiaProvider

    return NvidiaProvider().generate_image(prompt, api_key, n)


# ── Google Imagen ─────────────────────────────────────────────────────────────


def _generate_via_google_imagen(prompt: str, api_key: str, n: int) -> dict:
    """
    Generate images via Google's Imagen 3 model using the Gemini API.
    """
    import requests

    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"imagen-3.0-generate-002:predict?key={api_key}"
    )
    payload = {
        "instances": [{"prompt": prompt}],
        "parameters": {"sampleCount": max(1, min(n, 4))},
    }
    resp = requests.post(url, json=payload, timeout=90)

    if resp.status_code != 200:
        try:
            err = resp.json()
            msg = err.get("error", {}).get("message", resp.text)
        except Exception:
            msg = resp.text or f"HTTP {resp.status_code}"
        raise RuntimeError(f"Google Imagen error: {msg}")

    data = resp.json()
    images = []
    for prediction in data.get("predictions", []):
        b64 = prediction.get("bytesBase64Encoded", "")
        if b64:
            images.append({"b64_json": b64})

    if not images:
        raise RuntimeError("Google Imagen returned no images")

    return {"created": int(time.time()), "data": images}


# ── OpenAI DALL-E ─────────────────────────────────────────────────────────────


def _generate_via_openai(
    prompt: str, api_key: str, model: str, size: str, n: int
) -> dict:
    from openai import OpenAI

    client = OpenAI(api_key=api_key, timeout=60.0)
    resp = client.images.generate(model=model, prompt=prompt, size=size, n=n)

    images = []
    for item in resp.data:
        entry = {}
        b64 = getattr(item, "b64_json", None)
        url = getattr(item, "url", None)
        if b64:
            entry["b64_json"] = b64
        if url:
            entry["url"] = url
        images.append(entry)
    return {"created": resp.created, "data": images}


# ── Hugging Face fallback ─────────────────────────────────────────────────────

_HF_IMAGE_MODEL_PRIORITY = [
    "black-forest-labs/FLUX.1-dev",
    "stabilityai/stable-diffusion-xl-base-1.0",
    "stabilityai/stable-diffusion-3.5-medium",
]


def _generate_via_huggingface(prompt: str, hf_token: str, model: str) -> dict:
    import requests

    resp = requests.post(
        f"https://router.huggingface.co/models/{model}",
        headers={"Authorization": f"Bearer {hf_token}"},
        json={"inputs": prompt, "provider": "auto"},
        timeout=120,
    )

    content_type = resp.headers.get("content-type", "")
    if resp.status_code == 200 and content_type.startswith("image/"):
        b64 = base64.b64encode(resp.content).decode("ascii")
        return {"created": int(time.time()), "data": [{"b64_json": b64}]}

    try:
        err = resp.json()
        message = err.get("error") or str(err)
        if err.get("estimated_time"):
            message += (
                f" (model cold-starting, retry in ~{int(err['estimated_time'])}s)"
            )
    except Exception:
        message = resp.text or f"HTTP {resp.status_code}"
    raise RuntimeError(message)


def _generate_via_huggingface_with_fallbacks(
    prompt: str, hf_token: str, requested_model: str | None
) -> dict:
    candidates = []
    if requested_model:
        candidates.append(requested_model)
    for m in _HF_IMAGE_MODEL_PRIORITY:
        if m not in candidates:
            candidates.append(m)

    errors = []
    for model in candidates:
        try:
            return _generate_via_huggingface(prompt, hf_token, model)
        except RuntimeError as exc:
            errors.append(f"{model}: {exc}")

    raise RuntimeError("All HF models failed: " + " | ".join(errors))


# ── Router ────────────────────────────────────────────────────────────────────


def create_image_router() -> APIRouter:
    router = APIRouter(prefix="/v1", tags=["images"])

    @router.post("/images/generations")
    async def generate_images(
        req: ImageGenerationRequest, request: Request, async_job: bool = False
    ):
        prompt = req.prompt.strip()
        if not prompt:
            raise HTTPException(status_code=400, detail="prompt cannot be empty")

        if req.model and req.model.casefold() == HORDE_IMAGE_MODEL:
            key = horde_api_key()
            if not key:
                raise HTTPException(
                    400, "AI Horde needs HORDE_API_KEY on the Dabba server."
                )
            if len(prompt) > 10_000 or req.n != 1:
                raise HTTPException(
                    422,
                    "AI Horde accepts prompts up to 10,000 characters and generates one image per request.",
                )
            size = "768x512" if req.size in {None, "auto"} else req.size
            if async_job:
                owner = request.state.dabba_user["id"]
                async with horde_image_client(key) as client:
                    job_id = await submit_horde_image(client, prompt, size)
                return JSONResponse(
                    {"jobId": horde_job_ticket(job_id, owner, key)}, status_code=202
                )
            return await generate_horde_image(request, prompt, key, size)

        from dabba.api.agent_endpoints import _get_agent_proxy

        proxy = _get_agent_proxy()
        registry = proxy._get_provider_registry()
        nvidia_key, _ = registry.resolve_api_key(FLUX_IMAGE_MODEL)
        if req.model and req.model.casefold() == FLUX_IMAGE_MODEL:
            if not nvidia_key:
                raise HTTPException(
                    400,
                    "FLUX.1-dev needs an NVIDIA API key. Add it in Settings → API Keys → NVIDIA or set NVIDIA_API_KEY on the server.",
                )
            if len(prompt) > 10_000:
                raise HTTPException(
                    422, "FLUX.1-dev accepts prompts up to 10,000 characters."
                )
            try:
                return await asyncio.to_thread(
                    _generate_via_nvidia, prompt, nvidia_key, 1
                )
            except Exception as exc:
                failure = normalize_provider_error(
                    exc, provider="nvidia", model=FLUX_IMAGE_MODEL
                )
                detail = failure.message
                if failure.code == "provider_authentication":
                    detail = "NVIDIA rejected the image request. Check that your NVIDIA API key has access to FLUX.1-dev."
                raise HTTPException(failure.status_code, detail) from None

        keys = registry.config.api_keys
        google_key = keys.get("google", "")
        openai_key = keys.get("openai", "")
        hf_key = keys.get("huggingface", "")

        if not nvidia_key and not google_key and not openai_key and not hf_key:
            raise HTTPException(
                status_code=400,
                detail=(
                    "No image-generation provider configured. "
                    "Your NVIDIA key will be used automatically — "
                    "set it via Settings → API Keys → NVIDIA."
                ),
            )

        errors = []
        is_explicit_hf = req.model and req.model.startswith("hf/")
        is_explicit_openai = req.model and (
            req.model.startswith("dall-e") or req.model.startswith("gpt-image")
        )

        # 1. NVIDIA NIM FLUX.1-dev — uses existing NVIDIA key, no extra signup
        if nvidia_key and not is_explicit_hf and not is_explicit_openai:
            try:
                return await asyncio.to_thread(
                    _generate_via_nvidia, prompt, nvidia_key, max(1, min(req.n, 1))
                )
            except Exception as exc:
                errors.append(
                    f"NVIDIA (FLUX.1-dev): {normalize_provider_error(exc).message}"
                )

        # 2. Google Imagen 3 — best quality (needs Google AI Studio key)
        if google_key and not is_explicit_hf and not is_explicit_openai:
            try:
                return await asyncio.to_thread(
                    _generate_via_google_imagen,
                    prompt,
                    google_key,
                    max(1, min(req.n, 4)),
                )
            except Exception as exc:
                errors.append(f"Google Imagen: {normalize_provider_error(exc).message}")

        # 3. OpenAI DALL-E / gpt-image-1
        if openai_key and not is_explicit_hf:
            try:
                return await asyncio.to_thread(
                    _generate_via_openai,
                    prompt,
                    openai_key,
                    req.model or "gpt-image-1",
                    req.size or "1024x1024",
                    max(1, min(req.n, 4)),
                )
            except Exception as exc:
                errors.append(f"OpenAI: {normalize_provider_error(exc).message}")

        # 4. Hugging Face — free-tier fallback
        if hf_key:
            explicit_hf_model = req.model[3:] if is_explicit_hf else None
            try:
                return await asyncio.to_thread(
                    _generate_via_huggingface_with_fallbacks,
                    prompt,
                    hf_key,
                    explicit_hf_model,
                )
            except Exception as exc:
                errors.append(f"Hugging Face: {normalize_provider_error(exc).message}")

        raise HTTPException(
            status_code=502, detail="Image generation failed — " + " | ".join(errors)
        )

    def horde_job_credentials(request: Request) -> tuple[str, str]:
        key = horde_api_key()
        if not key:
            raise HTTPException(503, "AI Horde is no longer configured on this server.")
        ticket = request.headers.get("x-dabba-image-job", "")
        job_id = verify_horde_job_ticket(ticket, request.state.dabba_user["id"], key)
        return key, job_id

    @router.get("/images/horde/job")
    async def horde_image_job(request: Request):
        key, job_id = horde_job_credentials(request)
        async with horde_image_client(key) as client:
            status = await check_horde_image(client, job_id)
            if status.get("done"):
                return {
                    "status": "completed",
                    **await horde_image_result(client, job_id),
                }
        return {
            "status": "generating" if (status.get("processing") or 0) > 0 else "queued"
        }

    @router.delete("/images/horde/job", status_code=204)
    async def cancel_horde_image_job(request: Request):
        key, job_id = horde_job_credentials(request)
        async with horde_image_client(key) as client:
            await cancel_horde_image(client, job_id)
        return Response(status_code=204)

    return router
