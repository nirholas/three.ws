"""
Rigging service for animals, creatures and objects: takes a GLB and returns it
with a skeleton and skin weights. It runs UniRig and SkinTokens (see pipeline.py)
and needs an NVIDIA GPU.

API contract:
  POST /rig        { glb_url }  -> 202 { task_id, status: "queued" }
  GET  /tasks/:id  -> { task_id, status, result_url?, error?, elapsed_ms? }
                   status is queued, running, done or failed
  GET  /files/...  -> a finished GLB (local storage only; no auth)
  GET  /health     -> { ok, gpu, waiting }

One job runs at a time, because SkinTokens uses a fixed port. The others wait.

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
  UNIRIG_DIR         UniRig checkout (default: /app/unirig)
  SKINTOKENS_DIR     SkinTokens checkout (default: /app/skintokens)
  TASK_TIMEOUT_S     time limit for one job (default: 1200)
  MAX_WAITING        jobs accepted and not finished before new ones are refused
                     (default: 20)
  ALLOW_LOCAL_URLS   1 lets glb_url be http and point at this machine or its
                     network. For local testing only: it turns off the check that
                     keeps callers from reaching internal services.
"""

from __future__ import annotations

import asyncio
import logging
import os
import subprocess
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

import result_store
from download_models import folders_from_env, missing_files
from isolate import check_glb
from mesh_check import InvalidMeshError
from pipeline import PipelineStepError, run_pipeline
from task_store import TaskNotFound, load_task, persist_task, prune_tasks, public_view
from worker_security import UnsafeUrlError, fetch_remote_bytes_async, require_api_key, safe_error

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
# httpx logs every URL it fetches, and a caller's URL may carry a signature.
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("rig-nonhuman")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
GCS_BUCKET = os.environ.get("GCS_BUCKET", "")
result_store.require_storage_config()
FOLDERS = folders_from_env()
TASK_TIMEOUT_S = float(os.environ.get("TASK_TIMEOUT_S", "1200"))
MAX_WAITING = int(os.environ.get("MAX_WAITING", "20"))
ALLOW_LOCAL_URLS = os.environ.get("ALLOW_LOCAL_URLS") == "1"

MAX_GLB_BYTES = 64 * 1024 * 1024
FETCH_TIMEOUT_S = 120.0
MAX_BODY_BYTES = 16 * 1024  # a request holds one address

# What "no such object" looks like to the storage in use. The Google library is
# only imported, and only needs to be installed, when a bucket is set.
STORE_NOT_FOUND: tuple = (result_store.LocalNotFound,)
if GCS_BUCKET:
    from google.api_core.exceptions import NotFound

    STORE_NOT_FOUND += (NotFound,)

_bucket = None  # a GCS bucket, or result_store.LocalBucket
_gpu: Optional[str] = None
_worker: Optional[ThreadPoolExecutor] = None
_stop = threading.Event()
_lock = threading.Lock()
_tasks: dict[str, dict] = {}


def _gpu_name() -> Optional[str]:
    try:
        found = subprocess.run(
            ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
            capture_output=True, text=True, timeout=20, env={"PATH": os.environ.get("PATH", os.defpath)},
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return found.stdout.strip().splitlines()[0] if found.returncode == 0 and found.stdout.strip() else None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _gpu, _worker
    missing = missing_files(FOLDERS)
    if missing:
        raise RuntimeError(f"model file {missing[0]} is missing; run download_models.py first")
    _bucket = result_store.open_bucket(GCS_BUCKET)
    _gpu = _gpu_name()
    if _gpu is None:
        log.warning("nvidia-smi found no GPU; UniRig and SkinTokens need one")
    _stop.clear()
    _worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="rig")
    log.info("ready, GPU: %s", _gpu)
    yield
    _stop.set()
    _worker.shutdown(wait=True, cancel_futures=True)


class BodyLimit:
    """Refuses a large request body while it arrives. FastAPI would read and
    parse all of it before the route can check the key."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        body, more = b"", True
        while more:
            message = await receive()
            if message["type"] != "http.request":  # the caller has gone
                return
            body += message.get("body", b"")
            more = message.get("more_body", False)
            if len(body) > MAX_BODY_BYTES:
                answer = JSONResponse({"detail": "request body too large"}, 413, {"connection": "close"})
                return await answer(scope, receive, send)
        pending = [{"type": "http.request", "body": body, "more_body": False}]

        async def replay():
            return pending.pop() if pending else await receive()

        await self.app(scope, replay, send)


app = FastAPI(title="rig-nonhuman", lifespan=lifespan)
app.add_middleware(BodyLimit)
result_store.mount_files_route(app, lambda: _bucket)


def _require_api_key(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


async def _download(url: str) -> bytes:
    async with httpx.AsyncClient(timeout=30, follow_redirects=ALLOW_LOCAL_URLS) as client:
        if not ALLOW_LOCAL_URLS:
            return await fetch_remote_bytes_async(client, url, max_bytes=MAX_GLB_BYTES)
        data = bytearray()
        async with client.stream("GET", url) as resp:
            resp.raise_for_status()
            async for chunk in resp.aiter_bytes(65536):
                data += chunk
                if len(data) > MAX_GLB_BYTES:
                    raise ValueError(f"response exceeded {MAX_GLB_BYTES} bytes")
        return bytes(data)


def _fetch_glb(url: str, deadline: float) -> bytes:
    """Download the caller's file, with a limit on the total time: httpx only
    limits the wait for the next piece. Runs in the worker thread."""
    allowed = min(FETCH_TIMEOUT_S, deadline - time.monotonic())
    try:
        return asyncio.run(asyncio.wait_for(_download(url), allowed))
    except UnsafeUrlError as exc:
        raise InvalidMeshError(f"refused to fetch glb_url: {exc}") from exc
    except httpx.HTTPStatusError as exc:
        raise InvalidMeshError(f"glb_url returned HTTP {exc.response.status_code}") from exc
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        # The exception text can hold the URL, which may be signed.
        raise InvalidMeshError(f"could not fetch glb_url: {type(exc).__name__}") from exc
    except asyncio.TimeoutError as exc:
        raise InvalidMeshError(f"glb_url took longer than {allowed:.0f}s to download") from exc
    except ValueError as exc:  # over MAX_GLB_BYTES
        raise InvalidMeshError(str(exc)) from exc


def _persist(task: dict) -> None:
    """Write the task record to storage, so it survives a restart. A storage
    error is logged, not raised: this process still answers from memory."""
    try:
        persist_task(_bucket, dict(task))
    except Exception as exc:
        log.warning("[%s] could not persist task record: %s", task["task_id"], type(exc).__name__)


def _rig(task_id: str, glb_url: str, deadline: float) -> str:
    upload = _fetch_glb(glb_url, deadline)
    with tempfile.TemporaryDirectory(prefix="rig-", ignore_cleanup_errors=True) as tmp:
        workdir = Path(tmp).resolve()
        mesh_glb = workdir / "input.glb"
        check_glb(upload, mesh_glb, timeout_s=deadline - time.monotonic(), stop=_stop)
        rigged = run_pipeline(mesh_glb, workdir, FOLDERS["unirig"].resolve(), FOLDERS["skintokens"].resolve(),
                              timeout_s=deadline - time.monotonic(), stop=_stop)
        name = f"rigs/{task_id}.glb"
        _bucket.blob(name).upload_from_string(rigged.read_bytes(), content_type="model/gltf-binary")
    return result_store.public_url(_bucket, name)


def _run_job(task_id: str, glb_url: str) -> None:
    task = _tasks[task_id]
    task["status"] = "running"
    started = time.monotonic()
    try:
        outcome = {"status": "done", "result_url": _rig(task_id, glb_url, started + TASK_TIMEOUT_S)}
    except (InvalidMeshError, PipelineStepError) as exc:
        # Both write their messages for the caller.
        log.warning("[%s] failed: %s", task_id, exc)
        outcome = {"status": "failed", "error": str(exc)}
    except Exception as exc:
        outcome = {"status": "failed", "error": safe_error(exc, context=f"[{task_id}] rigging")}
    task.update(outcome, elapsed_ms=int((time.monotonic() - started) * 1000), finished_at=time.time())
    log.info("[%s] %s in %d ms", task_id, task["status"], task["elapsed_ms"])
    _persist(task)


def _waiting() -> int:
    return sum(1 for task in list(_tasks.values()) if task["status"] in ("queued", "running"))


class RigRequest(BaseModel):
    glb_url: str = Field(..., max_length=2048, description="https URL of the GLB to rig")


# Plain functions, so FastAPI runs them in threads and storage cannot hold up
# the event loop.
@app.post("/rig", status_code=202)
def rig(body: RigRequest, authorization: Optional[str] = Header(default=None)) -> dict:
    _require_api_key(authorization)
    task_id = str(uuid.uuid4())
    task = {"task_id": task_id, "status": "queued"}
    with _lock:
        prune_tasks(_tasks, time.time())
        if _waiting() >= MAX_WAITING:
            raise HTTPException(status_code=429, detail="too many jobs are waiting; try again later")
        _tasks[task_id] = task
    _persist(task)
    _worker.submit(_run_job, task_id, body.glb_url)
    return {"task_id": task_id, "status": "queued"}


@app.get("/tasks/{task_id}")
def get_task(task_id: str, authorization: Optional[str] = Header(default=None)) -> dict:
    _require_api_key(authorization)
    task = _tasks.get(task_id)
    if task is not None:
        return public_view(dict(task))
    try:
        return load_task(_bucket, task_id, not_found=STORE_NOT_FOUND)
    except TaskNotFound:
        raise HTTPException(status_code=404, detail="task not found")
    except Exception as exc:
        log.warning("task store read failed: %s", type(exc).__name__)
        raise HTTPException(status_code=503, detail="task store temporarily unavailable; retry")


@app.get("/health")
async def health() -> dict:
    return {"ok": True, "gpu": _gpu, "waiting": _waiting()}
