"""product-shot: generative scenes around a hero product that is never hallucinated.

One synchronous endpoint. The caller sends three passes rendered by three.js at
the output size (a beauty render of the product alone on transparency, a depth
pass and a lit scene render the edges are traced from) plus a prompt. SDXL
driven by a depth ControlNet and a Canny ControlNet invents the surroundings,
then ``compose.hero_lock`` relights them and pastes the clean product render
back through its mask. The SSIM inside the mask is measured on the encoded
output and any shot below ``FIDELITY_THRESHOLD`` is refused, not delivered.

Models (all permissive for commercial use, see README.md):
  SDXL base 1.0            CreativeML Open RAIL++-M
  controlnet-depth-sdxl    Apache-2.0
  controlnet-canny-sdxl    Apache-2.0

Environment:
  API_KEY            bearer token callers must send (required)
  WEIGHTS_DIR        HuggingFace cache dir holding the checkpoints
  SDXL_MODEL, DEPTH_CONTROLNET, CANNY_CONTROLNET, VAE_MODEL   model ids
  PRODUCT_SHOT_DEVICE  cuda (default when available) or cpu
  MAX_CONCURRENT     simultaneous generations (default 1)
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import logging
import os
import threading
import time
from contextlib import asynccontextmanager
from typing import Optional

import numpy as np
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from PIL import Image
from pydantic import BaseModel, Field

import compose
from tracing import install_tracing
from worker_security import require_api_key, safe_error

log = logging.getLogger("product-shot")
logging.basicConfig(level=logging.INFO)

API_KEY = os.environ.get("API_KEY", "")
SDXL_MODEL = os.environ.get("SDXL_MODEL", "stabilityai/stable-diffusion-xl-base-1.0")
DEPTH_CONTROLNET = os.environ.get("DEPTH_CONTROLNET", "diffusers/controlnet-depth-sdxl-1.0")
CANNY_CONTROLNET = os.environ.get("CANNY_CONTROLNET", "diffusers/controlnet-canny-sdxl-1.0")
VAE_MODEL = os.environ.get("VAE_MODEL", "madebyollin/sdxl-vae-fp16-fix")
MAX_CONCURRENT = int(os.environ.get("MAX_CONCURRENT", "1"))
DEPTH_SCALE = 0.55
CANNY_SCALE = 0.35
GUIDANCE = 6.0

STYLE_SUFFIX = (
    "professional commercial product photography, soft studio lighting, "
    "photorealistic, sharp focus, the product is in the centre of the frame"
)
BASE_NEGATIVE = (
    "text, watermark, logo, caption, people, hands, extra products, duplicate object, "
    "blurry, low quality, distorted, deformed, cartoon"
)

_pipe = None
_device = "cpu"
_load_lock = threading.Lock()
_sem: Optional[asyncio.Semaphore] = None
_run_lock = threading.Lock()


def _pick_device() -> str:
    import torch

    want = os.environ.get("PRODUCT_SHOT_DEVICE", "").strip().lower()
    if want in ("cpu", "cuda"):
        return want
    return "cuda" if torch.cuda.is_available() else "cpu"


def load_pipeline():
    """Load SDXL with both ControlNets once. Safe to call repeatedly."""
    global _pipe, _device
    with _load_lock:
        if _pipe is not None:
            return _pipe
        import torch
        from diffusers import AutoencoderKL, ControlNetModel, StableDiffusionXLControlNetPipeline

        _device = _pick_device()
        dtype = torch.float16 if _device == "cuda" else torch.float32
        cache = os.environ.get("WEIGHTS_DIR") or None
        variant = "fp16" if dtype == torch.float16 or os.environ.get("USE_FP16_FILES") == "1" else None
        kw = {"cache_dir": cache} if cache else {}
        t0 = time.time()
        depth = ControlNetModel.from_pretrained(DEPTH_CONTROLNET, torch_dtype=dtype, variant=variant, **kw)
        canny = ControlNetModel.from_pretrained(CANNY_CONTROLNET, torch_dtype=dtype, variant=variant, **kw)
        vae = AutoencoderKL.from_pretrained(VAE_MODEL, torch_dtype=dtype, **kw)
        pipe = StableDiffusionXLControlNetPipeline.from_pretrained(
            SDXL_MODEL, controlnet=[depth, canny], vae=vae, torch_dtype=dtype, variant=variant, **kw
        )
        pipe.to(_device)
        pipe.set_progress_bar_config(disable=True)
        _pipe = pipe
        log.info("product-shot pipeline ready on %s in %.1fs", _device, time.time() - t0)
        return _pipe


def generate_surroundings(prompt, negative, depth_img, edge_img, seed, steps) -> Image.Image:
    """Run the two-ControlNet SDXL pass at the passes' own size."""
    import torch

    pipe = load_pipeline()
    w, h = depth_img.size
    gen = torch.Generator(device="cpu").manual_seed(seed)
    with _run_lock, torch.inference_mode():
        out = pipe(
            prompt=f"{prompt}, {STYLE_SUFFIX}",
            negative_prompt=f"{negative}, {BASE_NEGATIVE}" if negative else BASE_NEGATIVE,
            image=[depth_img, edge_img],
            controlnet_conditioning_scale=[DEPTH_SCALE, CANNY_SCALE],
            guidance_scale=GUIDANCE,
            num_inference_steps=steps,
            width=w,
            height=h,
            generator=gen,
        )
    return out.images[0]


def _b64(data: str, what: str) -> bytes:
    raw = data.split(",", 1)[1] if data.startswith("data:") else data
    try:
        return base64.b64decode(raw, validate=False)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"{what} is not valid base64") from exc


class GenerateRequest(BaseModel):
    prompt: str = Field(..., min_length=3, max_length=600)
    negative_prompt: str = Field(default="", max_length=300)
    beauty_b64: str = Field(..., description="RGBA PNG: the product alone, alpha is the mask")
    depth_b64: str = Field(..., description="PNG: scene depth, near is bright")
    edges_b64: str = Field(..., description="PNG: lit scene render the edges are traced from")
    seed: int = Field(default=0, ge=0, lt=2**32)
    steps: int = Field(default=30, ge=4, le=50)
    copy_line: str = Field(default="", max_length=compose.MAX_COPY_CHARS)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _sem
    _sem = asyncio.Semaphore(MAX_CONCURRENT)
    if os.environ.get("PRELOAD", "1") == "1":
        await asyncio.get_event_loop().run_in_executor(None, load_pipeline)
    yield


app = FastAPI(title="product-shot", lifespan=lifespan)
install_tracing(app, "product-shot")


def _auth(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def run_shot(req: GenerateRequest) -> dict:
    t0 = time.time()
    beauty, depth, edge_src = compose.decode_passes(
        _b64(req.beauty_b64, "beauty_b64"), _b64(req.depth_b64, "depth_b64"), _b64(req.edges_b64, "edges_b64")
    )
    depth_img, edge_img = compose.conditioning_images(depth, edge_src)
    t_pre = time.time()
    surroundings = generate_surroundings(req.prompt, req.negative_prompt, depth_img, edge_img, req.seed, req.steps)
    t_gen = time.time()
    locked = compose.hero_lock(np.asarray(surroundings.convert("RGB"), dtype=np.uint8), beauty, depth)
    if req.copy_line.strip():
        locked = compose.overlay_copy_line(locked, beauty, req.copy_line)
    png = compose.encode_png(locked)
    ssim = compose.measure_fidelity(compose.decode_rgb(png), beauty)
    t_done = time.time()
    if ssim < compose.FIDELITY_THRESHOLD:
        return {
            "error": "fidelity_below_threshold",
            "ssim": round(ssim, 5),
            "threshold": compose.FIDELITY_THRESHOLD,
        }
    return {
        "image_b64": base64.b64encode(png).decode("ascii"),
        "width": int(locked.shape[1]),
        "height": int(locked.shape[0]),
        "ssim": round(ssim, 5),
        "threshold": compose.FIDELITY_THRESHOLD,
        "seed": req.seed,
        "steps": req.steps,
        "model": {
            "base": SDXL_MODEL,
            "controlnets": [DEPTH_CONTROLNET, CANNY_CONTROLNET],
            "device": _device,
        },
        "timings_ms": {
            "passes": int((t_pre - t0) * 1000),
            "generate": int((t_gen - t_pre) * 1000),
            "lock": int((t_done - t_gen) * 1000),
        },
    }


@app.post("/generate")
async def generate(body: GenerateRequest, authorization: Optional[str] = Header(default=None)):
    _auth(authorization)
    loop = asyncio.get_event_loop()
    async with _sem:
        try:
            result = await loop.run_in_executor(None, run_shot, body)
        except compose.ComposeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001 - boundary: never leak internals
            raise HTTPException(status_code=500, detail=safe_error(exc, context="product-shot")) from exc
    if "error" in result:
        return JSONResponse(status_code=422, content=result)
    return result


@app.get("/health")
async def health() -> dict:
    return {"ok": True, "service": "product-shot", "model_loaded": _pipe is not None, "device": _device}
