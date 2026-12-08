"""Kimodo motion service: prompt to retargetable three.js animation clip.

The platform's second text-to-motion engine, beside workers/model-text2motion
(MDM / MoMask). It wraps NVIDIA Kimodo with the one checkpoint its work order
cleared for hosting, Kimodo-SOMA-SEED-v1.1 under the NVIDIA Open Model License
(see kimodo_sampler.py and README "Licenses"), and answers with the SAME request, response and clip JSON as the
current motion worker, so the API reaches it with no new shape:

  POST /infer   { prompt: str, duration_seconds?: float=4, fps?: int=30, seed?: int, job_id?: str }
                -> 202 { task_id, status: "queued" }
  GET  /tasks/:id -> { task_id, status, model, result_url?, frames?, fps?, seed?, elapsed_ms?,
                       load_wait_ms?, inference_ms?, instance, error? }
  GET  /health    -> { ok, model_loaded, status, ... }

Two differences from the current worker, both on purpose:
  - `seed` is honored: the same prompt, duration, fps and seed return the same
    clip (the evaluation harness depends on it).
  - A request over MAX_DURATION_SEC (10 s, Kimodo's trained horizon) is refused
    with a 400 that names the limit. It is never silently shortened.

Kimodo generates SOMA-skeleton joint positions at 30 fps; soma_to_clip.py puts
them on the HumanML3D topology and runs the current worker's own decode
(motion_decode.py, smpl_to_clip.py, vendored byte-identical), so the clip has
the same Wolf3D track names, rotation basis and root convention.

Environment:
  API_KEY             bearer secret (required)
  GCS_BUCKET          output bucket (required)
  KIMODO_WEIGHTS_DIR  the staged tree (kimodo_weights.py), default /weights/kimodo
  MAX_CONCURRENT      default 1 (the 8B text encoder and the motion model share one L4)
  MAX_DURATION_SEC    default 10
"""

from __future__ import annotations

import asyncio
import gc
import json
import logging
import os
import time
import uuid
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException
from google.cloud import storage
from pydantic import BaseModel, Field

from soma_to_clip import KIMODO_FPS, soma_motion_to_clip
from worker_security import require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("kimodo")

API_KEY = os.environ["API_KEY"]
GCS_BUCKET = os.environ["GCS_BUCKET"]
MAX_CONCURRENT = int(os.environ.get("MAX_CONCURRENT", "1"))
WEIGHTS_DIR = os.environ.get("KIMODO_WEIGHTS_DIR", "/weights/kimodo")
MAX_DURATION_SEC = float(os.environ.get("MAX_DURATION_SEC", "10"))
DEFAULT_FPS = 30
MODEL_NAME = "kimodo"
SEED_MAX = 2**31 - 1

_bucket: Optional[storage.Bucket] = None
_sem: Optional[asyncio.Semaphore] = None
_tasks: dict[str, dict] = {}
_sampler: Optional[object] = None
_load_lock = asyncio.Lock()
_load_error: Optional[str] = None
# Per-instance telemetry for the evaluation harness: a forced cold start must be
# its instance's first request, and the split between waiting for the model and
# generating says what a cold start costs.
_started_mono = time.monotonic()
_instance_requests = 0
_model_load_ms: Optional[int] = None


async def _load_model_bg() -> None:
    global _load_error
    loop = asyncio.get_event_loop()
    try:
        await loop.run_in_executor(None, _timed_load)
        log.info("kimodo ready, max_concurrent=%d", MAX_CONCURRENT)
    except Exception as exc:  # noqa: BLE001
        _load_error = safe_error(exc, context="kimodo checkpoint load")
        log.error("kimodo model load FAILED: %s", exc)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _sem
    _bucket = storage.Client().bucket(GCS_BUCKET)
    _sem = asyncio.Semaphore(MAX_CONCURRENT)
    # Load in the BACKGROUND and yield at once, so the port opens inside Cloud
    # Run's startup probe window while the ~17 GB of weights stream off the
    # GCS FUSE mount. Requests that arrive first wait in `_ensure_loaded`.
    # Same pattern as model-text2motion and model-trellis.
    asyncio.create_task(_load_model_bg())
    log.info("kimodo starting, model loading in background (max_concurrent=%d)", MAX_CONCURRENT)
    yield


app = FastAPI(title="model-kimodo", lifespan=lifespan)


def _require_api_key(authorization: str) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def _load_model() -> None:
    """Load the sampler once per container. Import-local so this module and the
    clip conversion import without torch or kimodo installed (the tests)."""
    global _sampler
    from kimodo_sampler import KimodoSampler  # provided in the GPU image (see Dockerfile)

    _sampler = KimodoSampler(weights_dir=WEIGHTS_DIR, device="cuda")


def _timed_load() -> None:
    """`_load_model`, recording how long this instance took to load the model."""
    global _model_load_ms
    started = time.monotonic()
    _load_model()
    _model_load_ms = int((time.monotonic() - started) * 1000)


async def _ensure_loaded() -> None:
    """Block until the sampler is loaded, loading it now if nobody has."""
    global _load_error
    if _sampler is not None:
        return
    async with _load_lock:
        if _sampler is not None:
            return
        if _load_error is not None:
            raise RuntimeError(_load_error)
        loop = asyncio.get_event_loop()
        try:
            await loop.run_in_executor(None, _timed_load)
        except Exception as exc:  # noqa: BLE001
            _load_error = safe_error(exc, context="kimodo checkpoint load")
            raise


def _generate_clip(prompt: str, duration: float, fps: int, seed: Optional[int]) -> tuple[dict, int]:
    """Sample Kimodo at its native 30 fps for `duration` seconds, then build the
    clip at the requested fps. Returns (clip, frame count)."""
    if _sampler is None:
        raise RuntimeError("kimodo model not loaded")
    native_frames = max(2, int(round(duration * KIMODO_FPS)))
    out_frames = max(2, int(round(duration * fps)))
    positions = _sampler.sample(prompt=prompt, n_frames=native_frames, seed=seed)
    clip = soma_motion_to_clip(positions, fps=fps, n_frames=out_frames, name=_safe_name(prompt))
    return clip, out_frames


class InferRequest(BaseModel):
    prompt: str = Field(..., min_length=3, max_length=1000)
    duration_seconds: float = Field(default=4.0, gt=0)
    fps: int = Field(default=DEFAULT_FPS, ge=8, le=60)
    # Accepted so a caller that sends the current worker's body unchanged is
    # served; this worker has exactly one model.
    model: Optional[str] = None
    seed: Optional[int] = Field(default=None, ge=0, le=SEED_MAX)
    job_id: Optional[str] = None


@app.post("/infer", status_code=202)
async def infer(body: InferRequest, background_tasks: BackgroundTasks, authorization: str = Header(...)) -> dict:
    _require_api_key(authorization)
    if body.duration_seconds > MAX_DURATION_SEC:
        raise HTTPException(
            status_code=400,
            detail=(
                f"duration_seconds {body.duration_seconds:g} is over Kimodo's {MAX_DURATION_SEC:g}-second limit; "
                f"request {MAX_DURATION_SEC:g} seconds or less"
            ),
        )
    task_id = body.job_id or str(uuid.uuid4())
    existing = _tasks.get(task_id)
    if existing is not None and existing.get("status") != "failed":
        # The API derives a fallback job id from the request, so a retried
        # submit names a job this instance already holds: answer with it
        # instead of generating the same clip twice.
        return {"task_id": task_id, "status": existing["status"]}
    global _instance_requests
    _instance_requests += 1
    _tasks[task_id] = {
        "task_id": task_id,
        "status": "queued",
        "model": MODEL_NAME,
        "instance": {"request": _instance_requests, "uptime_ms": int((time.monotonic() - _started_mono) * 1000)},
    }
    if body.seed is not None:
        _tasks[task_id]["seed"] = body.seed
    background_tasks.add_task(_run_inference, task_id, body.prompt, body.duration_seconds, body.fps, body.seed)
    return {"task_id": task_id, "status": "queued"}


@app.get("/tasks/{task_id}")
async def get_task(task_id: str, authorization: str = Header(...)) -> dict:
    _require_api_key(authorization)
    task = _tasks.get(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="task not found")
    return task


@app.get("/")
async def root() -> dict:
    """Service identity for a bare-root GET, matching the other model-* workers."""
    return {
        "service": "model-kimodo",
        "model": MODEL_NAME,
        "checkpoint": "Kimodo-SOMA-SEED-v1.1",
        "max_duration_seconds": MAX_DURATION_SEC,
        "health": "/health",
        "endpoints": ["POST /infer", "GET /tasks/{id}", "GET /health"],
    }


@app.get("/health")
async def health() -> dict:
    loaded = _sampler is not None
    return {
        "ok": True,
        "model_loaded": loaded,
        "models_loaded": [MODEL_NAME] if loaded else [],
        "models_available": [MODEL_NAME],
        "default_model": MODEL_NAME,
        "status": "ready" if loaded else ("failed" if _load_error else "loading"),
        "load_error": _load_error,
        "max_duration_seconds": MAX_DURATION_SEC,
    }


async def _run_inference(task_id: str, prompt: str, duration: float, fps: int, seed: Optional[int]) -> None:
    assert _sem is not None and _bucket is not None
    async with _sem:
        _tasks[task_id]["status"] = "running"
        started = time.time()
        loop = asyncio.get_event_loop()
        try:
            try:
                await asyncio.wait_for(_ensure_loaded(), timeout=900)
            except asyncio.TimeoutError:
                raise RuntimeError(_load_error or "kimodo load timed out")
            loaded = time.time()
            _tasks[task_id]["load_wait_ms"] = int((loaded - started) * 1000)
            _tasks[task_id]["instance"]["model_load_ms"] = _model_load_ms
            clip, n_frames = await loop.run_in_executor(None, _generate_clip, prompt, duration, fps, seed)
            _tasks[task_id]["inference_ms"] = int((time.time() - loaded) * 1000)
            payload = json.dumps(clip).encode("utf-8")

            blob_name = f"motion-clips/{MODEL_NAME}/{task_id}.json"
            blob = _bucket.blob(blob_name)
            await loop.run_in_executor(
                None,
                lambda: blob.upload_from_string(payload, content_type="application/json"),
            )
            url = f"https://storage.googleapis.com/{GCS_BUCKET}/{blob_name}"
            elapsed = int((time.time() - started) * 1000)
            _tasks[task_id].update(
                {"status": "done", "result_url": url, "frames": int(n_frames), "fps": int(fps), "elapsed_ms": elapsed}
            )
            log.info("task %s done, %d frames in %dms", task_id, n_frames, elapsed)
        except Exception as exc:  # surface an opaque, correlated error to the caller
            msg = safe_error(exc, context=f"kimodo task {task_id}")
            _tasks[task_id].update({"status": "failed", "error": msg})
            log.exception("task %s failed", task_id)
        finally:
            await loop.run_in_executor(None, _release_gpu_memory)


def _release_gpu_memory() -> None:
    """Return a finished job's GPU allocations to the driver (see the same
    function in workers/model-text2motion/main.py for the incident behind it).
    A no-op where torch is absent."""
    gc.collect()
    try:
        import torch
    except ImportError:
        return
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
        torch.cuda.ipc_collect()


def _safe_name(prompt: str) -> str:
    slug = "".join(c if c.isalnum() else "-" for c in prompt.lower()).strip("-")
    return (slug[:40] or "generated").rstrip("-")
