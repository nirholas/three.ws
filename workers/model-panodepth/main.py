"""model-panodepth: one 360 degree photo in, a depth map in metres and a 3D shell out.

API (every route except /health and /files needs Authorization: Bearer <API_KEY>):
  POST /infer          { image_url, job_id?, max_points?, mesh?, max_faces? } -> 202 { task_id }
  GET  /tasks/{id}     -> { task_id, status, stage, progress, result?, error? }
                          status: queued | running | succeeded | failed
  GET  /files/{path}   -> a finished result (local storage only)
  GET  /health         -> { ok, gpu_available, model, weights_present, model_loaded }

Environment variables:
  API_KEY            bearer secret (required)
  FILES_DIR          folder for the results (set to /data in the image), or
  GCS_BUCKET         Google Cloud Storage bucket for the results. Wins when both
                     are set, and needs requirements-gcs.txt.
  PUBLIC_FILES_BASE  address of GET /files as callers see it
  FILES_TTL_HOURS    age at which local results are deleted (default 72)
  WEIGHTS_PATH       the MoGe-2 checkpoint
  MAX_CONCURRENT     photos processed at once (default 1)
  MAX_QUEUE          unfinished tasks accepted before POST /infer answers 429 (default 32)
  PANODEPTH_DEVICE   cuda or cpu (default: cuda when there is one)
pano_depth.py reads a few more that trade quality for memory and time.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import shutil
import tempfile
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

import httpx
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, ValidationError

import pano_depth
import pipeline
import storage
from pano_io import NotEquirectError
from worker_security import (
    UnsafeUrlError,
    UnsupportedImageError,
    assert_safe_url,
    fetch_remote_bytes_async,
    require_api_key,
    safe_error,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # its INFO lines hold full URLs, which may be signed
log = logging.getLogger("panodepth")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
WEIGHTS_PATH = os.environ.get("WEIGHTS_PATH", "/weights/moge-2-vitl-normal/model.pt")
MAX_CONCURRENT = int(os.environ.get("MAX_CONCURRENT", "1"))
if MAX_CONCURRENT < 1:
    raise RuntimeError("MAX_CONCURRENT must be at least 1")
MAX_QUEUE = int(os.environ.get("MAX_QUEUE", "32"))
MAX_BODY_BYTES = 64 * 1024
MAX_IMAGE_BYTES = 200 * 1024 * 1024
READ_TIMEOUT_S = 30.0
# For the whole download. A read timeout alone lets a server that sends one byte
# at a time hold the only slot for days.
DOWNLOAD_TIMEOUT_S = 300.0
# Finished tasks kept in memory; older ones are read back from storage.
TASK_HISTORY = 256
TASK_ID = re.compile(r"[0-9a-f]{32}")

store = storage.open_store()
_tasks: dict[str, dict] = {}
# asyncio only keeps weak references to tasks, so hold them until they finish.
_jobs: set[asyncio.Task] = set()
_model = None
_model_lock = threading.Lock()
_sem: Optional[asyncio.Semaphore] = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _sem
    _sem = asyncio.Semaphore(MAX_CONCURRENT)
    if not os.path.isfile(WEIGHTS_PATH):
        log.warning("no model weights at %s: every task will fail", WEIGHTS_PATH)
    yield


app = FastAPI(title="model-panodepth", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


class TaskError(Exception):
    """A failure the caller can act on. The message is ours and safe to return."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _gpu_available() -> bool:
    try:
        import torch
    except ImportError:
        return False
    return bool(torch.cuda.is_available())


def get_model():
    global _model
    with _model_lock:
        if _model is None:
            device = os.environ.get("PANODEPTH_DEVICE") or ("cuda" if _gpu_available() else "cpu")
            _model = pano_depth.load_model(WEIGHTS_PATH, device)
    return _model


class InferRequest(BaseModel):
    image_url: str = Field(min_length=8, max_length=4096)
    job_id: Optional[str] = Field(default=None, max_length=128)
    max_points: int = Field(default=pipeline.DEFAULT_MAX_POINTS, ge=1000, le=pipeline.MAX_POINTS_CAP)
    mesh: bool = True
    max_faces: int = Field(default=pipeline.DEFAULT_MAX_FACES, ge=10_000, le=pipeline.MAX_FACES_CAP)


def _refuse(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"error": code, "message": message})


def _auth(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError:
        raise _refuse(401, "unauthorized", "Missing or invalid bearer token.") from None


UNSAFE_URL = ("unsafe_url", "The image address is not allowed. Use a public https link.")
FETCH_FAILED = ("fetch_failed", "The image could not be downloaded from that link.")


async def _fetch(url: str) -> bytes:
    async with httpx.AsyncClient(follow_redirects=False, timeout=READ_TIMEOUT_S) as client:
        return await fetch_remote_bytes_async(client, url, max_bytes=MAX_IMAGE_BYTES)


def download(url: str) -> bytes:
    """Fetch the photo, within a total time limit. Runs in a worker thread."""
    try:
        return asyncio.run(asyncio.wait_for(_fetch(url), DOWNLOAD_TIMEOUT_S))
    except UnsafeUrlError as exc:
        raise TaskError(*UNSAFE_URL) from exc
    except (httpx.HTTPError, httpx.InvalidURL, TimeoutError) as exc:
        raise TaskError(*FETCH_FAILED) from exc
    except ValueError as exc:
        if "too large" in str(exc) or "exceeded" in str(exc):
            raise TaskError("image_too_large", f"The image is larger than {MAX_IMAGE_BYTES >> 20} MB.") from exc
        raise TaskError(*FETCH_FAILED) from exc  # a redirect to a malformed address


def classify(exc: Exception, task_id: str) -> dict:
    if isinstance(exc, TaskError):
        return {"code": exc.code, "message": str(exc)}
    for kind, code in (
        (NotEquirectError, "not_equirect"),
        (UnsupportedImageError, "unsupported_image"),
        (pano_depth.NoDepthError, "no_depth"),
    ):
        if isinstance(exc, kind):
            return {"code": code, "message": str(exc)}
    return {"code": "internal", "message": safe_error(exc, context=f"panodepth task {task_id}")}


def _save(task: dict) -> None:
    """Write the task record, so another instance can answer a poll. A storage
    error is logged, not raised: this instance still answers from memory."""
    try:
        store.write_json(f"{storage.PREFIX}{task['task_id']}/task.json", dict(task))
    except Exception:  # noqa: BLE001
        log.exception("could not save the record of task %s", task["task_id"])


def _public(task: dict) -> dict:
    out = {k: task[k] for k in ("task_id", "job_id", "status", "stage", "progress") if task.get(k) is not None}
    if task["status"] == "succeeded":
        keys = task["keys"]
        out["result"] = {f"{kind}_url": store.url(keys[kind]) if keys[kind] else None for kind in ("glb", "ply", "depth")}
        out["result"]["stats"] = task["stats"]
    if task["status"] == "failed":
        out["error"] = task["error"]
    return out


def _run_task(task: dict, req: InferRequest) -> None:
    task_id = task["task_id"]
    work = None
    try:
        task.update(status="running", stage="download", progress=0.02)
        _save(task)
        work = Path(tempfile.mkdtemp(prefix="panodepth-"))
        data = download(req.image_url)

        def progress(p: float, stage: str) -> None:
            task.update(progress=round(p, 3), stage=stage)

        stats = pipeline.run(data, work, get_model(), max_points=req.max_points, mesh=req.mesh,
                             max_faces=req.max_faces, progress=progress)

        keys = {"glb": None}
        for kind, name in {"depth": "depth.exr", "ply": "scene.ply", "glb": "scene.glb"}.items():
            if kind == "glb" and not req.mesh:
                continue
            keys[kind] = f"{storage.PREFIX}{task_id}/{name}"
            store.upload_file(keys[kind], work / name)
        # Status last: a poll that sees "succeeded" must find the rest in place.
        task.update(stage="done", progress=1.0, keys=keys, stats=stats, finished_at=time.time())
        task["status"] = "succeeded"
    except Exception as exc:  # noqa: BLE001 - every failure becomes a task error the caller can read
        task.update(stage="failed", error=classify(exc, task_id), finished_at=time.time())
        task["status"] = "failed"
    finally:
        if work:
            shutil.rmtree(work, ignore_errors=True)
        _save(task)


async def _runner(task: dict, req: InferRequest) -> None:
    async with _sem:
        await asyncio.to_thread(_run_task, task, req)


def _unfinished() -> int:
    return sum(1 for t in _tasks.values() if t["status"] in ("queued", "running"))


def _forget_old_tasks() -> None:
    """Drop the oldest finished tasks. Unfinished ones exist nowhere else in full."""
    excess = len(_tasks) - TASK_HISTORY
    for task_id in [k for k, t in _tasks.items() if t["status"] in ("succeeded", "failed")][: max(0, excess)]:
        del _tasks[task_id]


async def _read_request(request: Request) -> InferRequest:
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            raise _refuse(413, "body_too_large", f"The request body is larger than {MAX_BODY_BYTES >> 10} KB.")
    try:
        return InferRequest.model_validate_json(bytes(body))
    except ValidationError as exc:
        raise RequestValidationError(exc.errors(include_url=False, include_input=False)) from None


@app.post("/infer", status_code=202)
async def infer(request: Request, authorization: Optional[str] = Header(default=None)):
    # Not a model parameter: FastAPI would read the whole body, of any size, before the key is checked.
    _auth(authorization)
    req = await _read_request(request)
    try:
        await asyncio.to_thread(assert_safe_url, req.image_url)
    except ValueError:  # UnsafeUrlError, or an address that cannot be parsed
        raise _refuse(400, *UNSAFE_URL) from None
    if _unfinished() >= MAX_QUEUE:
        raise _refuse(429, "busy", "Too many photos are waiting. Try again later.")
    task_id = uuid.uuid4().hex
    task = {"task_id": task_id, "job_id": req.job_id, "status": "queued", "stage": "queued", "progress": 0.0,
            "created_at": time.time()}
    _tasks[task_id] = task
    _forget_old_tasks()
    # Before the 202, so a poll that reaches another instance finds the task.
    await asyncio.to_thread(_save, task)
    await asyncio.to_thread(store.prune)
    job = asyncio.create_task(_runner(task, req))
    _jobs.add(job)
    job.add_done_callback(_jobs.discard)
    return {"task_id": task_id}


@app.get("/tasks/{task_id}")
async def get_task(task_id: str, authorization: Optional[str] = Header(default=None)):
    _auth(authorization)
    try:
        task = _tasks.get(task_id)
        if task is None and TASK_ID.fullmatch(task_id):
            task = await asyncio.to_thread(store.read_json, f"{storage.PREFIX}{task_id}/task.json")
        if task is not None:
            return await asyncio.to_thread(_public, task)
    except Exception:  # noqa: BLE001 - whatever the storage client raises
        log.exception("could not read task %s from storage", task_id)
        raise _refuse(503, "storage_unavailable", "Storage cannot be read right now. Try again.") from None
    raise _refuse(404, "not_found", "No such task.")


@app.api_route("/files/{key:path}", methods=["GET", "HEAD"], include_in_schema=False)
def get_file(key: str):
    """No key needed: the path holds an unguessable task id. CORS is open so a
    web page can load the result."""
    path = store.servable_path(key)
    if path is None:
        raise _refuse(404, "not_found", "No such file.")
    return FileResponse(path, media_type=storage.CONTENT_TYPES[path.suffix], headers={
        "access-control-allow-origin": "*",
        "x-content-type-options": "nosniff",
    })


@app.get("/health")
def health():
    return {
        "ok": True,
        "gpu_available": _gpu_available(),
        "model": pano_depth.MODEL_ID,
        "weights_present": os.path.isfile(WEIGHTS_PATH),
        "model_loaded": _model is not None,
    }
