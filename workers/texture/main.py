"""
Texture service: paints a GLB from a text prompt, repaints one region of its
texture, and makes seamless tiles.

API contract:
  POST /texture           { mesh, prompt, ... }                 the whole model
  POST /retexture_region  { mesh, mask_b64|mask, prompt?, ... } the white part of a mask
  POST /tile              { prompt, ... }                       a tile, no model needed
      -> 202 { task_id, status: "queued" }
  GET  /tasks/:id  -> { task_id, status: queued|running|done|failed, result_url?,
                        error?, error_kind?, elapsed_ms?, ... }
  GET  /files/...  -> a finished file (local storage only; no auth)
  GET  /health     -> { ok, backend, features, waiting }

BACKEND=gpu runs Stable Diffusion XL here and has all three. BACKEND=space sends
the repainting to a Hugging Face Space, needs no GPU, and has only the second.

Environment variables: see README.md.
"""

from __future__ import annotations

import asyncio
import logging
import os
import secrets
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from typing import Callable, Literal, Optional

from fastapi import FastAPI, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

import inpaint_space
import result_store
import tileable
from inputs import MAX_MODEL_BYTES, InputError, fetch, read_mask
from materials import MATERIALS, material
from region_edit import parse_hex_color, repaint_region
from task_store import TaskNotFound, load_task, persist_task, prune_tasks, public_view
from worker_security import require_api_key, safe_error

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
# httpx logs every URL it fetches, and a caller's URL may carry a signature.
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("texture")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
BACKEND = os.environ.get("BACKEND") or "gpu"
if BACKEND not in ("gpu", "space"):
    raise RuntimeError("BACKEND must be gpu or space")
GCS_BUCKET = os.environ.get("GCS_BUCKET", "")
result_store.require_storage_config()
MAX_CONCURRENT = int(os.environ.get("MAX_CONCURRENT") or "1")
MAX_WAITING = int(os.environ.get("MAX_WAITING") or "20")
JOB_TIMEOUT_S = float(os.environ.get("JOB_TIMEOUT_S") or "3600")
INPAINT_SPACE = os.environ.get("INPAINT_SPACE") or inpaint_space.DEFAULT_SPACE
INPAINT_STEPS = int(os.environ.get("INPAINT_STEPS") or "30")

FEATURES = ("texture", "retexture_region", "tile") if BACKEND == "gpu" else ("retexture_region",)
MAX_REQUEST_BYTES = 12 * 1024 * 1024  # the largest mask as base64, and some room

# What "no such object" looks like to the storage in use. The Google library is
# only imported, and only needs to be installed, when a bucket is set.
STORE_NOT_FOUND: tuple = (result_store.LocalNotFound,)
if GCS_BUCKET:
    from google.api_core.exceptions import NotFound

    STORE_NOT_FOUND += (NotFound,)

_bucket = None  # a GCS bucket, or result_store.LocalBucket
_engine = None  # sdxl_engine.SdxlEngine, with BACKEND=gpu
_workers: Optional[ThreadPoolExecutor] = None
_lock = threading.Lock()
_tasks: dict[str, dict] = {}


def _load_engine():
    if BACKEND != "gpu":
        return None
    from sdxl_engine import SdxlEngine

    engine = SdxlEngine()
    engine.load()
    return engine


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _engine, _workers
    _bucket = result_store.open_bucket(GCS_BUCKET)
    _engine = await asyncio.to_thread(_load_engine)
    _workers = ThreadPoolExecutor(max_workers=MAX_CONCURRENT, thread_name_prefix="job")
    log.info("ready, backend: %s", BACKEND)
    yield
    await asyncio.to_thread(_workers.shutdown, wait=True, cancel_futures=True)
    for task in list(_tasks.values()):
        if _finish(task, status="failed", error="the service stopped before this job ran; send it again",
                   error_kind="internal"):
            _persist(task)


app = FastAPI(title="texture", lifespan=lifespan)
result_store.mount_files_route(app, lambda: _bucket)


def _require_api_key(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


# ── requests ──────────────────────────────────────────────────────────────────


class _Request(BaseModel):
    # An unknown field is a typing mistake that would otherwise go unnoticed.
    model_config = ConfigDict(extra="forbid")


class _WithMaterial(_Request):
    material_class: Optional[str] = None

    @field_validator("material_class")
    @classmethod
    def _known_material(cls, value: Optional[str]) -> Optional[str]:
        value = value.strip().lower() if value else None
        if value and value not in MATERIALS:
            raise ValueError(f"material_class must be one of {sorted(MATERIALS)}")
        return value


class TextureRequest(_WithMaterial):
    mesh: str = Field(max_length=2048)
    prompt: str = Field(min_length=3, max_length=500)
    negative_prompt: str = Field(default="blurry, low quality, distorted, watermark", max_length=500)
    num_views: Literal[4, 8] = 8
    texture_size: Literal[512, 1024, 2048] = 2048


class RegionRequest(_Request):
    mesh: str = Field(max_length=2048)
    prompt: str = Field(default="", max_length=500)
    negative_prompt: str = Field(default="blurry, low quality, distorted, watermark, seam", max_length=500)
    mask_b64: Optional[str] = None
    mask: Optional[str] = Field(default=None, max_length=2048)
    color: Optional[str] = Field(default=None, max_length=9)
    texture_size: Literal[512, 1024, 2048] = 2048
    strength: float = Field(default=0.85, ge=0.2, le=1.0)
    feather: int = Field(default=24, ge=1, le=128)
    seed: Optional[int] = Field(default=None, ge=0, le=2**32 - 1)


class TileRequest(_WithMaterial):
    prompt: str = Field(min_length=3, max_length=500)
    negative_prompt: str = Field(default=tileable.TILE_NEGATIVE_DEFAULT, max_length=500)
    size: Literal[512, 1024, 2048] = 1024
    axes: Literal["both", "x", "y"] = "both"
    seed: Optional[int] = Field(default=None, ge=0, le=2**32 - 1)
    steps: int = Field(default=30, ge=10, le=50)
    guidance_scale: float = Field(default=7.0, ge=1.0, le=15.0)


async def _read_request(request: Request, model: type[_Request]):
    """Read the body with a size limit. FastAPI would read all of it, before
    checking the key, and repeat the caller's mask in its error messages."""
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_REQUEST_BYTES:
            raise HTTPException(status_code=413, detail=f"the request is larger than {MAX_REQUEST_BYTES} bytes")
    try:
        return model.model_validate_json(bytes(data))
    except ValidationError as exc:
        errors = exc.errors(include_url=False, include_context=False, include_input=False)
        raise HTTPException(status_code=422, detail=errors) from exc


# ── the three jobs, each running in a worker thread ───────────────────────────


def _read_model(address: str) -> bytes:
    """The caller's GLB. A result of this service is read from its own folder,
    because its address is often a local one, which fetch() refuses."""
    if isinstance(_bucket, result_store.LocalBucket) and address.startswith(_bucket.public_base + "/"):
        path = result_store.servable_path(_bucket, address[len(_bucket.public_base) + 1:])
        if path is None:
            raise InputError("this service has no such file; it may have expired")
        return path.read_bytes()
    return fetch(address, "model", MAX_MODEL_BYTES)


def _store(name: str, data: bytes, content_type: str) -> str:
    _bucket.blob(name).upload_from_string(data, content_type=content_type)
    return result_store.public_url(_bucket, name)


def _texture_job(task_id: str, body: TextureRequest) -> dict:
    from retexture import retexture

    kind = material(body.material_class)
    prompt = f"{body.prompt}, {kind.prompt}" if kind.prompt else body.prompt
    glb = retexture(
        _read_model(body.mesh), body.num_views, body.texture_size, kind,
        lambda depth, size, seed: _engine.paint_view(depth, prompt, body.negative_prompt, size, seed),
    )
    return {"result_url": _store(f"textures/{task_id}.glb", glb, "model/gltf-binary"), "bytes": len(glb)}


def _region_job(task_id: str, body: RegionRequest) -> dict:
    def inpaint(image, mask, prompt):
        if _engine is not None:
            return _engine.inpaint(image, mask, prompt, body.negative_prompt, body.strength, body.seed or 0)
        return inpaint_space.inpaint(
            image, mask, prompt, body.negative_prompt, body.strength,
            space=INPAINT_SPACE, token=os.environ.get("HF_TOKEN") or None, steps=INPAINT_STEPS)

    mask = read_mask(body.mask_b64, body.mask)
    glb, info = repaint_region(
        _read_model(body.mesh), mask, body.prompt, body.color, body.texture_size, body.feather, inpaint)
    return {
        "result_url": _store(f"textures/{task_id}.glb", glb, "model/gltf-binary"),
        "bytes": len(glb),
        "material": info["material"],
        "texture_size": info["atlas"],
    }


def _tile_job(task_id: str, body: TileRequest) -> dict:
    seed = secrets.randbits(32) if body.seed is None else body.seed
    files, facts = tileable.make_tile(
        lambda prompt, seed: _engine.paint_tile(
            prompt, body.negative_prompt, body.axes, seed, body.steps, body.guidance_scale),
        body.prompt, body.size, body.axes, seed, material(body.material_class),
    )
    urls = {name: _store(f"tiles/{task_id}/{name}.png", data, "image/png") for name, data in files.items()}
    return {
        "result_url": urls["basecolor"],
        "normal_url": urls["normal"],
        "preview_url": urls["preview"],
        "bytes": sum(map(len, files.values())),
        **facts,
    }


# ── running them ──────────────────────────────────────────────────────────────


def _finish(task: dict, **outcome) -> bool:
    """Set the outcome of a task that has none yet."""
    with _lock:
        if task["status"] in ("done", "failed"):
            return False
        task.update(outcome, finished_at=time.time())
        return True


def _persist(task: dict) -> None:
    """Write the task record to storage, so it survives a restart. A storage
    error is logged, not raised: this process still answers from memory."""
    try:
        persist_task(_bucket, dict(task))
    except Exception as exc:
        log.warning("[%s] could not persist task record: %s", task["task_id"], type(exc).__name__)


def _expire(task: dict) -> None:
    if _finish(task, status="failed", error=f"the job took longer than {JOB_TIMEOUT_S:g} s",
               error_kind="internal", elapsed_ms=int(JOB_TIMEOUT_S * 1000)):
        log.error("[%s] timed out", task["task_id"])
        _persist(task)


def _run(task: dict, job: Callable, body: _Request) -> None:
    # A thread cannot be stopped. A job over its time is reported as failed, but
    # it keeps this worker until it ends, so no more work starts than allowed.
    timer = threading.Timer(JOB_TIMEOUT_S, _expire, (task,))
    timer.daemon = True
    task["status"] = "running"
    timer.start()
    started = time.monotonic()
    try:
        outcome = {**job(task["task_id"], body), "status": "done"}
    except InputError as exc:
        outcome = {"status": "failed", "error": str(exc), "error_kind": "input"}
    except inpaint_space.SpaceError as exc:
        if exc.quota:
            wait = f" Try again in about {max(1, round(exc.reset_seconds / 60))} minutes." if exc.reset_seconds else ""
            outcome = {"status": "failed", "error": f"the Space's GPU quota is used up.{wait}", "error_kind": "quota"}
        else:
            outcome = {"status": "failed", "error": safe_error(exc, context=f"[{task['task_id']}] Space"),
                       "error_kind": "internal"}
    except Exception as exc:
        outcome = {"status": "failed", "error": safe_error(exc, context=f"[{task['task_id']}]"),
                   "error_kind": "internal"}
    finally:
        timer.cancel()
    if _finish(task, **outcome, elapsed_ms=int((time.monotonic() - started) * 1000)):
        log.info("[%s] %s in %d ms", task["task_id"], task["status"], task["elapsed_ms"])
        _persist(task)


def _waiting() -> int:
    return sum(task["status"] in ("queued", "running") for task in list(_tasks.values()))


async def _submit(kind: str, job: Callable, body: _Request) -> dict:
    task = {"task_id": str(uuid.uuid4()), "status": "queued", "kind": kind}
    prune_tasks(_tasks, time.time())
    if _waiting() >= MAX_WAITING:
        raise HTTPException(status_code=429, detail="too many jobs are waiting; try again later")
    _tasks[task["task_id"]] = task
    await asyncio.to_thread(_persist, task)
    _workers.submit(_run, task, job, body)
    return {"task_id": task["task_id"], "status": "queued"}


def _require_gpu() -> None:
    if BACKEND != "gpu":
        raise HTTPException(status_code=501, detail="this needs BACKEND=gpu; here only /retexture_region works")


# ── routes ────────────────────────────────────────────────────────────────────


@app.post("/texture", status_code=202)
async def texture(request: Request, authorization: Optional[str] = Header(default=None)) -> dict:
    _require_api_key(authorization)
    _require_gpu()
    return await _submit("texture", _texture_job, await _read_request(request, TextureRequest))


@app.post("/retexture_region", status_code=202)
async def retexture_region(request: Request, authorization: Optional[str] = Header(default=None)) -> dict:
    _require_api_key(authorization)
    body = await _read_request(request, RegionRequest)
    if not body.mask_b64 and not body.mask:
        raise HTTPException(status_code=400, detail="send a mask, as mask_b64 or mask")
    if body.color and parse_hex_color(body.color) is None:
        raise HTTPException(status_code=400, detail='color must look like "#b02020"')
    if not body.prompt and not body.color:
        raise HTTPException(status_code=400, detail="send a prompt, a color or both")
    if body.seed is not None and BACKEND == "space":
        raise HTTPException(status_code=400, detail="the Space does not take a seed")
    return await _submit("retexture_region", _region_job, body)


@app.post("/tile", status_code=202)
async def tile(request: Request, authorization: Optional[str] = Header(default=None)) -> dict:
    _require_api_key(authorization)
    _require_gpu()
    return await _submit("tile", _tile_job, await _read_request(request, TileRequest))


@app.get("/tasks/{task_id}")
async def get_task(task_id: str, authorization: Optional[str] = Header(default=None)) -> dict:
    _require_api_key(authorization)
    task = _tasks.get(task_id)
    if task is not None:
        with _lock:
            return public_view(dict(task))
    try:
        return await asyncio.to_thread(load_task, _bucket, task_id, STORE_NOT_FOUND)
    except TaskNotFound:
        raise HTTPException(status_code=404, detail="task not found")
    except Exception as exc:
        log.warning("task store read failed: %s", type(exc).__name__)
        raise HTTPException(status_code=503, detail="task store temporarily unavailable; retry")


@app.get("/health")
async def health() -> dict:
    return {"ok": True, "backend": BACKEND, "features": FEATURES, "waiting": _waiting()}
