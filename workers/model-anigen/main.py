"""AniGen service: one picture in, one rigged GLB out.

  POST /infer       { images: [data-uri|url, ...], seed?: int }
                    -> 202 { task_id, status: "queued" }
                    AniGen uses one picture. When several are sent, the first is used.
  GET  /tasks/{id}  -> { task_id, status, result_url?, rigged?, joint_count?, error?, ... }
  GET  /results/{id}.glb  the GLB (local storage only)
  GET  /health      -> { ok, ready, load_error, ... }. 503 once loading has failed for good.
  GET  /            -> { service, ready, endpoints }

README.md lists the environment variables.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import logging
import os
import tempfile
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional
from urllib.parse import urlsplit

import httpx
from fastapi import FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, ValidationError

import pipeline
from storage_backend import GcsStorage, LocalStorage
from worker_security import (
    UnsafeUrlError,
    UnsupportedImageError,
    fetch_remote_bytes_async,
    require_api_key,
    safe_error,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
# httpx logs every URL it fetches, and a caller's URL may carry a signature.
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("model-anigen")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
GCS_BUCKET = os.environ.get("GCS_BUCKET", "").strip()
FILES_DIR = os.environ.get("FILES_DIR", "").strip()
if not GCS_BUCKET and not FILES_DIR:
    raise RuntimeError("set FILES_DIR to a folder for the results, or GCS_BUCKET")
FILES_TTL_HOURS = float(os.environ.get("FILES_TTL_HOURS", "72"))
MAX_QUEUED = int(os.environ.get("MAX_QUEUED", "8"))
IMAGE_FETCH_TIMEOUT_S = float(os.environ.get("IMAGE_FETCH_TIMEOUT_S", "60"))
MODEL_LOAD_ATTEMPTS = max(1, int(os.environ.get("MODEL_LOAD_ATTEMPTS", "4")))
MODEL_LOAD_RETRY_BASE_S = float(os.environ.get("MODEL_LOAD_RETRY_BASE_S", "15"))
MODEL_LOAD_RETRY_CAP_S = float(os.environ.get("MODEL_LOAD_RETRY_CAP_S", "120"))

MAX_IMAGE_BYTES = 16 * 1024 * 1024
MAX_BODY_BYTES = 24 * 1024 * 1024  # one full-size picture as base64
MODEL_WAIT_S = 900.0
MAX_SEED = 2**32 - 1  # the range numpy accepts
DEFAULT_SEED = 42

_storage: LocalStorage | GcsStorage | None = None
_load_task: Optional[asyncio.Task] = None
_load_finished: Optional[asyncio.Event] = None  # set on success and on final failure
_load_error: Optional[str] = None
_load_attempts = 0
_ready = False
# AniGen seeds torch and numpy globally, so two runs at once would change each
# other's result. They also have to share one GPU.
_gpu: Optional[asyncio.Semaphore] = None
_decoding: Optional[asyncio.Semaphore] = None
# Apart from decoding, so that slow links do not hold up data URIs.
_downloading: Optional[asyncio.Semaphore] = None
# Tasks not finished yet. Finished ones are read from storage.
_active: dict[str, dict] = {}
# asyncio keeps only weak references to its tasks, so hold them here.
_running: set[asyncio.Task] = set()


class ImageSourceError(ValueError):
    """The caller's picture could not be read. The message is returned to them."""


class ModelUnavailableError(RuntimeError):
    """The model did not load. The message is returned to the caller."""


async def _load_model() -> None:
    """Load the model in the background, with retries. A last failure is kept
    and shown on /health."""
    global _load_error, _load_attempts, _ready
    for attempt in range(1, MODEL_LOAD_ATTEMPTS + 1):
        _load_attempts = attempt
        try:
            await asyncio.to_thread(pipeline.load_pipeline)
            _ready = True
            log.info("model loaded")
            break
        except Exception as exc:  # noqa: BLE001 - reported on /health and on tasks
            if attempt == MODEL_LOAD_ATTEMPTS:
                _load_error = safe_error(exc, context="model load")
                break
            delay = min(MODEL_LOAD_RETRY_BASE_S * 2 ** (attempt - 1), MODEL_LOAD_RETRY_CAP_S)
            log.warning("model load %d/%d failed (%s), next try in %.0f s",
                        attempt, MODEL_LOAD_ATTEMPTS, exc, delay)
            await asyncio.sleep(delay)
    _load_finished.set()


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _storage, _load_task, _load_finished, _load_error, _ready, _gpu, _decoding, _downloading
    _storage = GcsStorage(GCS_BUCKET) if GCS_BUCKET else LocalStorage(FILES_DIR, FILES_TTL_HOURS * 3600)
    _load_finished = asyncio.Event()
    _load_error, _ready = None, False
    _gpu = asyncio.Semaphore(1)
    _decoding = asyncio.Semaphore(2)
    _downloading = asyncio.Semaphore(2)
    _load_task = asyncio.create_task(_load_model())
    yield
    for running in (_load_task, *_running):
        running.cancel()


app = FastAPI(title="model-anigen", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


def _auth(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


async def _fetch_image(url: str) -> bytes:
    async with httpx.AsyncClient(follow_redirects=False, timeout=30.0) as client:
        # httpx only limits each read. This limits the whole download, so a
        # server that sends one byte at a time cannot hold a job for ever.
        return await asyncio.wait_for(
            fetch_remote_bytes_async(client, url, max_bytes=MAX_IMAGE_BYTES), IMAGE_FETCH_TIMEOUT_S
        )


def _check_port(url: str) -> None:
    """httpx fails on a port above 65535 with an error of no use to the caller."""
    parts = urlsplit(url)
    try:
        parts.port
    except ValueError:
        # Its text can hold a piece of the URL.
        raise ImageSourceError("the image URL has an invalid port") from None


def _image_bytes(source: str) -> bytes:
    """The bytes behind a data URI or an https URL. Blocking."""
    if source.startswith("data:image"):
        _, _, payload = source.partition(",")
        try:
            data = base64.b64decode(payload, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ImageSourceError("the data URI payload is not valid base64") from exc
        if len(data) > MAX_IMAGE_BYTES:
            raise ImageSourceError(f"the image is larger than {MAX_IMAGE_BYTES} bytes")
        return data
    if source.startswith("https://"):
        try:
            _check_port(source)
            # In a loop of its own: the DNS lookup inside would block the server's.
            return asyncio.run(_fetch_image(source))
        except UnsafeUrlError as exc:
            raise ImageSourceError(f"refused to fetch the image: {exc}") from exc
        except httpx.HTTPStatusError as exc:
            raise ImageSourceError(f"the image URL returned HTTP {exc.response.status_code}") from exc
        except TimeoutError as exc:
            raise ImageSourceError(
                f"the image did not download within {IMAGE_FETCH_TIMEOUT_S:.0f} s") from exc
        except (httpx.HTTPError, httpx.InvalidURL) as exc:
            # Its text can hold the URL, which may be signed.
            raise ImageSourceError(f"could not fetch the image URL: {type(exc).__name__}") from exc
        except ValueError as exc:
            raise ImageSourceError(str(exc)) from exc
    raise ImageSourceError("image must be an https:// URL or a data:image/... URI")


async def _read_image(source: str):
    async with _downloading if source.startswith("https://") else _decoding:
        data = await asyncio.to_thread(_image_bytes, source)
    async with _decoding:
        try:
            return await asyncio.to_thread(pipeline.prepare_image, data)
        except UnsupportedImageError as exc:
            raise ImageSourceError(str(exc)) from exc


def _generate(task_id: str, image, seed: int) -> dict:
    """Run AniGen and store the GLB. Blocking."""
    try:
        with tempfile.TemporaryDirectory(prefix="anigen-") as tmp:
            output_glb = Path(tmp) / "rigged.glb"
            joint_count = pipeline.run_anigen(image, output_glb, seed=seed)
            glb = output_glb.read_bytes()
        return {
            "result_url": _storage.write_result(task_id, glb),
            "rigged": True,
            "joint_count": joint_count,
            "views_used": 1,
            "bytes": len(glb),
        }
    finally:
        pipeline.release_gpu_memory()


async def _save(task: dict) -> bool:
    """Write the task record. A storage error is logged, not raised: this
    process still answers from memory."""
    try:
        await asyncio.to_thread(_storage.write_task, dict(task))
        return True
    except Exception as exc:  # noqa: BLE001
        log.warning("[%s] could not store the task record: %s", task["task_id"], exc)
        return False


async def _run_job(task_id: str, source: str, seed: int) -> None:
    task = _active[task_id]
    started = time.monotonic()
    try:
        image = await _read_image(source)
        try:
            await asyncio.wait_for(_load_finished.wait(), MODEL_WAIT_S)
        except TimeoutError as exc:
            raise ModelUnavailableError("the model is still loading, try again later") from exc
        if _load_error:
            raise ModelUnavailableError(f"the model did not load: {_load_error}")
        async with _gpu:
            task["status"] = "running"
            await _save(task)
            started = time.monotonic()
            result = await asyncio.to_thread(_generate, task_id, image, seed)
        task.update(result, status="done")
    except (ImageSourceError, ModelUnavailableError, pipeline.GenerationError) as exc:
        task.update(status="failed", error=str(exc))
    except Exception as exc:  # noqa: BLE001
        task.update(status="failed", error=safe_error(exc, context=f"[{task_id}]"))
    task["elapsed_ms"] = int((time.monotonic() - started) * 1000)
    log.info("[%s] %s in %d ms", task_id, task["status"], task["elapsed_ms"])
    if await _save(task):
        _active.pop(task_id, None)


class InferRequest(BaseModel):
    images: list[str] = Field(..., min_length=1, max_length=6)
    seed: Optional[int] = Field(None, ge=0, le=MAX_SEED)


async def _read_request(request: Request) -> InferRequest:
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            raise HTTPException(status_code=413, detail=f"the request is larger than {MAX_BODY_BYTES} bytes")
    try:
        return InferRequest.model_validate_json(bytes(body))
    except ValidationError as exc:
        # Without the input, which can be a whole picture.
        detail = exc.errors(include_url=False, include_input=False, include_context=False)
        raise HTTPException(status_code=422, detail=detail) from exc


def _refuse_when_full() -> None:
    unfinished = sum(task["status"] in ("queued", "running") for task in _active.values())
    if unfinished >= MAX_QUEUED:
        raise HTTPException(status_code=429, detail="too many jobs are waiting, try again later")


@app.post("/infer", status_code=202)
async def infer(request: Request, authorization: Optional[str] = Header(default=None)) -> dict:
    _auth(authorization)
    if _load_error:
        raise HTTPException(status_code=503, detail=f"the model did not load: {_load_error}")
    _refuse_when_full()  # before the body, which can be large, is held in memory
    body = await _read_request(request)
    _refuse_when_full()  # others may have joined meanwhile
    task_id = str(uuid.uuid4())
    task = _active[task_id] = {"task_id": task_id, "status": "queued", "model": "anigen"}
    await _save(task)
    job = asyncio.create_task(_run_job(task_id, body.images[0], DEFAULT_SEED if body.seed is None else body.seed))
    _running.add(job)
    job.add_done_callback(_running.discard)
    return {"task_id": task_id, "status": "queued"}


@app.get("/tasks/{task_id}")
async def get_task(task_id: str, authorization: Optional[str] = Header(default=None)) -> dict:
    _auth(authorization)
    if task_id in _active:
        return _active[task_id]
    try:
        return await asyncio.to_thread(_storage.read_task, task_id)
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=404, detail="task not found") from exc
    except Exception as exc:  # noqa: BLE001
        log.warning("task record could not be read: %s", exc)
        raise HTTPException(status_code=503, detail="task storage is unavailable, try again") from exc


@app.get("/results/{task_id}.glb")
async def get_result(task_id: str, authorization: Optional[str] = Header(default=None)):
    _auth(authorization)
    path = None
    if isinstance(_storage, LocalStorage):
        try:
            path = _storage.result_path(task_id)
        except ValueError:
            pass
    if path is None or not path.is_file():
        raise HTTPException(status_code=404, detail="result not found")
    return FileResponse(path, media_type="model/gltf-binary", filename=path.name)


@app.get("/")
async def root() -> dict:
    return {
        "service": "model-anigen",
        "ready": _ready,
        "endpoints": ["POST /infer", "GET /tasks/{task_id}", "GET /results/{task_id}.glb", "GET /health"],
    }


@app.get("/health")
async def health(response: Response) -> dict:
    if _load_error:
        response.status_code = 503
    return {
        "ok": _load_error is None,
        "model": "anigen",
        "ready": _ready,
        "gpu": pipeline.gpu_name(),
        "load_error": _load_error,
        "load_attempts": _load_attempts,
        "storage": "gcs" if GCS_BUCKET else "local",
    }
