"""
Background removal service: takes an image and returns it as a PNG with a
transparent background. It runs rembg (MIT) and its ONNX models on the CPU.

API contract:
  POST /remove   { image: data-uri|url, model?: name }
              →  202 { task_id, status: "queued", model }
       model is one of u2net | isnet-general-use | u2net_human_seg | silueta |
       birefnet-general-lite, or the short names isnet and birefnet. Anything
       else runs the default model; the response names the one used.

  GET  /tasks/:id → { task_id, status, model, result_url?, width?, height?,
                      elapsed_ms?, reason?, error? }

  GET  /files/... → a finished PNG (local storage only; no auth)

  GET  /health    → { ok, models_loaded, models_available, default_model, ... }

Storage is one of two places, chosen by which variable is set:
  FILES_DIR          a local directory (a Docker volume), served at GET /files
  GCS_BUCKET         a Google Cloud Storage bucket. Wins when both are set, and
                     needs requirements-gcs.txt.

Environment variables:
  API_KEY            shared bearer secret (required)
  FILES_DIR          output directory, or
  GCS_BUCKET         output bucket
  PUBLIC_FILES_BASE  URL of GET /files as callers see it, used in result_url
                     (default: http://localhost:8080/files)
  FILES_TTL_HOURS    age at which local files are deleted (default: 72)
  MODEL              default model name (default: isnet-general-use)
  MAX_CONCURRENT     removals running at once (default: 4)
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import contextlib
import io
import logging
import os
import threading
import time
import uuid
from typing import Optional

# rembg imports a matting library that numba compiles for over a minute on
# first use. This service never calls it, so skip the compilation.
os.environ.setdefault("NUMBA_DISABLE_JIT", "1")

import httpx
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException
from PIL import Image
from pydantic import BaseModel, Field

import result_store
from rembg_policy import (
    CANONICAL_MODELS,
    MAX_TASKS,
    SourceImageError,
    TASK_RETENTION_S,
    canonical_model,
    mask_verdict,
    prune_tasks,
    removal_failure_message,
)
from task_store import TaskNotFound, load_task, persist_task, public_view
from worker_security import (
    UnsafeUrlError,
    UnsupportedImageError,
    fetch_remote_bytes,
    open_caller_image,
    require_api_key,
    safe_error,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
# httpx logs every URL it fetches, and a caller's URL may carry a signature.
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("rembg-worker")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
GCS_BUCKET = os.environ.get("GCS_BUCKET", "")
result_store.require_storage_config()
MAX_CONCURRENT = int(os.environ.get("MAX_CONCURRENT", "4"))
DEFAULT_MODEL = canonical_model(os.environ.get("MODEL", ""))

USER_AGENT = "rembg-worker/1.0"
FETCH_TIMEOUT_S = 30.0
MAX_SOURCE_BYTES = 16 * 1024 * 1024

# What "no such object" looks like to the storage in use. The Google library is
# only imported, and only needs to be installed, when a bucket is set.
STORE_NOT_FOUND: tuple = (result_store.LocalNotFound,)
if GCS_BUCKET:
    from google.api_core.exceptions import NotFound

    STORE_NOT_FOUND += (NotFound,)

_sessions: dict[str, object] = {}
_sessions_lock = threading.Lock()
# One BiRefNet run needs over 6 GB, so they take turns.
_birefnet_lock = threading.Lock()
_bucket = None  # a GCS bucket, or result_store.LocalBucket
_sem: Optional[asyncio.Semaphore] = None
_tasks: dict[str, dict] = {}


def _get_session(model_name: str):
    """Build and cache a rembg session. The lock keeps two worker threads from
    loading the same model twice."""
    canon = canonical_model(model_name, fallback=DEFAULT_MODEL)
    session = _sessions.get(canon)
    if session is not None:
        return session
    with _sessions_lock:
        session = _sessions.get(canon)
        if session is None:
            import onnxruntime
            import rembg

            # The arena would keep the memory of the largest run for good,
            # several GB after BiRefNet, and it does not make runs faster.
            options = onnxruntime.SessionOptions()
            options.enable_cpu_mem_arena = False
            session = rembg.new_session(canon, sess_opts=options)
            _sessions[canon] = session
            log.info("loaded model: %s", canon)
        return session


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _sem
    _bucket = result_store.open_bucket(GCS_BUCKET)
    _sem = asyncio.Semaphore(MAX_CONCURRENT)
    # Load the default model now so the first job does not wait for it. The
    # others load when first asked for.
    await asyncio.get_running_loop().run_in_executor(None, _get_session, DEFAULT_MODEL)
    log.info("ready, default model: %s", DEFAULT_MODEL)
    yield


app = FastAPI(title="rembg-service", lifespan=lifespan)
result_store.mount_files_route(app, lambda: _bucket)


def _require_api_key(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def _open_image(data: bytes) -> Image.Image:
    """Decode the caller's PNG, JPEG or WebP. RGBA, because rembg composites
    the cutout onto an RGBA canvas and fails on any other mode."""
    try:
        return open_caller_image(data, "RGBA")
    except UnsupportedImageError as exc:
        raise SourceImageError(str(exc)) from exc


def _decode_image(src: str) -> Image.Image:
    if src.startswith("data:image"):
        _, _, payload = src.partition(",")
        try:
            raw = base64.b64decode(payload, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise SourceImageError("the data URI payload is not valid base64") from exc
        if len(raw) > MAX_SOURCE_BYTES:
            raise SourceImageError(f"the image is larger than {MAX_SOURCE_BYTES} bytes")
        return _open_image(raw)
    if src.startswith("https://"):
        try:
            data = fetch_remote_bytes(
                src,
                timeout=FETCH_TIMEOUT_S,
                max_bytes=MAX_SOURCE_BYTES,
                headers={"User-Agent": USER_AGENT},
            )
        except UnsafeUrlError as exc:
            raise SourceImageError(f"refused to fetch the image: {exc}") from exc
        except httpx.HTTPStatusError as exc:
            raise SourceImageError(
                f"the image URL returned HTTP {exc.response.status_code}"
            ) from exc
        except (httpx.HTTPError, httpx.InvalidURL) as exc:
            raise SourceImageError(f"could not fetch the image URL: {type(exc).__name__}") from exc
        except ValueError as exc:
            # fetch_remote_bytes raises ValueError once the body passes max_bytes.
            raise SourceImageError(str(exc)) from exc
        return _open_image(data)
    raise SourceImageError("image must be an https:// URL or a data:image/... URI")


def _run_removal(img: Image.Image, model_name: str) -> Image.Image:
    """Cut the subject out, returning an RGBA image.

    The image goes to rembg as a PIL image, not as re-encoded bytes: that is
    faster, and it keeps the EXIF orientation rembg uses to turn phone photos
    upright.
    """
    import rembg

    session = _get_session(model_name)
    turn = _birefnet_lock if model_name.startswith("birefnet") else contextlib.nullcontext()
    with turn:
        return rembg.remove(img, session=session)


def _encode_png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


async def _persist(task: dict) -> None:
    """Write the task record to storage, so another instance can answer a poll.
    A storage error is logged, not raised: this instance still answers from
    memory, and the next state change writes the record again."""
    snapshot = dict(task)
    try:
        await asyncio.get_running_loop().run_in_executor(None, persist_task, _bucket, snapshot)
    except Exception as exc:
        log.warning("[%s] could not persist task record: %s", task.get("task_id"), exc)


async def _process(task_id: str, image_src: str, model_name: str) -> None:
    try:
        await _process_inner(task_id, image_src, model_name)
    finally:
        await _persist(_tasks[task_id])


async def _process_inner(task_id: str, image_src: str, model_name: str) -> None:
    async with _sem:
        _tasks[task_id]["status"] = "running"
        loop = asyncio.get_running_loop()
        t0 = time.time()
        try:
            img = await loop.run_in_executor(None, _decode_image, image_src)
            result = await loop.run_in_executor(None, _run_removal, img, model_name)

            # A mask that kept nothing or everything is a failed removal, not a
            # result to hand back as if it had worked.
            ok, reason = mask_verdict(result.getchannel("A").histogram())
            if not ok:
                log.info("[%s] removal rejected: %s mask", task_id, reason)
                _tasks[task_id].update({
                    "status": "failed",
                    "reason": reason,
                    "error": removal_failure_message(reason),
                    "elapsed_ms": int((time.time() - t0) * 1000),
                    "finished_at": time.time(),
                })
                return

            # Off the event loop: a large PNG takes seconds to compress, and
            # polls and health checks would wait for it.
            png_bytes = await loop.run_in_executor(None, _encode_png, result)

            blob_name = f"rembg/{task_id}.png"
            blob = _bucket.blob(blob_name)
            await loop.run_in_executor(
                None,
                lambda: blob.upload_from_string(png_bytes, content_type="image/png"),
            )
            result_url = result_store.public_url(_bucket, blob_name)

            elapsed = time.time() - t0
            _tasks[task_id].update({
                "status": "done",
                "result_url": result_url,
                "width": result.width,
                "height": result.height,
                "elapsed_ms": int(elapsed * 1000),
                "finished_at": time.time(),
            })
            log.info("[%s] done in %.2fs, %d bytes", task_id, elapsed, len(png_bytes))

        except SourceImageError as exc:
            # The input is at fault, so tell the caller what is wrong with it.
            log.warning("[%s] rejected source image: %s", task_id, exc)
            _tasks[task_id].update({
                "status": "failed",
                "error": str(exc),
                "elapsed_ms": int((time.time() - t0) * 1000),
                "finished_at": time.time(),
            })
        except Exception as exc:
            _tasks[task_id].update({
                "status": "failed",
                "error": safe_error(exc, context=f"[{task_id}] rembg"),
                "elapsed_ms": int((time.time() - t0) * 1000),
                "finished_at": time.time(),
            })


class RemoveRequest(BaseModel):
    image: str = Field(..., description="data-uri or https URL of the source image")
    model: Optional[str] = Field(default=None, description="model name; omit for the default")


@app.post("/remove", status_code=202)
async def remove_background(
    body: RemoveRequest,
    background_tasks: BackgroundTasks,
    authorization: Optional[str] = Header(default=None),
) -> dict:
    _require_api_key(authorization)
    model_name = canonical_model(body.model, fallback=DEFAULT_MODEL)
    task_id = str(uuid.uuid4())
    now = time.time()
    evicted = prune_tasks(_tasks, now)
    if evicted:
        log.info("pruned %d finished task(s), %d retained", len(evicted), len(_tasks))
    _tasks[task_id] = {
        "task_id": task_id,
        "status": "queued",
        "model": model_name,
        "created_at": now,
    }
    # Written before the 202, so a poll that lands on another instance finds
    # the job straight away.
    await _persist(_tasks[task_id])
    background_tasks.add_task(_process, task_id, body.image, model_name)
    return {"task_id": task_id, "status": "queued", "model": model_name}


@app.get("/tasks/{task_id}")
async def get_task(task_id: str, authorization: Optional[str] = Header(default=None)) -> dict:
    _require_api_key(authorization)
    task = _tasks.get(task_id)
    if task is not None:
        return public_view(task)
    # Accepted by another instance, or before a restart.
    try:
        return await asyncio.get_running_loop().run_in_executor(
            None, lambda: load_task(_bucket, task_id, not_found=STORE_NOT_FOUND)
        )
    except TaskNotFound:
        raise HTTPException(status_code=404, detail="task not found")
    except Exception as exc:
        log.warning("[%s] task store read failed: %s", task_id, exc)
        raise HTTPException(status_code=503, detail="task store temporarily unavailable; retry")


@app.get("/health")
async def health() -> dict:
    return {
        "ok": True,
        "service": "rembg",
        "models_loaded": list(_sessions),
        "models_available": list(CANONICAL_MODELS),
        "default_model": DEFAULT_MODEL,
        "tasks_tracked": len(_tasks),
        "task_retention_s": TASK_RETENTION_S,
        "max_tasks": MAX_TASKS,
    }
