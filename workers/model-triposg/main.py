"""
TripoSG service: turns a photo, or a sketch and a prompt, into an untextured 3D
mesh (GLB) on an NVIDIA GPU.

API contract:
  POST /infer     { images: [data-uri|url, ...], mode?: "image"|"scribble",
                    prompt?, scribble_confidence?, target_polycount?, seed? }
               →  202 { task_id, status: "queued", model, mode, updated_at }

  GET  /tasks/:id → { task_id, status, model, mode, updated_at, result_url?,
                      elapsed_ms?, error? }

  GET  /files/... → a finished GLB (local storage only; no auth)

  GET  /health    → { ok, ready, load_error, gpu_name, scribble_loaded,
                      jobs_waiting, ... }

  GET  /          → the service name, modes and endpoints

Environment variables:
  API_KEY               shared bearer secret (required)
  FILES_DIR             output directory, or
  GCS_BUCKET            output bucket (see result_store.py)
  PUBLIC_FILES_BASE     URL of GET /files as callers see it
                        (default: http://localhost:8080/files)
  FILES_TTL_HOURS       age at which local files are deleted (default: 72)
  WEIGHTS_DIR           VAST-AI/TripoSG (default: /weights/triposg)
  SCRIBBLE_WEIGHTS_DIR  VAST-AI/TripoSG-scribble (default: /weights/triposg-scribble)
  REMBG_SERVICE_URL     address of workers/rembg, for photos with a background.
                        It is called with this service's API_KEY.
  REMBG_MODEL           model it runs (default: birefnet-general-lite)
  REMBG_TIMEOUT_S       time allowed for one cutout (default: 120)
  MAX_QUEUED            unfinished jobs accepted before a 429 (default: 10)
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import time
import uuid
from typing import Optional

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

import result_store
from matte import (
    DEFAULT_MATTE_MODEL,
    DEFAULT_MATTE_TIMEOUT_S,
    MatteUnavailable,
    NoSubjectFound,
    matte_photo,
)
from request_policy import (
    DEFAULT_SCRIBBLE_CONFIDENCE,
    DEFAULT_SEED,
    MODES,
    SCRIBBLE_MODE,
    SEED_MAX,
    PromptRequired,
    resolve_mode,
    resolve_prompt,
)
from source_image import InputImageError, decode_image, flatten_on_white, is_url, read_source
from task_store import TERMINAL_STATUSES, TaskNotFound, load_task, persist_task
from triposg_model import NoShapeFound, TripoSG, WeightsMissing, gpu_name
from worker_security import require_api_key, safe_error

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
# httpx logs every URL it fetches, and a caller's URL may carry a signature.
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("triposg")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
GCS_BUCKET = os.environ.get("GCS_BUCKET", "")
result_store.require_storage_config()
REMBG_SERVICE_URL = os.environ.get("REMBG_SERVICE_URL", "")
REMBG_MODEL = os.environ.get("REMBG_MODEL", DEFAULT_MATTE_MODEL)
REMBG_TIMEOUT_S = float(os.environ.get("REMBG_TIMEOUT_S", str(DEFAULT_MATTE_TIMEOUT_S)))
MAX_QUEUED = int(os.environ.get("MAX_QUEUED", "10"))

# Room for one 16 MB picture as base64 and the other fields.
MAX_BODY_BYTES = 24 * 1024 * 1024
MAX_UNSAVED = 1000
# Few, so slow links cannot take all the threads other requests need.
MAX_DOWNLOADS = 2

STORE_NOT_FOUND: tuple = (result_store.LocalNotFound,)
if GCS_BUCKET:
    from google.api_core.exceptions import NotFound

    STORE_NOT_FOUND += (NotFound,)

_model = TripoSG(
    os.environ.get("WEIGHTS_DIR", "/weights/triposg"),
    os.environ.get("SCRIBBLE_WEIGHTS_DIR", "/weights/triposg-scribble"),
)
_bucket = None  # a GCS bucket, or result_store.LocalBucket
_gpu: Optional[asyncio.Lock] = None
_downloads: Optional[asyncio.Semaphore] = None
_load_finished: Optional[asyncio.Event] = None  # set on success and on failure
_load_error: Optional[str] = None
# Jobs this process has not finished, and finished ones it could not save.
# Everything else is read from storage.
_live: dict[str, dict] = {}


def _in_thread(fn, *args):
    return asyncio.get_running_loop().run_in_executor(None, fn, *args)


async def _load_model() -> None:
    global _load_error
    started = time.time()
    try:
        await _in_thread(_model.load)
        log.info("ready after %.0f s", time.time() - started)
    except WeightsMissing as exc:
        _load_error = str(exc)
    except Exception as exc:  # noqa: BLE001, reported by /health and by every job
        _load_error = safe_error(exc, context="model load")
    finally:
        # Set on failure too, so jobs already waiting fail now.
        _load_finished.set()


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _gpu, _downloads, _load_finished
    _bucket = result_store.open_bucket(GCS_BUCKET)
    _gpu = asyncio.Lock()
    _downloads = asyncio.Semaphore(MAX_DOWNLOADS)
    _load_finished = asyncio.Event()
    # In the background, so the port opens and /health answers during the load.
    loading = asyncio.create_task(_load_model())
    yield
    del loading  # held until now so it is not garbage collected


class PostGuard:
    """Check the key and the size of a POST before its body is read. FastAPI
    reads the whole body before it calls a route."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] != "POST":
            return await self.app(scope, receive, send)
        headers = dict(scope["headers"])
        too_large = f"the request is larger than {MAX_BODY_BYTES} bytes"
        try:
            require_api_key(headers.get(b"authorization", b"").decode("latin-1"), API_KEY)
        except PermissionError as exc:
            return await JSONResponse({"detail": str(exc)}, 401)(scope, receive, send)
        declared = headers.get(b"content-length", b"")
        if declared.isdigit() and int(declared) > MAX_BODY_BYTES:
            return await JSONResponse({"detail": too_large}, 413)(scope, receive, send)
        received = 0

        async def capped_receive():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > MAX_BODY_BYTES:
                raise HTTPException(status_code=413, detail=too_large)
            return message

        await self.app(scope, capped_receive, send)


app = FastAPI(title="model-triposg", lifespan=lifespan)
app.add_middleware(PostGuard)
result_store.mount_files_route(app, lambda: _bucket)


@app.exception_handler(RequestValidationError)
async def bad_request(_request, exc: RequestValidationError) -> JSONResponse:
    """FastAPI's own answer repeats the bad value, which can be megabytes long
    or something JSON cannot hold, such as NaN."""
    detail = [{key: error[key] for key in ("type", "loc", "msg")} for error in exc.errors()]
    return JSONResponse({"detail": detail}, 422)


async def _update(task: dict, **fields) -> None:
    """Change a job and save it. A storage error is logged, not raised: this
    process still answers from memory."""
    task.update(fields, updated_at=time.time())
    task_id = task["task_id"]
    try:
        await _in_thread(persist_task, _bucket, dict(task))
    except Exception as exc:  # noqa: BLE001
        log.warning("[%s] could not save the task record: %s", task_id, exc)
        unsaved = [k for k, t in _live.items() if t["status"] in TERMINAL_STATUSES]
        for old in unsaved[:-MAX_UNSAVED]:
            del _live[old]
        return
    if task["status"] in TERMINAL_STATUSES:
        _live.pop(task_id, None)


async def _read_source(src: str) -> bytes:
    if not is_url(src):
        return await _in_thread(read_source, src)
    async with _downloads:
        return await _in_thread(read_source, src)


def _generate(data: bytes, mode: str, options: dict) -> bytes:
    img = decode_image(data)
    if mode == SCRIBBLE_MODE:
        img = flatten_on_white(img)
    else:
        try:
            img = matte_photo(
                img,
                service_url=REMBG_SERVICE_URL,
                api_key=API_KEY,
                model=REMBG_MODEL,
                timeout_s=REMBG_TIMEOUT_S,
            )
        except NoSubjectFound as exc:
            raise InputImageError(
                "no subject could be separated from the background; "
                "try a photo of one object against a plain background"
            ) from exc
    return _model.generate(mode, img, **options)


async def _process(task: dict, src: str, options: dict) -> None:
    task_id = task["task_id"]
    await _load_finished.wait()
    if _load_error:
        await _update(task, status="failed", error=f"the model is not available: {_load_error}")
        return
    started = time.time()

    def elapsed_ms() -> int:
        return int((time.time() - started) * 1000)

    try:
        # Before the GPU lock, so a slow link holds up no other picture.
        data = await _read_source(src)
        async with _gpu:
            started = time.time()
            await _update(task, status="running")
            glb = await _in_thread(_generate, data, task["mode"], options)
            name = f"triposg/{task_id}.glb"
            blob = _bucket.blob(name)
            await _in_thread(lambda: blob.upload_from_string(glb, content_type="model/gltf-binary"))
            await _update(
                task,
                status="done",
                result_url=result_store.public_url(_bucket, name),
                elapsed_ms=elapsed_ms(),
            )
            log.info("[%s] %s done in %d ms, %d bytes", task_id, task["mode"], elapsed_ms(), len(glb))
    except InputImageError as exc:
        log.info("[%s] input rejected: %s", task_id, exc)
        await _update(
            task, status="failed", error=f"input image unusable: {exc}", elapsed_ms=elapsed_ms()
        )
    except (NoShapeFound, WeightsMissing) as exc:
        await _update(task, status="failed", error=str(exc), elapsed_ms=elapsed_ms())
    except MatteUnavailable as exc:
        log.error("[%s] background removal: %s", task_id, exc)
        await _update(
            task,
            status="failed",
            error="background removal is not available; send a cutout with a transparent background",
            elapsed_ms=elapsed_ms(),
        )
    except Exception as exc:  # noqa: BLE001
        await _update(
            task,
            status="failed",
            error=safe_error(exc, context=f"[{task_id}] inference"),
            elapsed_ms=elapsed_ms(),
        )


class InferRequest(BaseModel):
    images: list[str] = Field(min_length=1, max_length=6, description="only the first is used")
    mode: str = "image"
    prompt: str = Field(default="", max_length=1000)
    scribble_confidence: float = Field(default=DEFAULT_SCRIBBLE_CONFIDENCE, ge=0.0, le=1.0)
    target_polycount: Optional[int] = Field(default=None, ge=100, le=1_000_000)
    seed: int = Field(default=DEFAULT_SEED, ge=0, le=SEED_MAX)


def _jobs_waiting() -> int:
    return sum(task["status"] not in TERMINAL_STATUSES for task in _live.values())


# PostGuard has checked the key.
@app.post("/infer", status_code=202)
async def infer(body: InferRequest, background_tasks: BackgroundTasks) -> dict:
    mode = resolve_mode(body.mode)
    try:
        prompt = resolve_prompt(mode, body.prompt)
    except PromptRequired as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if _jobs_waiting() >= MAX_QUEUED:
        raise HTTPException(status_code=429, detail="too many jobs are waiting; try again later")
    task = {"task_id": str(uuid.uuid4()), "status": "queued", "model": "triposg", "mode": mode}
    _live[task["task_id"]] = task
    # Saved before the 202, so a poll that lands on another instance finds it.
    await _update(task)
    options = {
        "prompt": prompt,
        "scribble_confidence": body.scribble_confidence,
        "seed": body.seed,
        "target_faces": body.target_polycount,
    }
    background_tasks.add_task(_process, task, body.images[0], options)
    return dict(task)


@app.get("/tasks/{task_id}")
async def get_task(task_id: str, authorization: Optional[str] = Header(default=None)) -> dict:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    if task_id in _live:
        return dict(_live[task_id])
    try:
        return await _in_thread(load_task, _bucket, task_id, STORE_NOT_FOUND)
    except TaskNotFound:
        raise HTTPException(status_code=404, detail="task not found") from None
    except Exception as exc:
        log.warning("[%s] could not read the task record: %s", task_id, exc)
        raise HTTPException(status_code=503, detail="storage is not available; try again") from exc


@app.get("/health")
async def health() -> dict:
    return {
        "ok": _load_error is None,
        "service": "model-triposg",
        "ready": bool(_load_finished and _load_finished.is_set()) and _load_error is None,
        "load_error": _load_error,
        "gpu_name": await _in_thread(gpu_name),
        "scribble_loaded": _model.scribble_loaded,
        "jobs_waiting": _jobs_waiting(),
    }


@app.get("/")
async def root() -> dict:
    return {
        "service": "model-triposg",
        "modes": list(MODES),
        "endpoints": ["POST /infer", "GET /tasks/{task_id}", "GET /files/{name}", "GET /health"],
    }
