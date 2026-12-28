"""The HTTP side of the TRELLIS lane on Modal.

Speaks the same contract as workers/model-trellis (POST /infer, GET /tasks/:id,
GET /results/:id.glb, GET /health), so api/_providers/gcp.js needs no change.
It runs on a small CPU container and never loads the model: each job is handed
to a GPU function call, which Modal keeps alive until the job returns. Running
the original server as a web endpoint would not do that, because it answers 202
and carries on in the background, which Modal sees as an idle container.

Everything Modal-specific is behind `Backend`, so this file is tested without a
Modal account (see test_front.py).
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import time
import uuid
from datetime import datetime, timezone
from typing import AsyncIterator, Callable, Optional, Protocol

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

import settings
from worker_security import require_api_key

log = logging.getLogger("modal-trellis.front")

TERMINAL = frozenset({"done", "failed"})
LOAD_FAILURE_KEY = "load_failure"


class Backend(Protocol):
    """What the front needs from Modal."""

    async def get(self, key: str) -> Optional[dict]: ...
    async def put(self, key: str, value: dict) -> None: ...
    async def put_new(self, key: str, value: dict) -> bool: ...
    async def spawn(self, task_id: str, job: dict) -> str: ...
    async def call_state(self, call_id: str) -> str: ...  # running | finished | lost | unknown
    async def load(self) -> tuple[int, int]: ...  # (jobs waiting, GPU containers up)
    async def open_result(self, task_id: str) -> Optional[AsyncIterator[bytes]]: ...


class InferRequest(BaseModel):
    """Same fields as model-trellis InferRequest."""

    images: list[str] = Field(..., min_length=1, max_length=6)
    body_type: str = "neutral"
    job_id: str | None = None
    quality: dict | None = None
    tier: str | None = None
    matte: bool | None = None
    rembg_model: str | None = None
    seed: int | None = None


def task_key(task_id: str) -> str:
    return f"task:{task_id}"


def call_key(task_id: str) -> str:
    return f"call:{task_id}"


def canonical_id(task_id: str) -> str:
    try:
        parsed = str(uuid.UUID(task_id))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="task not found") from exc
    if parsed != task_id:
        raise HTTPException(status_code=404, detail="task not found")
    return parsed


def sign_result(api_key: str, task_id: str, expires: int) -> str:
    message = f"result:{task_id}:{expires}".encode()
    return hmac.new(api_key.encode(), message, hashlib.sha256).hexdigest()


async def claim_daily_slot(backend: Backend, now: float, limit: int) -> Optional[str]:
    """Take one of today's job slots, or None when they are all gone.

    Each slot is its own key written with "only if absent", so two requests can
    never take the same one, even from two containers during a redeploy. Slots
    are taken in order and never given back, so everything below the saved count
    is gone; a stale count only costs a few extra tries.
    """
    day = datetime.fromtimestamp(now, timezone.utc).strftime("%Y-%m-%d")
    hint = await backend.get(f"used:{day}")
    start = min(int((hint or {}).get("count", 0)), limit)
    for number in range(start, limit):
        slot = f"slot:{day}:{number}"
        if await backend.put_new(slot, {"at": now}):
            await backend.put(f"used:{day}", {"count": number + 1})
            return slot
    return None


async def recent_load_failure(backend: Backend, now: float) -> Optional[str]:
    failure = await backend.get(LOAD_FAILURE_KEY)
    if failure and now - float(failure.get("at", 0)) < settings.LOAD_FAILURE_PAUSE_S:
        return str(failure.get("error") or "model load failed")
    return None


async def day_is_full(backend: Backend, now: float, limit: int) -> bool:
    day = datetime.fromtimestamp(now, timezone.utc).strftime("%Y-%m-%d")
    return int((await backend.get(f"used:{day}") or {}).get("count", 0)) >= limit


def create_front(
    backend: Backend,
    api_key: str,
    clock: Callable[[], float] = time.time,
    max_jobs_per_day: int = settings.MAX_JOBS_PER_DAY,
    max_waiting: int = settings.MAX_WAITING_JOBS,
) -> FastAPI:
    if len(api_key) < 32:
        raise RuntimeError("API_KEY must be at least 32 characters")
    app = FastAPI(title="model-trellis (Modal)", docs_url=None, redoc_url=None, openapi_url=None)

    def authorize(authorization: Optional[str]) -> None:
        try:
            require_api_key(authorization, api_key)
        except PermissionError as exc:
            raise HTTPException(status_code=401, detail=str(exc)) from exc

    @app.middleware("http")
    async def limit_body(request: Request, call_next):
        length = request.headers.get("content-length", "")
        if request.method == "POST":
            if not length.isdigit():
                return JSONResponse({"detail": "content-length required"}, status_code=411)
            if int(length) > settings.MAX_REQUEST_BYTES:
                return JSONResponse({"detail": "request too large"}, status_code=413)
        return await call_next(request)

    def result_url(request: Request, task_id: str) -> str:
        expires = int(clock()) + settings.RESULT_LINK_TTL_S
        signature = sign_result(api_key, task_id, expires)
        host = request.url.netloc
        return f"https://{host}/results/{task_id}.glb?expires={expires}&sig={signature}"

    @app.post("/infer", status_code=202)
    async def infer(body: InferRequest, authorization: str | None = Header(None)) -> dict:
        authorize(authorization)
        now = clock()
        # Every refusal below is a 503: api/forge.js reads that as "use another
        # engine", so the person is moved on instead of being shown an error.
        try:
            failure = await recent_load_failure(backend, now)
        except Exception as exc:  # noqa: BLE001 - no state means no spend control
            log.error("state store unreachable: %s", exc)
            raise HTTPException(503, "state store unreachable") from exc
        if failure:
            raise HTTPException(503, f"pipeline unavailable: {failure}")
        try:
            waiting, _ = await backend.load()
        except Exception as exc:  # noqa: BLE001 - the daily limit still bounds spend
            log.warning("queue depth unavailable: %s", exc)
            waiting = 0
        if waiting >= max_waiting:
            raise HTTPException(503, "all GPUs are busy; retry shortly")

        task_id = str(uuid.uuid4())
        slot = None
        try:
            slot = await claim_daily_slot(backend, now, max_jobs_per_day)
            if slot is None:
                raise HTTPException(503, "daily job limit reached")
            await backend.put(
                task_key(task_id),
                {
                    "task_id": task_id,
                    "status": "queued",
                    "model": "trellis-large",
                    "updated_at": now,
                },
            )
            call_id = await backend.spawn(task_id, body.model_dump(exclude={"job_id"}))
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001 - hand the job to another engine
            log.error("[%s] could not start the job: %s", task_id, exc)
            # The slot is kept when the hand-off itself failed: the call may have
            # reached Modal before the error did, so it may still cost money.
            raise HTTPException(503, "could not start the job; retry shortly") from exc
        try:
            await backend.put(call_key(task_id), {"call_id": call_id})
        except Exception as exc:  # noqa: BLE001 - the job runs and records itself
            log.warning("[%s] call id not saved: %s", task_id, exc)
        return {"task_id": task_id, "status": "queued"}

    async def current_task(task_id: str) -> dict:
        record = await backend.get(task_key(task_id))
        if record is None:
            raise HTTPException(status_code=404, detail="task not found")
        if record.get("status") in TERMINAL:
            return record
        call = await backend.get(call_key(task_id))
        if not call:
            return record
        state = await backend.call_state(call["call_id"])
        if state in ("running", "unknown"):
            return record
        # The call is over. The runner writes its record before returning, so
        # read once more; if it is still unfinished, the container died.
        record = await backend.get(task_key(task_id)) or record
        if record.get("status") in TERMINAL:
            return record
        record = {
            **record,
            "status": "failed",
            "error": "the GPU job stopped before it finished; retry the request",
            "updated_at": clock(),
        }
        await backend.put(task_key(task_id), record)
        return record

    @app.get("/tasks/{task_id}")
    async def get_task(
        task_id: str, request: Request, authorization: str | None = Header(None)
    ) -> dict:
        authorize(authorization)
        task_id = canonical_id(task_id)
        try:
            record = await current_task(task_id)
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001 - the caller treats 502 as "still running"
            log.warning("[%s] task lookup failed: %s", task_id, exc)
            raise HTTPException(502, "task lookup failed; poll again") from exc
        if record.get("status") == "done":
            return {**record, "result_url": result_url(request, task_id)}
        return record

    @app.get("/results/{task_id}.glb")
    async def get_result(task_id: str, expires: int = 0, sig: str = ""):
        task_id = canonical_id(task_id)
        expected = sign_result(api_key, task_id, expires)
        if expires < clock() or not hmac.compare_digest(sig.encode(), expected.encode()):
            raise HTTPException(status_code=403, detail="link expired or invalid")
        stream = await backend.open_result(task_id)
        if stream is None:
            raise HTTPException(status_code=404, detail="result not found")
        return StreamingResponse(
            stream,
            media_type="model/gltf-binary",
            headers={
                "content-disposition": f'attachment; filename="{task_id}.glb"',
                "cache-control": "private, max-age=3600",
                "access-control-allow-origin": "*",
            },
        )

    @app.get("/health")
    async def health() -> JSONResponse:
        """Answer without waking a GPU. A 503 takes the lane out of routing."""
        now = clock()
        body: dict = {"model": "trellis-image-large", "host": "modal"}
        try:
            failure = await recent_load_failure(backend, now)
            full = await day_is_full(backend, now, max_jobs_per_day)
        except Exception as exc:  # noqa: BLE001
            log.error("health: state store unreachable: %s", exc)
            return JSONResponse({**body, "ok": False, "reason": "state store unreachable"}, 503)
        if failure or full:
            reason = "daily job limit reached" if full else "model load failed recently"
            return JSONResponse(
                {**body, "ok": False, "load_error": failure, "reason": reason}, 503
            )
        try:
            waiting, containers = await backend.load()
        except Exception as exc:  # noqa: BLE001
            log.warning("health: queue depth unavailable: %s", exc)
            return JSONResponse({**body, "ok": True, "load_error": None})
        # `idle` rather than `ready: false`: the site reads the latter as a model
        # still loading, and an idle lane is healthy, only slower to start.
        return JSONResponse(
            {
                **body,
                "ok": True,
                "load_error": None,
                "idle": containers == 0,
                "gpu_containers": containers,
                "waiting": waiting,
            }
        )

    @app.get("/")
    async def root() -> dict:
        return {
            "service": "model-trellis",
            "model": "trellis-image-large",
            "host": "modal",
            "endpoints": ["POST /infer", "GET /tasks/{task_id}", "GET /health"],
        }

    return app
