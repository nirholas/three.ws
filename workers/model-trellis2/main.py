"""
Image to 3D service: takes one picture and returns a textured GLB, made with
Microsoft TRELLIS.2 on an NVIDIA GPU.

API contract:
  POST /infer   { images: [data-uri|https-url, ...], resolution?: 512|1024|1536,
                  tier?: draft|standard|high|max, seed?, texture_size?,
                  decimation_target?, sampler? }
             ->  202 { task_id, status: "queued" }
       TRELLIS.2 works from ONE picture. When several are sent, the first is used.

  GET  /tasks/:id        -> { task_id, status: queued|running|done|failed,
                              result_url?, resolution?, resolution_served?, error? }

  GET  /results/:id.glb  -> the model (local storage only)

  GET  /health           -> { ok, ready, resolutions, load_error, ... }, and 503
                            once the model has failed to load or the GPU has
                            stopped working. Needs no key.

Environment variables: see README.md.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import logging
import os
import signal
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from typing import Optional

import httpx
import numpy as np
from fastapi import FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import FileResponse
from PIL import Image, ImageOps
from pydantic import BaseModel, Field, ValidationError

import engine
from instance_health import (
    HEARTBEAT_SECS,
    MemorySample,
    read_memory,
    should_recycle,
    task_is_orphaned,
)
from request_policy import (
    DEFAULT_RESOLUTION,
    RESOLUTIONS,
    SAMPLER_DEFAULTS,
    bake_params,
    clamp_to_ceiling,
    resolve_resolution,
    sampler_params,
    served_ceiling,
    step_down,
)
from storage_backend import GcsStorage, LocalStorage, TaskNotFound, open_storage
from worker_security import (
    UnsafeUrlError,
    UnsupportedImageError,
    fetch_remote_bytes_async,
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
log = logging.getLogger("trellis2")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
GCS_BUCKET = os.environ.get("GCS_BUCKET", "").strip()
OUTPUT_DIR = os.environ.get("OUTPUT_DIR") or "output"
WEIGHTS_DIR = os.environ.get("WEIGHTS_DIR") or "weights"
MAX_RESOLUTION = int(os.environ.get("MAX_RESOLUTION") or max(RESOLUTIONS))
MAX_QUEUED = int(os.environ.get("MAX_QUEUED") or "8")
# For the whole download, retries included.
IMAGE_FETCH_TIMEOUT_S = float(os.environ.get("IMAGE_FETCH_TIMEOUT_S") or "60")

MAX_IMAGE_BYTES = 16 * 1024 * 1024
MAX_REQUEST_BYTES = 24 * 1024 * 1024  # one such image as base64, and some room
# Pillow refuses to decode above twice this many pixels.
Image.MAX_IMAGE_PIXELS = 32_000_000
# Finished tasks kept in memory. Older ones are read back from storage.
MAX_CACHED_TASKS = 1000
TERMINAL = frozenset({"done", "failed"})
FINAL_WRITE_RETRY_S = (0.5, 1.5)
# In an error message, so that a caller's URL is not repeated in full.
MAX_REASON_CHARS = 200

# Downloads have their own threads. Looking up a host name can block one for
# longer than IMAGE_FETCH_TIMEOUT_S, and storage and the GPU job must not wait.
_downloads = ThreadPoolExecutor(max_workers=4, thread_name_prefix="download")

_storage: LocalStorage | GcsStorage | None = None
_gpu: Optional[asyncio.Lock] = None  # one job at a time, see engine.py
_load_finished: Optional[asyncio.Event] = None  # set when loading ends, well or not
_ready = False
_load_error: Optional[str] = None
_memory_baseline: Optional[MemorySample] = None
_tasks: dict[str, dict] = {}
_task_locks: dict[str, asyncio.Lock] = {}
_live_tasks: set[str] = set()  # accepted here and not finished
_background: set[asyncio.Task] = set()  # asyncio keeps only weak references
_draining = False
_restart_signalled = False


def _spawn(coroutine) -> None:
    task = asyncio.create_task(coroutine)
    _background.add(task)
    task.add_done_callback(_background.discard)


async def _load_model() -> None:
    global _ready, _load_error, _memory_baseline
    try:
        await asyncio.to_thread(engine.load, WEIGHTS_DIR)
        _memory_baseline = read_memory()
        _ready = True
        log.info("model ready")
        ceiling = _resolution_ceiling()
        if ceiling and ceiling < MAX_RESOLUTION:
            log.warning("this host has too little memory for larger sizes: serving at most %d",
                        clamp_to_ceiling(max(RESOLUTIONS), ceiling))
    except engine.LoadError as exc:
        _load_error = str(exc)
        log.error("the model could not be loaded: %s", exc)
    except Exception as exc:
        _load_error = safe_error(exc, context="model load")
    finally:
        # Also on failure, so that waiting jobs fail now and not at a timeout.
        _load_finished.set()


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _storage, _gpu, _load_finished
    _storage = open_storage(GCS_BUCKET, OUTPUT_DIR)
    _gpu = asyncio.Lock()
    _load_finished = asyncio.Event()
    # In the background: the port opens only after this function yields, and
    # loading takes minutes. Jobs that arrive early wait for it.
    _spawn(_load_model())
    yield


app = FastAPI(title="model-trellis2", lifespan=lifespan)


def _require_api_key(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


# ── the caller's picture ──────────────────────────────────────────────────────


class ImageSourceError(ValueError):
    """The caller's image cannot be used. The message is safe to return."""


async def _refuse_compressed(response: httpx.Response) -> None:
    """httpx unpacks a reply before its size can be checked, and a few kilobytes
    can unpack to gigabytes. Pictures are compressed already."""
    encoding = response.headers.get("content-encoding", "").strip().lower()
    if response.is_success and encoding not in ("", "identity"):
        raise ValueError("the reply is compressed (Content-Encoding)")


async def _fetch(url: str) -> bytes:
    async with httpx.AsyncClient(
        follow_redirects=False,
        timeout=min(30.0, IMAGE_FETCH_TIMEOUT_S),
        headers={"Accept-Encoding": "identity"},
        event_hooks={"response": [_refuse_compressed]},  # runs before the body is read
    ) as client:
        return await asyncio.wait_for(
            fetch_remote_bytes_async(client, url, max_bytes=MAX_IMAGE_BYTES),
            IMAGE_FETCH_TIMEOUT_S,
        )


def _read_image_bytes(src: str) -> bytes:
    if src.startswith("data:image"):
        payload = "".join(src.partition(",")[2].split())
        try:
            raw = base64.b64decode(payload, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ImageSourceError("the data URI payload is not valid base64") from exc
        if len(raw) > MAX_IMAGE_BYTES:
            raise ImageSourceError(f"the image is larger than {MAX_IMAGE_BYTES} bytes")
        return raw
    if not src.startswith("https://"):
        raise ImageSourceError("the image must be an https:// URL or a data:image/... URI")
    try:
        # Its own event loop, because looking up the host name blocks. The time
        # limit cannot stop that lookup, but it does stop a server that is slow
        # on purpose, which a blocking download would not.
        return asyncio.run(_fetch(src))
    except asyncio.TimeoutError as exc:
        raise ImageSourceError(f"the image took longer than {IMAGE_FETCH_TIMEOUT_S:g} s to download") from exc
    except UnsafeUrlError as exc:
        raise ImageSourceError(f"refused to fetch the image: {str(exc)[:MAX_REASON_CHARS]}") from exc
    except httpx.HTTPStatusError as exc:
        raise ImageSourceError(f"the image URL returned HTTP {exc.response.status_code}") from exc
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        raise ImageSourceError(f"could not fetch the image URL: {type(exc).__name__}") from exc
    except ValueError as exc:
        # An oversized body, or a URL that cannot be parsed.
        raise ImageSourceError(f"could not fetch the image URL: {str(exc)[:MAX_REASON_CHARS]}") from exc


async def _get_image_bytes(src: str) -> bytes:
    pool = _downloads if src.startswith("https://") else None  # None: the shared one
    return await asyncio.get_running_loop().run_in_executor(pool, _read_image_bytes, src)


def _grey_16_to_8_bit(img: Image.Image) -> Image.Image:
    """Pillow's own conversion turns every value above 255 white. It also spoils
    the one grey value a PNG can mark as transparent, so both are done here."""
    wide = np.asarray(img)
    grey = Image.fromarray((wide >> 8).astype(np.uint8))
    clear = img.info.get("transparency")
    if isinstance(clear, int):
        grey.putalpha(Image.fromarray(np.where(wide == clear, 0, 255).astype(np.uint8)))
    return grey


def _decode_image(data: bytes) -> Image.Image:
    """RGBA, because TRELLIS.2 uses an alpha channel as the subject's outline and
    removes the background itself only when the picture is opaque."""
    try:
        img = open_caller_image(data)
    except UnsupportedImageError as exc:
        megapixels = 2 * Image.MAX_IMAGE_PIXELS // 1_000_000
        raise ImageSourceError(f"{exc} of at most {megapixels} megapixels") from exc
    try:
        img = ImageOps.exif_transpose(img)  # phones store portraits sideways
    except Exception as exc:  # noqa: BLE001 - damaged EXIF data is not worth a failure
        log.info("ignoring unreadable EXIF data: %s", type(exc).__name__)
    if img.mode.startswith("I"):
        img = _grey_16_to_8_bit(img)
    return img.convert("RGBA")


# ── task records ──────────────────────────────────────────────────────────────


async def _update_task(task_id: str, **fields) -> dict:
    """Merge `fields` into the task and store it, so that a poll can be answered
    after a restart or by another instance. Without fields it is a heartbeat."""
    async with _task_locks.setdefault(task_id, asyncio.Lock()):
        task = _tasks.setdefault(task_id, {"task_id": task_id})
        task.update(fields, updated_at=time.time())
        await asyncio.to_thread(_storage.write_task, dict(task))
    return task


async def _record(task_id: str, **fields) -> None:
    """_update_task for a running job. A storage error must not end the job: this
    instance answers from memory, and the next write tries again. No write follows
    a final status, so that one is retried here."""
    waits = FINAL_WRITE_RETRY_S if fields.get("status") in TERMINAL else ()
    for wait in (*waits, None):
        try:
            await _update_task(task_id, **fields)
            return
        except Exception as exc:  # noqa: BLE001
            log.warning("[%s] could not store the task record: %s", task_id, exc)
        if wait is not None:
            await asyncio.sleep(wait)


async def _heartbeat(task_id: str) -> None:
    while True:
        await asyncio.sleep(HEARTBEAT_SECS)
        await _record(task_id)


async def _read_task(task_id: str) -> dict:
    task = _tasks.get(task_id)
    if task is not None and (task_id in _live_tasks or task.get("status") in TERMINAL):
        return task
    try:
        task = await asyncio.to_thread(_storage.read_task, task_id)
    except (TaskNotFound, ValueError):
        raise HTTPException(status_code=404, detail="task not found")
    except Exception as exc:
        raise HTTPException(status_code=503, detail=safe_error(exc, context="task lookup")) from exc
    if task_is_orphaned(task.get("status"), task.get("updated_at"), time.time()):
        task = {
            **task,
            "status": "failed",
            "error": "the instance running this task stopped (restart or out of memory); send it again",
        }
        try:
            await asyncio.to_thread(_storage.write_task, task)
        except Exception as exc:  # noqa: BLE001 - the next poll tries again
            log.warning("[%s] could not store the task record: %s", task_id, exc)
    return task


def _forget_old_tasks() -> None:
    finished = [t for t in _tasks if t not in _live_tasks]
    for task_id in finished[:-MAX_CACHED_TASKS]:
        del _tasks[task_id]


# ── jobs ──────────────────────────────────────────────────────────────────────


def _resolution_ceiling() -> Optional[int]:
    sample = read_memory()
    return served_ceiling(MAX_RESOLUTION, sample.limit_bytes if sample else None)


async def _run_task(task_id: str, body: "InferRequest") -> None:
    beat = asyncio.create_task(_heartbeat(task_id))
    try:
        await _run_job(task_id, body)
    finally:
        beat.cancel()
        _live_tasks.discard(task_id)
        _task_locks.pop(task_id, None)
        _forget_old_tasks()
        _recycle_if_bloated()


async def _run_job(task_id: str, body: "InferRequest") -> None:
    accepted_at = time.time()
    started_at = None
    try:
        await _load_finished.wait()
        if _load_error:
            await _record(task_id, status="failed", error=f"model unavailable: {_load_error}")
            return
        # Before waiting for the GPU, so a slow image host holds up no other job.
        data = await _get_image_bytes(body.images[0])
        async with _gpu:
            started_at = time.time()
            try:
                await _run_on_gpu(task_id, body, data, accepted_at, started_at)
            finally:
                await asyncio.to_thread(engine.release_memory)
    except (ImageSourceError, engine.NoSubjectError, engine.OutOfGpuMemory) as exc:
        log.warning("[%s] failed: %s", task_id, exc)
        await _record(task_id, status="failed", error=str(exc), **_elapsed(started_at))
    except Exception as exc:
        await _record(task_id, status="failed", error=safe_error(exc, context=f"[{task_id}]"),
                      **_elapsed(started_at))
        if started_at is not None:
            await _check_gpu()


async def _check_gpu() -> None:
    """Some CUDA errors break the GPU for the rest of the process. Say so in
    /health, and refuse jobs that can only fail."""
    global _ready, _load_error
    if not await asyncio.to_thread(engine.gpu_works):
        _ready = False
        _load_error = "the GPU stopped working; restart the service"
        log.error(_load_error)


def _elapsed(started_at: Optional[float]) -> dict:
    return {} if started_at is None else {"elapsed_ms": int((time.time() - started_at) * 1000)}


async def _run_on_gpu(
    task_id: str, body: "InferRequest", data: bytes, accepted_at: float, started_at: float
) -> None:
    requested = clamp_to_ceiling(resolve_resolution(body.resolution, body.tier), _resolution_ceiling())
    sampler = sampler_params(body.sampler)
    queue_ms = int((started_at - accepted_at) * 1000)
    await _record(task_id, status="running", resolution=requested, queue_ms=queue_ms)

    image = await asyncio.to_thread(_decode_image, data)
    preset = requested
    while True:
        gpu_started = time.time()
        try:
            result = await asyncio.to_thread(
                engine.generate, image, preset, body.seed,
                body.texture_size, body.decimation_target, sampler,
            )
            break
        except engine.OutOfGpuMemory:
            smaller = step_down(preset)
            if smaller is None:
                raise
            log.warning("[%s] out of GPU memory at %d; trying %d", task_id, preset, smaller)
            preset = smaller
    gpu_ms = int((time.time() - gpu_started) * 1000)

    result_url = await asyncio.to_thread(_storage.write_result, task_id, result.glb)
    await _record(
        task_id,
        status="done",
        result_url=result_url,
        resolution_served=result.grid,
        alpha_mode=result.alpha_mode,
        packed=result.packed,
        bytes=len(result.glb),
        gpu_ms=gpu_ms,
        **_elapsed(started_at),
        # What ran, which can differ from what was asked for.
        params={
            "seed": body.seed,
            **bake_params(preset, body.texture_size, body.decimation_target),
            "sampler": {
                stage: {**defaults, **sampler.get(stage, {})}
                for stage, defaults in SAMPLER_DEFAULTS.items()
            },
        },
    )
    log.info("[%s] done: grid %d, %d bytes", task_id, result.grid, len(result.glb))


def _recycle_if_bloated() -> None:
    """Restart before the native mesh libraries, which keep some of the memory
    they allocate, use it all up. Off unless MEMORY_RECYCLE_FRACTION is set.

    New work is refused from the moment this decides, and the process stops once
    the accepted jobs are done.
    """
    global _draining, _restart_signalled
    if not _draining:
        sample = read_memory()
        if not should_recycle(sample, _memory_baseline):
            return
        _draining = True
        log.warning("memory is at %s: restarting after %d more job(s)",
                    sample.describe(), len(_live_tasks))
    if not _live_tasks and not _restart_signalled:
        _restart_signalled = True
        signal.raise_signal(signal.SIGTERM)


# ── routes ────────────────────────────────────────────────────────────────────


class InferRequest(BaseModel):
    images: list[str] = Field(..., min_length=1, max_length=6)
    resolution: Optional[int] = None
    tier: Optional[str] = None
    seed: int = Field(42, ge=0, lt=2**63)
    texture_size: Optional[int] = None
    decimation_target: Optional[int] = None
    sampler: Optional[dict] = None


async def _read_request(request: Request) -> InferRequest:
    """Read the body with a size limit. FastAPI would read all of it, before
    checking the key, and repeat the caller's image in its error messages."""
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_REQUEST_BYTES:
            raise HTTPException(status_code=413, detail=f"the request is larger than {MAX_REQUEST_BYTES} bytes")
    try:
        return InferRequest.model_validate_json(bytes(data))
    except ValidationError as exc:
        errors = exc.errors(include_url=False, include_context=False, include_input=False)
        raise HTTPException(status_code=422, detail=errors) from exc


@app.post("/infer", status_code=202)
async def infer(request: Request, authorization: Optional[str] = Header(default=None)) -> dict:
    _require_api_key(authorization)
    body = await _read_request(request)
    if _load_error:
        raise HTTPException(status_code=503, detail=f"model unavailable: {_load_error}")
    if _draining:
        raise HTTPException(status_code=503, detail="restarting to free memory; retry shortly")
    if len(_live_tasks) >= MAX_QUEUED:
        raise HTTPException(status_code=429, detail="the queue is full; retry later")
    del body.images[1:]
    task_id = str(uuid.uuid4())
    # Before the first await, so a restart cannot slip in between.
    _live_tasks.add(task_id)
    try:
        await _update_task(task_id, status="queued", created_at=time.time())
    except BaseException as exc:
        _live_tasks.discard(task_id)
        _tasks.pop(task_id, None)
        _task_locks.pop(task_id, None)
        if not isinstance(exc, Exception):
            raise
        raise HTTPException(status_code=503, detail=safe_error(exc, context="task store")) from exc
    _spawn(_run_task(task_id, body))
    return {"task_id": task_id, "status": "queued"}


@app.get("/tasks/{task_id}")
async def get_task(task_id: str, authorization: Optional[str] = Header(default=None)) -> dict:
    _require_api_key(authorization)
    return await _read_task(task_id)


@app.get("/results/{task_id}.glb")
async def get_result(task_id: str, authorization: Optional[str] = Header(default=None)):
    _require_api_key(authorization)
    try:
        path = _storage.result_path(task_id)
    except ValueError:
        path = None
    if path is None or not path.is_file():
        raise HTTPException(status_code=404, detail="result not found")
    return FileResponse(path, media_type="model/gltf-binary", filename=path.name)


@app.get("/health")
async def health(response: Response) -> dict:
    if _load_error:
        response.status_code = 503
    ceiling = _resolution_ceiling()
    return {
        "ok": _load_error is None,
        "model": "TRELLIS.2-4B",
        "ready": _ready,
        "gpu": engine.gpu_name,
        "load_error": _load_error,
        "draining": _draining,
        "jobs": len(_live_tasks),
        "resolutions": [r for r in RESOLUTIONS if clamp_to_ceiling(r, ceiling) == r],
        "default_resolution": clamp_to_ceiling(DEFAULT_RESOLUTION, ceiling),
        "sampler_defaults": SAMPLER_DEFAULTS,
        "storage": _storage.name if _storage else None,
    }
