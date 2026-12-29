"""360 degree footage to a Gaussian splat scene.

A small job server around three command line stages (pano_stitch, pano_sfm,
splat_train) that run as subprocesses.

API (every route except /health needs Authorization: Bearer <API_KEY>):
  POST   /infer          { task, source_kind, source_url | source_urls, quality?, trim?, job_id? }
                         -> 202 { task_id }
  GET    /tasks/{id}     -> { status, stage, progress, queue_position?, result?, error? }
  DELETE /tasks/{id}     -> { status }   stops the stage and everything it started
  GET    /files/{path}   -> a result file, with Range support (local storage only)
  GET    /health         -> what this machine can run

One task runs at a time, because one GPU is the limit. The rest wait in a queue.

Environment variables:
  API_KEY             bearer secret (required)
  FILES_DIR           folder for results (set to /data in the image), or
  GCS_BUCKET          Google Cloud Storage bucket. Wins when both are set, and
                      needs requirements-gcs.txt.
  PUBLIC_FILES_BASE   URL of GET /files as callers see it, used in result links
                      (default http://localhost:8080/files)
  PUBLIC_RESULTS      1 lets anyone who has a result link open it without the key
  SIGNING_SA          service account that signs bucket links, when it is not the
                      one the service runs as
  WORK_DIR            scratch space for downloads and stage outputs (default: the temp folder)
  MAX_QUEUE           tasks that may wait (default 8)
  MAX_SOURCE_BYTES    download limit per task (default 8 GiB)
  DOWNLOAD_TIMEOUT_S  time allowed for the downloads of one task (default 3600)
  STAGE_TIMEOUT_PANO_STITCH_S, STAGE_TIMEOUT_PANO_SFM_S, STAGE_TIMEOUT_SPLAT_TRAIN_S
                      time allowed for each stage (default 10800, 10800, 14400)
"""

from __future__ import annotations

import asyncio
import collections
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
from typing import Annotated, Literal, Optional
from urllib.parse import urlsplit

from fastapi import FastAPI, Header, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field, ValidationError, model_validator
from starlette.concurrency import run_in_threadpool

import health as health_mod
from pipeline import STITCHED_KINDS, PipelineError, PipelineRequest, run_pipeline
from results import LocalStore, make_store
from source_fetch import DOWNLOAD_TIMEOUT_S, MAX_SOURCE_BYTES, ByteBudget
from stages import Cancelled, StageRunner
from worker_security import UnsafeUrlError, assert_safe_url, require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # its INFO lines hold full URLs, which may be signed
log = logging.getLogger("pano2splat")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
PUBLIC_RESULTS = os.environ.get("PUBLIC_RESULTS") == "1"
MAX_QUEUE = int(os.environ.get("MAX_QUEUE", "8"))
TASK_HISTORY = 256
HEARTBEAT_S = 30.0
# A record that says "running" but has not been touched for this long belongs to
# a service that is gone.
STALE_AFTER_S = 3 * HEARTBEAT_S
# Several copies of the service can share one store. A copy that gets a DELETE for
# a task it does not hold writes <task_id>/cancel.json; the owner looks for it this often.
CANCEL_POLL_S = 5.0
TERMINAL = ("succeeded", "failed", "cancelled")
WORKER_LOST = {
    "code": "worker_lost",
    "message": "The worker running this task stopped before it finished. Submit it again.",
}

TASK_ID_RE = re.compile(r"[0-9a-f]{32}")
MAX_INSV_SOURCES = 2  # a recording is one file, or one file per lens
MAX_IMAGE_SOURCES = 1000
MAX_URL_CHARS = 4096
LOOKUP_BUDGET_S = 20.0  # for all host names of one request
MAX_BODY_BYTES = 8 * 1024 * 1024  # room for MAX_IMAGE_SOURCES addresses of MAX_URL_CHARS

RESULT_FIELDS = {
    "ply": ("ply_url", "scene.ply"),
    "spz": ("spz_url", "scene.spz"),
    "preview": ("preview_url", "preview.mp4"),
    "poster": ("poster_url", "poster.jpg"),
}
# The only stored paths a caller can open. Task records stay private.
FILE_RE = re.compile(r"[0-9a-f]{32}/(scene\.ply|scene\.spz|preview\.mp4|poster\.jpg|equirect\.mp4|equirect\.jpg)")


class Trim(BaseModel):
    start_s: float = Field(0, ge=0, allow_inf_nan=False)
    end_s: Optional[float] = Field(None, gt=0, allow_inf_nan=False)

    @model_validator(mode="after")
    def _ordered(self):
        if self.end_s is not None and self.end_s <= self.start_s:
            raise ValueError("trim.end_s must be greater than trim.start_s")
        return self


Url = Annotated[str, Field(max_length=MAX_URL_CHARS)]


class InferRequest(BaseModel):
    task: Literal["splat", "stitch"]
    source_url: Optional[Url] = None
    source_urls: Optional[list[Url]] = Field(None, max_length=MAX_IMAGE_SOURCES)
    source_kind: Literal["equirect_video", "equirect_images", "insv", "insp"]
    trim: Optional[Trim] = None
    quality: Literal["preview", "standard", "high"] = "standard"
    job_id: Optional[str] = Field(None, max_length=128)

    def urls(self) -> list[str]:
        urls = ([self.source_url] if self.source_url else []) + list(self.source_urls or [])
        return list(dict.fromkeys(urls))


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status, self.code, self.message = status, code, message


def validate_request(req: InferRequest) -> list[str]:
    """Checks the schema cannot express. Returns the addresses without duplicates."""
    urls = req.urls()
    if not urls:
        raise ApiError(400, "invalid_request", "Provide source_url or source_urls.")
    if req.task == "stitch" and req.source_kind not in STITCHED_KINDS:
        raise ApiError(400, "unsupported_input", "Stitching applies to Insta360 .insv and .insp files only.")
    if req.task == "splat" and req.source_kind == "insp":
        raise ApiError(400, "unsupported_input", "A single 360 photo cannot be reconstructed into a splat. Send a video or several photos.")
    if req.source_kind == "equirect_video" and len(urls) != 1:
        raise ApiError(400, "invalid_request", "equirect_video takes exactly one source file.")
    if req.source_kind == "insp" and len(urls) != 1:
        raise ApiError(400, "invalid_request", "insp takes exactly one source file.")
    if req.source_kind == "insv" and len(urls) > MAX_INSV_SOURCES:
        raise ApiError(400, "invalid_request", f"insv takes at most {MAX_INSV_SOURCES} source files.")
    checked = set()
    deadline = time.monotonic() + LOOKUP_BUDGET_S
    for url in urls:
        try:
            parts = urlsplit(url)
            site = (parts.scheme, parts.hostname)
            if site in checked:
                continue
            if time.monotonic() > deadline:
                raise ApiError(400, "source_unreachable", "Looking up the hosts of the sources took too long. Try again, or use fewer hosts.")
            assert_safe_url(url)
            checked.add(site)
        except UnsafeUrlError as exc:
            raise ApiError(400, "unsafe_source_url", f"That source address is not allowed: {exc}.") from exc
        except ValueError as exc:  # urlsplit and the resolver reject malformed addresses with it
            raise ApiError(400, "unsafe_source_url", "That source address is not a valid URL.") from exc
    return urls


class TaskManager:
    """Queue, single worker thread, task state and the stored task records."""

    def __init__(self, store, work_dir: Optional[str] = None, max_queue: int = MAX_QUEUE):
        self.store = store
        self.work_dir = work_dir
        self.max_queue = max_queue
        self.lock = threading.Lock()
        self.wake = threading.Condition(self.lock)
        self.tasks: dict[str, dict] = {}
        self.order: collections.deque[str] = collections.deque()
        self.queue: collections.deque[str] = collections.deque()
        self.runners: dict[str, StageRunner] = {}
        # Serialises record writes, so a heartbeat snapshot taken before a final
        # state can never land after it and roll the record back.
        self.persist_lock = threading.Lock()
        self._stop = False
        self._stop_evt = threading.Event()
        self._worker: Optional[threading.Thread] = None

    # lifecycle
    def start(self) -> None:
        for target in (self._heartbeat_loop, self._cancel_watch_loop):
            threading.Thread(target=target, daemon=True).start()
        self._worker = threading.Thread(target=self._worker_loop, daemon=True)
        self._worker.start()

    def stop(self) -> None:
        """Stop accepting work and end the running stage, which would otherwise outlive the service."""
        self._stop_evt.set()
        with self.lock:
            self._stop = True
            self.wake.notify_all()
            runners = list(self.runners.values())
        for runner in runners:
            runner.cancel()
        if self._worker is not None:
            self._worker.join(timeout=15)

    # submission
    def submit(self, req: InferRequest, urls: list[str]) -> str:
        with self.lock:
            if len(self.queue) >= self.max_queue:
                raise ApiError(429, "busy", "This worker is at capacity. Try again in a few minutes.")
            task_id = uuid.uuid4().hex
            now = time.time()
            task = {
                "task_id": task_id,
                "task": req.task,
                "job_id": req.job_id,
                "source_kind": req.source_kind,
                "quality": req.quality,
                "urls": urls,
                "trim": req.trim.model_dump() if req.trim else None,
                "status": "queued",
                "stage": None,
                "progress": 0.0,
                "created_at": now,
                "updated_at": now,
                "result_keys": None,
                "stats": None,
                "timings_s": None,
                "error": None,
            }
            self.tasks[task_id] = task
            self.order.append(task_id)
            self.queue.append(task_id)
            while len(self.order) > TASK_HISTORY:
                old = self.order.popleft()
                if self.tasks.get(old, {}).get("status") in TERMINAL:
                    self.tasks.pop(old, None)
                else:
                    self.order.append(old)
                    break
            self.wake.notify_all()
        self._persist(task_id)
        return task_id

    # reads
    def get(self, task_id: str) -> Optional[dict]:
        with self.lock:
            task = self.tasks.get(task_id)
            snap = dict(task) if task is not None else None
            if snap is not None and task_id in self.queue:
                snap["queue_position"] = self.queue.index(task_id) + 1
        if snap is None:
            snap = self._read_remote(task_id)
        return None if snap is None else self._public(snap)

    def _read_remote(self, task_id: str) -> Optional[dict]:
        """The record another copy of the service (or an earlier run of this one) wrote."""
        stored = self.store.read_json(f"{task_id}/task.json")
        if stored is None:
            return None
        if stored["status"] in ("queued", "running"):
            if time.time() - stored.get("updated_at", 0) > STALE_AFTER_S:
                stored["status"] = "failed"
                stored["error"] = WORKER_LOST
            elif self.store.read_json(f"{task_id}/cancel.json") is not None:
                stored["status"] = "cancelled"
        return stored

    def _public(self, t: dict) -> dict:
        body: dict = {
            "task_id": t["task_id"],
            "task": t["task"],
            "job_id": t.get("job_id"),
            "status": t["status"],
            "stage": t.get("stage"),
            "progress": t.get("progress", 0.0),
        }
        if t.get("queue_position") is not None:
            body["queue_position"] = t["queue_position"]
        if t["status"] == "succeeded":
            result: dict = {}
            keys = t.get("result_keys") or {}
            for name, (field, _fname) in RESULT_FIELDS.items():
                if name in keys:
                    result[field] = self.store.url(keys[name])
            if "equirect" in keys:
                result["equirect_url"] = self.store.url(keys["equirect"])
            result["stats"] = t.get("stats") or {}
            result["timings_s"] = t.get("timings_s") or {}
            body["result"] = result
        if t.get("error"):
            body["error"] = t["error"]
        return body

    # cancel
    def cancel(self, task_id: str) -> Optional[dict]:
        runner = None
        dequeued = False
        with self.lock:
            task = self.tasks.get(task_id)
            if task is not None and task["status"] == "queued":
                # A second DELETE can arrive while the first is still being recorded.
                if task_id not in self.queue:
                    return {"status": "cancelled"}
                self.queue.remove(task_id)
                dequeued = True
            elif task is not None and task["status"] == "running":
                runner = self.runners.get(task_id)
            elif task is not None:
                return {"status": task["status"]}
        if task is None:
            return self._cancel_remote(task_id)
        if dequeued:
            self._finish(task_id, task, {"status": "cancelled"})
            return {"status": "cancelled"}
        if runner is not None:
            runner.cancel()
            deadline = time.time() + 30
            while time.time() < deadline:
                with self.lock:
                    if task["status"] != "running":
                        break
                time.sleep(0.05)
        with self.lock:
            return {"status": task["status"] if task["status"] != "running" else "cancelled"}

    def _cancel_remote(self, task_id: str) -> Optional[dict]:
        """Cancel a task this copy does not hold: leave a marker its owner acts on."""
        stored = self._read_remote(task_id)
        if stored is None:
            return None
        if stored["status"] in ("queued", "running"):
            self.store.write_json(f"{task_id}/cancel.json", {"task_id": task_id, "requested_at": time.time()})
            return {"status": "cancelled"}
        return {"status": stored["status"]}

    def _active(self) -> list[str]:
        with self.lock:
            return [tid for tid, t in self.tasks.items() if t["status"] in ("queued", "running")]

    def _cancel_watch_loop(self) -> None:
        while not self._stop_evt.wait(CANCEL_POLL_S):
            for tid in self._active():
                try:
                    if self.store.read_json(f"{tid}/cancel.json") is not None:
                        log.info("task %s cancelled by another copy of the service", tid)
                        self.cancel(tid)
                except Exception:  # noqa: BLE001 - a failed check is retried on the next poll
                    log.exception("cancel marker check failed for %s", tid)

    # persistence
    def _persist(self, task_id: str) -> None:
        with self.persist_lock:
            with self.lock:
                task = self.tasks.get(task_id)
                if task is None:
                    return
                task["updated_at"] = time.time()
                snap = dict(task)
            self._write_record(task_id, snap)

    def _finish(self, task_id: str, task: dict, updates: dict) -> None:
        """Store a final state first, then show it.

        A caller who sees the final status here will then see it from any other
        copy of the service as well.
        """
        with self.persist_lock:
            with self.lock:
                snap = dict(task)
            snap.update(updates, updated_at=time.time())
            self._write_record(task_id, snap)
            with self.lock:
                task.update(updates, updated_at=snap["updated_at"])

    def _write_record(self, task_id: str, snap: dict) -> None:
        snap.pop("urls", None)  # addresses may carry signatures, and no reader needs them
        try:
            self.store.write_json(f"{task_id}/task.json", snap)
        except Exception:  # noqa: BLE001 - a failed write must never kill a running task
            log.exception("could not store the record of task %s", task_id)

    def _heartbeat_loop(self) -> None:
        while not self._stop_evt.wait(HEARTBEAT_S):
            for tid in self._active():
                self._persist(tid)

    # execution
    def _worker_loop(self) -> None:
        while True:
            with self.lock:
                while not self.queue and not self._stop:
                    self.wake.wait()
                if self._stop:
                    return
                task_id = self.queue.popleft()
                task = self.tasks[task_id]
                task["status"] = "running"
                task["stage"] = "download"
                runner = StageRunner()
                self.runners[task_id] = runner
            self._persist(task_id)
            try:
                self._execute(task_id, task, runner)
            finally:
                with self.lock:
                    self.runners.pop(task_id, None)

    def _execute(self, task_id: str, task: dict, runner: StageRunner) -> None:
        last_persist = [0.0]

        def report(stage: str, progress: float) -> None:
            with self.lock:
                task["stage"] = stage
                task["progress"] = progress
            if time.time() - last_persist[0] > 5:
                last_persist[0] = time.time()
                self._persist(task_id)

        trim = task.get("trim") or {}
        req = PipelineRequest(
            task=task["task"],
            source_kind=task["source_kind"],
            urls=task["urls"],
            quality=task["quality"],
            trim_start_s=trim.get("start_s"),
            trim_end_s=trim.get("end_s"),
        )
        work: Optional[Path] = None

        def stop_if_cancelled() -> None:
            # At shutdown an upload may still finish, so only a DELETE counts here.
            if runner.cancelled and not self._stop:
                raise Cancelled()

        try:
            # Inside the try: a full disk must fail this task, not end the only worker thread.
            work = Path(tempfile.mkdtemp(prefix=f"p2s-{task_id[:8]}-", dir=self.work_dir))
            budget = ByteBudget(MAX_SOURCE_BYTES, DOWNLOAD_TIMEOUT_S)
            out = run_pipeline(req, work, report, runner, budget)
            report("upload", 0.97)
            keys = {}
            for name, path in out.files.items():
                stop_if_cancelled()
                fname = path.name if name == "equirect" else RESULT_FIELDS[name][1]
                key = f"{task_id}/{fname}"
                self.store.upload_file(key, path)
                keys[name] = key
            stop_if_cancelled()
            self._finish(task_id, task, {
                "result_keys": keys,
                "stats": out.stats,
                "timings_s": out.timings_s,
                "status": "succeeded",
                "stage": "upload",
                "progress": 1.0,
            })
        except Cancelled:
            if self._stop:
                self._finish(task_id, task, {"status": "failed", "error": WORKER_LOST})
            else:
                self._finish(task_id, task, {"status": "cancelled"})
        except PipelineError as exc:
            log.warning("task %s failed: %s %s", task_id, exc.code, exc.message)
            self._finish(task_id, task, {"status": "failed", "error": {"code": exc.code, "message": exc.message}})
        except Exception as exc:  # noqa: BLE001 - boundary: report, never end the worker thread
            message = safe_error(exc, context=f"task {task_id}")
            self._finish(task_id, task, {"status": "failed", "error": {"code": "internal_error", "message": message}})
        finally:
            if work is not None:
                shutil.rmtree(work, ignore_errors=True)


manager: Optional[TaskManager] = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global manager
    manager = TaskManager(make_store(), work_dir=os.environ.get("WORK_DIR"))
    manager.start()
    log.info("ready, results go to %s", manager.store.describe())
    yield
    await run_in_threadpool(manager.stop)


app = FastAPI(title="model-pano2splat", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


@app.exception_handler(ApiError)
async def _api_error(_req: Request, exc: ApiError):
    return JSONResponse(status_code=exc.status, content={"error": exc.code, "message": exc.message})


def _auth(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise ApiError(401, "unauthorized", "Missing or invalid bearer token.") from exc


def _task_id(task_id: str) -> str:
    if not TASK_ID_RE.fullmatch(task_id):
        raise ApiError(404, "not_found", "No such task.")
    return task_id


@app.post("/infer", status_code=202)
async def infer(request: Request, authorization: Optional[str] = Header(None)):
    # The key is checked before the body is read, and the body has a limit.
    _auth(authorization)
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            raise ApiError(413, "request_too_large", "The request body is too large.")
    try:
        req = InferRequest.model_validate_json(bytes(body))
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(p) for p in first["loc"])
        raise ApiError(400, "invalid_request", f"{where}: {first['msg']}" if where else first["msg"]) from exc
    urls = await run_in_threadpool(validate_request, req)
    return {"task_id": await run_in_threadpool(manager.submit, req, urls)}


@app.get("/tasks/{task_id}")
def get_task(task_id: str, authorization: Optional[str] = Header(None)):
    _auth(authorization)
    body = manager.get(_task_id(task_id))
    if body is None:
        raise ApiError(404, "not_found", "No such task.")
    return body


@app.delete("/tasks/{task_id}")
def delete_task(task_id: str, authorization: Optional[str] = Header(None)):
    _auth(authorization)
    res = manager.cancel(_task_id(task_id))
    if res is None:
        raise ApiError(404, "not_found", "No such task.")
    return res


@app.get("/files/{key:path}")
def get_file(key: str, authorization: Optional[str] = Header(None)):
    if not PUBLIC_RESULTS:
        _auth(authorization)
    path = None
    if isinstance(manager.store, LocalStore) and FILE_RE.fullmatch(key):
        path = manager.store.root / key
    if path is None or not path.is_file():
        raise ApiError(404, "not_found", "There is no such file.")
    return FileResponse(path, media_type=manager.store.content_type(key), headers={
        "access-control-allow-origin": "*",  # a splat viewer usually runs on another origin
        "cache-control": "private",
        "x-content-type-options": "nosniff",
    })


# The check takes a while and needs no key. Callers wait here, where they hold no thread,
# so a crowd of them cannot keep the other routes from answering.
_health_lock = asyncio.Lock()


@app.get("/health")
async def health():
    async with _health_lock:
        return await run_in_threadpool(health_mod.report, MAX_SOURCE_BYTES)
