"""
Auto-rigging service: adds a Mixamo-named skeleton, skin weights and the 52
ARKit face shapes to a humanoid GLB.

Make-It-Animatable (MIT) predicts the joints and weights, rig_glb.py writes
them into the original file, and blendshapes.py adds the face shapes from
ICT-FaceKit (MIT).

A model that does not look human can go to a second service that rigs other
shapes, when RIG_NONHUMAN_URL names one. It must offer the same POST /rig and
GET /tasks. The caller polls this service either way.

API contract:
  POST /rig   { glb_url: str, blendshapes?: bool, subject?: "humanoid" | "creature" }
           -> 202 { task_id, status: "queued" }
  GET  /tasks/:id -> { task_id, status, result_url?, error?, elapsed_ms? }
  GET  /files/... -> a finished GLB (local storage only; no auth)
  GET  /health    -> { ok, model, device, model_loaded, queued, nonhuman_worker_configured }

Task state is in memory: run one copy. After a restart old task ids are 404.

Environment variables:
  API_KEY            shared bearer secret (required)
  FILES_DIR          output directory, or
  GCS_BUCKET         output bucket (needs requirements-gcs.txt)
  PUBLIC_FILES_BASE  URL of GET /files as callers see it
                     (default http://localhost:8080/files)
  FILES_TTL_HOURS    age at which local files are deleted (default 72)
  MIA_DIR            Make-It-Animatable checkout (default /app/mia)
  ARKIT_TEMPLATE     face shape template (default /app/assets/arkit_template.npz)
  TASK_TIMEOUT_S     limit for rigging one model (default 420)
  MAX_QUEUED         unfinished tasks accepted before 429 (default 16)
  MAX_VERTICES       largest model accepted (default 500000)
  RIG_NONHUMAN_URL        base URL of the other rigging service (default: none)
  RIG_NONHUMAN_API_KEY    its bearer secret
  RIG_NONHUMAN_TIMEOUT_S  limit for a forwarded task (default 1500)
  ALLOW_LOCAL_URLS   1 lets glb_url be http and point at this machine or its
                     network. For local testing only.
"""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
import tempfile
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

import httpx
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Request
from pydantic import BaseModel, Field, ValidationError, field_validator

import children
import result_store
from children import JobError
from rig_route import NONHUMAN_ENGINE, choose_engine, normalize_subject
from worker_security import require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
# httpx logs every URL in full at INFO, and a signed link is a secret.
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("rig")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
GCS_BUCKET = os.environ.get("GCS_BUCKET", "")
result_store.require_storage_config()
TASK_TIMEOUT_S = float(os.environ.get("TASK_TIMEOUT_S", "420"))
MAX_QUEUED = int(os.environ.get("MAX_QUEUED", "16"))
RIG_NONHUMAN_URL = os.environ.get("RIG_NONHUMAN_URL", "").rstrip("/")
RIG_NONHUMAN_API_KEY = os.environ.get("RIG_NONHUMAN_API_KEY", "")
RIG_NONHUMAN_TIMEOUT_S = float(os.environ.get("RIG_NONHUMAN_TIMEOUT_S", "1500"))
ALLOW_LOCAL_URLS = os.environ.get("ALLOW_LOCAL_URLS") == "1"
MAX_PREPARING = 2
MAX_REQUEST_BYTES = 16 * 1024
# Finished tasks are forgotten after this long.
TASK_TTL_S = 3600.0
NONHUMAN_POLL_INTERVAL_S = 2.0

_tasks: dict[str, dict] = {}
_bucket = None  # a GCS bucket, or result_store.LocalBucket
_engine = children.Engine()
_gpu: Optional[asyncio.Lock] = None
_preparing: Optional[asyncio.Semaphore] = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _gpu, _preparing
    _bucket = result_store.open_bucket(GCS_BUCKET)
    _gpu = asyncio.Lock()
    _preparing = asyncio.Semaphore(MAX_PREPARING)
    # Before serving, so a wrong setup fails here and not on the first job.
    await _engine.start()
    try:
        yield
    finally:
        await _engine.stop()


app = FastAPI(title="rig", lifespan=lifespan)
result_store.mount_files_route(app, lambda: _bucket)


def _require_api_key(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def _unfinished() -> int:
    return sum(1 for t in _tasks.values() if t["status"] in ("queued", "running"))


def _prune_tasks() -> None:
    cutoff = time.time() - TASK_TTL_S
    for tid in [t for t, v in _tasks.items() if v.get("finished_at", cutoff) < cutoff]:
        del _tasks[tid]


def _store(task_id: str, path: Path) -> str:
    name = f"rigged/{task_id}.glb"
    options = {}
    if GCS_BUCKET:
        # The library's default does not retry uploads that have no
        # precondition. The name is new for each task, so sending again is safe.
        from google.cloud.storage.retry import DEFAULT_RETRY

        options["retry"] = DEFAULT_RETRY
    _bucket.blob(name).upload_from_string(path.read_bytes(), content_type="model/gltf-binary", **options)
    return result_store.public_url(_bucket, name)


async def _forward_to_nonhuman(glb_url: str) -> str:
    """Hand the model to the other service and wait for its answer."""
    headers = {"Authorization": f"Bearer {RIG_NONHUMAN_API_KEY}"}
    deadline = time.monotonic() + RIG_NONHUMAN_TIMEOUT_S
    try:
        async with httpx.AsyncClient(timeout=60, follow_redirects=False) as client:
            resp = await client.post(
                f"{RIG_NONHUMAN_URL}/rig", json={"glb_url": glb_url}, headers=headers)
            resp.raise_for_status()
            task_url = f"{RIG_NONHUMAN_URL}/tasks/{resp.json()['task_id']}"
            while time.monotonic() < deadline:
                await asyncio.sleep(NONHUMAN_POLL_INTERVAL_S)
                poll = await client.get(task_url, headers=headers)
                poll.raise_for_status()
                state = poll.json()
                if state["status"] == "done":
                    return state["result_url"]
                if state["status"] in ("failed", "error"):
                    raise JobError(str(state.get("error") or "non-humanoid rigging failed")[:500])
    except httpx.HTTPError as exc:
        why = f"HTTP {exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError) else type(exc).__name__
        raise JobError(f"the non-humanoid rigging service failed: {why}") from None
    raise JobError(f"non-humanoid rigging timed out after {RIG_NONHUMAN_TIMEOUT_S:.0f}s")


async def _rig(task: dict, body: RigRequest, folder: str) -> str:
    async with _preparing:
        task["status"] = "running"
        silhouette = await children.prepare(body.glb_url, folder, ALLOW_LOCAL_URLS)
    engine = choose_engine(silhouette, normalize_subject(body.subject), bool(RIG_NONHUMAN_URL))
    log.info("[%s] silhouette=%s subject=%s -> %s rigger",
             task["task_id"], silhouette, normalize_subject(body.subject), engine)
    if engine == NONHUMAN_ENGINE:
        # Without the GPU lock: this only waits for another machine.
        return await _forward_to_nonhuman(body.glb_url)
    async with _gpu:
        await _engine.run(folder, body.blendshapes, TASK_TIMEOUT_S)
    return await asyncio.to_thread(_store, task["task_id"], Path(folder, "output.glb"))


async def _run_task(task: dict, body: RigRequest) -> None:
    t0 = time.monotonic()
    folder = tempfile.mkdtemp(prefix="rig-")
    try:
        outcome = {"status": "done", "result_url": await _rig(task, body, folder)}
    except JobError as exc:
        log.warning("[%s] failed: %s", task["task_id"], exc)
        outcome = {"status": "failed", "error": str(exc)}
    except Exception as exc:
        outcome = {"status": "failed", "error": safe_error(exc, context=f"[{task['task_id']}] rigging")}
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    task.update(outcome, elapsed_ms=int((time.monotonic() - t0) * 1000), finished_at=time.time())


class RigRequest(BaseModel):
    glb_url: str = Field(max_length=2048)
    blendshapes: bool = True
    # What the model is, when the caller knows. Outranks the shape test;
    # anything but "humanoid" and "creature" is ignored.
    subject: Optional[str] = Field(None, max_length=64)

    @field_validator("glb_url")
    @classmethod
    def _https(cls, value: str) -> str:
        value = value.strip()
        if not value.startswith(("https://", "http://") if ALLOW_LOCAL_URLS else "https://"):
            raise ValueError("glb_url must be an https URL")
        return value


async def _read_request(request: Request) -> RigRequest:
    raw = bytearray()
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > MAX_REQUEST_BYTES:
            raise HTTPException(status_code=413, detail=f"the request is larger than {MAX_REQUEST_BYTES} bytes")
    try:
        return RigRequest.model_validate_json(bytes(raw))
    except ValidationError as exc:
        # Without the input: glb_url may be signed.
        detail = exc.errors(include_url=False, include_context=False, include_input=False)
        raise HTTPException(status_code=422, detail=detail) from None


# The body is not a parameter: FastAPI would read all of it, of any size,
# before the key is checked.
@app.post("/rig", status_code=202, openapi_extra={"requestBody": {
    "required": True, "content": {"application/json": {"schema": RigRequest.model_json_schema()}}}})
async def rig(
    request: Request,
    background_tasks: BackgroundTasks,
    authorization: Optional[str] = Header(default=None),
) -> dict:
    _require_api_key(authorization)
    body = await _read_request(request)
    _prune_tasks()
    if _unfinished() >= MAX_QUEUED:
        raise HTTPException(status_code=429, detail="too many unfinished tasks; try again later")
    task_id = str(uuid.uuid4())
    task = _tasks[task_id] = {"task_id": task_id, "status": "queued"}
    background_tasks.add_task(_run_task, task, body)
    return {"task_id": task_id, "status": "queued"}


@app.get("/tasks/{task_id}")
async def get_task(task_id: str, authorization: Optional[str] = Header(default=None)) -> dict:
    _require_api_key(authorization)
    task = _tasks.get(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="task not found")
    return {k: v for k, v in task.items() if k != "finished_at"}


@app.get("/health")
async def health() -> dict:
    return {
        "ok": True,
        "model": "make-it-animatable",
        "device": _engine.device,
        "model_loaded": _engine.ready,
        "queued": _unfinished(),
        "nonhuman_worker_configured": bool(RIG_NONHUMAN_URL),
    }
