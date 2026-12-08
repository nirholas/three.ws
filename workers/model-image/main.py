"""model-image: three.ws's own reference-image engine on one NVIDIA L4.

A prompt, an aspect ratio and a seed go in; a PNG lands in our bucket and its
URL comes back. It is the last rung of the Forge reference-image ladder
(api/_mcp3d/text-to-image.js), called only when every hosted rung has failed,
and a small sampled shadow run (api/_lib/image-engine.js) that is measured and
never served. The probe that shows it on /api/nvidia/stats is
api/_lib/nvidia-lanes.js (lane `image_selfhost`).

Routes:
  POST /generate  {prompt, aspect_ratio?, seed?, shadow?}  (Bearer API_KEY)
      -> {image_url, model, seed, width, height, steps, gen_ms, cold, load_ms,
          vram_peak_mb, revision}
      503 + Retry-After while the weights are still loading; 503 without it
      when the load failed (the reason is on /health).
  GET  /health    readiness, the model, the GPU, the loader, the load time.
  GET  /          service descriptor for the platform's liveness probes.

Env:
  API_KEY            shared worker key (Secret Manager avatar-reconstruction-key)
  GCS_BUCKET         public bucket the PNGs are written to
  IMAGE_MODEL        sana-sprint-1.6b (default) | flux2-klein-4b
  WEIGHTS_BUCKET     bucket holding image/<model>/ (cloudbuild.weights.yaml)
  WEIGHTS_DIR        the same tree on the GCS FUSE mount, the last fallback
  WEIGHTS_LOADER     runai (default when the streamer is installed) | stage
  READY_WAIT_S       how long a request waits for a loading model (default 120)

Same seed, same prompt, same ratio, same model and revision: same image. The
generator is seeded per request on the GPU and nothing else is random.
"""

from __future__ import annotations

import asyncio
import io
import logging
import os
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Optional

import torch
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from google.cloud import storage
from pydantic import BaseModel, StrictInt

from engine_policy import (
    clean_prompt,
    dims_for,
    model_spec,
    object_key,
    public_url,
    resolve_seed,
    weights_uri,
)
from runai_weights import (
    choose_loader,
    gcs_split,
    load_diffusers_pipeline,
    load_with_fallback,
    select_tree_objects,
    streamer_available,
    tree_prefix,
)
from tracing import install_tracing
from worker_security import require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("model-image")

API_KEY = os.environ["API_KEY"]
GCS_BUCKET = os.environ["GCS_BUCKET"]
SPEC = model_spec(os.environ.get("IMAGE_MODEL"))
WEIGHTS_BUCKET = os.environ.get("WEIGHTS_BUCKET", "three-ws-model-weights")
WEIGHTS_GCS_URI = os.environ.get("WEIGHTS_GCS_URI", "") or weights_uri(WEIGHTS_BUCKET, SPEC)
WEIGHTS_DIR = os.environ.get("WEIGHTS_DIR", f"/weights/image/{SPEC.key}")
WEIGHTS_LOCAL_ROOT = os.environ.get("WEIGHTS_LOCAL_ROOT", "/tmp/image-weights")
WEIGHTS_LOADER = os.environ.get("WEIGHTS_LOADER", "")
READY_WAIT_S = float(os.environ.get("READY_WAIT_S", "120"))
# The answer a caller gets while the weights load: the measured cold load is a
# minute or two, so asking again in 30 s keeps the rung breaker's park short.
LOADING_RETRY_AFTER_S = int(os.environ.get("LOADING_RETRY_AFTER_S", "30"))
REVISION = os.environ.get("K_REVISION", "")
_PROCESS_START = time.time()

DTYPE = torch.bfloat16

_pipe = None
_bucket: Optional[storage.Bucket] = None
_sem: Optional[asyncio.Semaphore] = None
_ready: Optional[asyncio.Event] = None
_load_error: Optional[str] = None
_weights_loader: Optional[str] = None
_streamer_error: Optional[str] = None
_ready_s: Optional[float] = None
# Images served by this instance. The first one after boot is the cold one: it
# carries the load time so the bench and the ladder can tell the two apart.
_served = 0


def _stage_tree(gcs_uri: str, fuse_dir: str) -> str:
    """Download the weight tree with eight parallel storage-client streams,
    bypassing the FUSE mount (which stalls for minutes on multi-GiB reads on a
    cold instance). Returns the FUSE dir when staging cannot run, so loading
    degrades to the mount instead of failing. Never raises."""
    try:
        from concurrent.futures import ThreadPoolExecutor

        bucket_name, prefix = gcs_split(gcs_uri)
        client = storage.Client()
        listed = {b.name: b for b in client.list_blobs(bucket_name, prefix=tree_prefix(prefix))}
        rels = select_tree_objects(prefix, list(listed))
        if not rels:
            log.warning("weights staging: nothing under %s; using the FUSE mount", gcs_uri)
            return fuse_dir
        local_dir = os.path.join(WEIGHTS_LOCAL_ROOT, SPEC.key)

        def _download(rel: str) -> int:
            blob = listed[f"{prefix}/{rel}"]
            dest = os.path.join(local_dir, rel)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            if os.path.exists(dest) and blob.size is not None and os.path.getsize(dest) == blob.size:
                return blob.size
            blob.download_to_filename(dest)
            return blob.size or os.path.getsize(dest)

        t0 = time.time()
        with ThreadPoolExecutor(max_workers=8) as pool:
            total = sum(pool.map(_download, rels))
        log.info("weights staged to %s in %.1fs (%d objects, %.2f GiB)", local_dir, time.time() - t0, len(rels), total / 2**30)
        return local_dir
    except Exception as exc:  # noqa: BLE001, degrade to the FUSE mount
        log.warning("weights staging failed (%s); loading from %s", exc, fuse_dir)
        return fuse_dir


def _load_models() -> None:
    global _pipe, _weights_loader, _streamer_error
    import diffusers

    pipeline_cls = getattr(diffusers, SPEC.pipeline_class)
    loader, reason = choose_loader(WEIGHTS_LOADER, WEIGHTS_GCS_URI, streamer_available())
    log.info("%s from %s, weights loader %s (%s)", SPEC.key, WEIGHTS_GCS_URI, loader, reason)

    def stream():
        pipe, stats = load_diffusers_pipeline(
            pipeline_cls, WEIGHTS_GCS_URI, os.path.join(WEIGHTS_LOCAL_ROOT, f"{SPEC.key}-config"), "cuda", DTYPE
        )
        log.info("weights streamed: %.2f GiB at %.2f GiB/s", stats["bytes"] / 2**30, stats["gib_per_s"])
        if SPEC.pipeline_config:
            pipe.register_to_config(**dict(SPEC.pipeline_config))
        return pipe

    def stage():
        path = _stage_tree(WEIGHTS_GCS_URI, WEIGHTS_DIR)
        return pipeline_cls.from_pretrained(path, torch_dtype=DTYPE).to("cuda")

    pipe, _weights_loader, _streamer_error = load_with_fallback(loader, stream, stage, SPEC.key)
    pipe.set_progress_bar_config(disable=True)
    _pipe = pipe


async def _load_models_bg() -> None:
    global _load_error, _ready_s
    try:
        await asyncio.get_running_loop().run_in_executor(None, _load_models)
        _ready_s = round(time.time() - _PROCESS_START, 2)
        _ready.set()
        log.info("%s ready in %.1fs since process start (loader %s)", SPEC.key, _ready_s, _weights_loader)
    except Exception as exc:  # noqa: BLE001, surfaced on /health and every request
        _load_error = safe_error(exc, context="model load")
        log.error("%s model load FAILED: %s", SPEC.key, exc)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _sem, _ready
    _bucket = storage.Client().bucket(GCS_BUCKET)
    # One generation at a time: the GPU is the bottleneck and two concurrent
    # pipelines only slow both. Cloud Run's concurrency queues the rest here.
    _sem = asyncio.Semaphore(1)
    _ready = asyncio.Event()
    # Load in the background so the port opens at once: uvicorn runs the
    # lifespan before it binds, and Cloud Run's startup probe would otherwise
    # race the weight load.
    asyncio.create_task(_load_models_bg())
    yield
    # Skip interpreter teardown over CUDA destructors (the scale-in segfault
    # model-triposg documents); uvicorn has stopped accepting work by now.
    logging.shutdown()
    os._exit(0)


app = FastAPI(title="model-image", lifespan=lifespan)
install_tracing(app, "model-image")


def _require_api_key(authorization: str) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


class GenerateRequest(BaseModel):
    prompt: str
    aspect_ratio: Optional[str] = "1:1"
    # Strict: a seed of true or "7" is a caller bug, not a seed.
    seed: Optional[StrictInt] = None
    shadow: bool = False


def _generate(prompt: str, width: int, height: int, seed: int) -> tuple[bytes, int, Optional[int]]:
    """Run the pipeline. Returns PNG bytes, generation ms and peak VRAM in MiB."""
    generator = torch.Generator(device="cuda").manual_seed(seed)
    kwargs = dict(prompt=prompt, width=width, height=height, num_inference_steps=SPEC.steps, generator=generator)
    if SPEC.guidance_scale is not None:
        kwargs["guidance_scale"] = SPEC.guidance_scale
    torch.cuda.reset_peak_memory_stats()
    t0 = time.perf_counter()
    with torch.inference_mode():
        image = _pipe(**kwargs).images[0]
    torch.cuda.synchronize()
    gen_ms = round((time.perf_counter() - t0) * 1000)
    vram = round(torch.cuda.max_memory_allocated() / 2**20)
    buf = io.BytesIO()
    image.convert("RGB").save(buf, format="PNG", optimize=False)
    return buf.getvalue(), gen_ms, vram


@app.post("/generate")
async def generate(req: GenerateRequest, authorization: str = Header(...)):
    global _served
    _require_api_key(authorization)
    try:
        prompt = clean_prompt(req.prompt)
        width, height = dims_for(req.aspect_ratio)
        seed = resolve_seed(req.seed)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    if _load_error:
        return JSONResponse(status_code=503, content={"detail": f"model failed to load: {_load_error}"})
    if not _ready.is_set():
        try:
            await asyncio.wait_for(_ready.wait(), timeout=READY_WAIT_S)
        except asyncio.TimeoutError:
            if _load_error:
                return JSONResponse(status_code=503, content={"detail": f"model failed to load: {_load_error}"})
            return JSONResponse(
                status_code=503,
                headers={"Retry-After": str(LOADING_RETRY_AFTER_S)},
                content={"detail": "model is still loading"},
            )

    loop = asyncio.get_running_loop()
    async with _sem:
        cold = _served == 0
        try:
            png, gen_ms, vram = await loop.run_in_executor(None, _generate, prompt, width, height, seed)
        except Exception as exc:  # noqa: BLE001, one bad generation is a 500, not a dead worker
            log.exception("generation failed")
            raise HTTPException(status_code=500, detail=safe_error(exc, context="generation")) from exc
        _served += 1

    key = object_key(datetime.now(timezone.utc), uuid.uuid4().hex, shadow=req.shadow)
    blob = _bucket.blob(key)
    blob.cache_control = "public, max-age=31536000, immutable"
    await loop.run_in_executor(None, lambda: blob.upload_from_string(png, content_type="image/png"))
    return {
        "image_url": public_url(GCS_BUCKET, key),
        "model": SPEC.key,
        "seed": seed,
        "width": width,
        "height": height,
        "steps": SPEC.steps,
        "gen_ms": gen_ms,
        "cold": cold,
        "load_ms": round(_ready_s * 1000) if cold and _ready_s is not None else None,
        "vram_peak_mb": vram,
        "revision": REVISION,
    }


@app.get("/health")
async def health() -> dict:
    gpu = torch.cuda.is_available()
    return {
        "ok": _load_error is None,
        "model": SPEC.key,
        "hf_repo": SPEC.hf_repo,
        "hf_revision": SPEC.hf_revision,
        "license": SPEC.license,
        "gpu_available": gpu,
        "gpu_name": torch.cuda.get_device_name(0) if gpu else None,
        "ready": bool(_ready and _ready.is_set()),
        "load_error": _load_error,
        "weights_loader": _weights_loader,
        "streamer_error": _streamer_error,
        "ready_s": _ready_s,
        "served": _served,
        "revision": REVISION,
    }


@app.get("/")
async def root() -> dict:
    return {
        "service": "model-image",
        "model": SPEC.key,
        "ready": bool(_ready and _ready.is_set()),
        "endpoints": ["POST /generate", "GET /health"],
    }
