"""
The Magic Brush region edit on a server with no GPU.

The same /retexture_region contract as main.py (request, task shape, result),
served by a small CPU image (Dockerfile.region). Everything but the diffusion
runs here exactly as on the GPU worker: glb_region.py reads and rewrites the GLB
so only the painted material's atlas changes, region_edit.py builds the masks
and the feathered composite. The SDXL inpaint itself goes to a free ZeroGPU
Space running the same checkpoint (inpaint_space.py).

deploy/oracle/cpu-workers.sh runs it as `texture` and points the site at it
through GCP_TEXTURE_REGION_URL / GCP_TEXTURE_REGION_KEY, a URL of its own: the
full retexture (/texture) and seamless tiles (/tile) still need the GPU worker
behind GCP_TEXTURE_URL, and this service answers those two routes 501.

  POST /retexture_region {mesh, prompt?, negative_prompt?, mask_b64? | mask?, color?,
                          texture_size?, strength?, feather?, seed?} -> 202 {task_id, status}
  GET  /tasks/:id   -> {task_id, status, result_url?, bytes?, error?, error_kind?}
  GET  /health      -> {ok, inpaint: "space", space}
  GET  /files/...   -> finished GLBs (result_store.py)

Environment:
  API_KEY            bearer secret (required)
  GCS_BUCKET, or FILES_DIR + PUBLIC_FILES_BASE   where results go (result_store.py)
  HF_TOKEN           Hugging Face token whose ZeroGPU quota the inpaint spends
  INPAINT_SPACE      Space slug (default diffusers/stable-diffusion-xl-inpainting)
  INPAINT_STEPS      diffusion steps on the Space (default 30)
  MAX_CONCURRENT     default 1
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field, field_validator

import glb_region
import region_edit
import result_store
import inpaint_space
import texture_projection as tp
from gltf_meshopt import decode_if_meshopt
from worker_security import fetch_remote_bytes, require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("texture-region")

API_KEY = os.environ["API_KEY"]
GCS_BUCKET = os.environ.get("GCS_BUCKET", "")
result_store.require_storage_config()
MAX_CONCURRENT = int(os.environ.get("MAX_CONCURRENT", "1"))
INPAINT_STEPS = int(os.environ.get("INPAINT_STEPS", "30"))
JOB_TIMEOUT_S = float(os.environ.get("JOB_TIMEOUT_S", "600"))
TASK_PREFIX = "texture-region"


def _space() -> str:
    return os.environ.get("INPAINT_SPACE") or inpaint_space.DEFAULT_SPACE


def space_inpaint(image, mask, prompt, negative_prompt, strength, steps=INPAINT_STEPS):
    """SDXL inpaint on the Space: the account's quota first, then this server's
    anonymous quota (inpaint_space.inpaint_with_fallback)."""
    return inpaint_space.inpaint_with_fallback(
        image, mask, prompt, negative_prompt, strength,
        space=_space(), token=os.environ.get("HF_TOKEN") or None, steps=steps,
    )

_bucket = None
_sem: Optional[asyncio.Semaphore] = None
_tasks: dict[str, dict] = {}


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _sem
    _bucket = result_store.open_bucket(GCS_BUCKET)
    _sem = asyncio.Semaphore(MAX_CONCURRENT)
    log.info("texture-region ready: inpaint on %s", _space())
    yield


app = FastAPI(title="texture-region", lifespan=lifespan)
result_store.mount_files_route(app, lambda: _bucket)


class RegionTextureRequest(BaseModel):
    mesh: str = Field(..., description="https URL to a textured GLB mesh")
    prompt: str = Field(default="", max_length=500)
    negative_prompt: str = Field(default="blurry, low quality, distorted, watermark, seam")
    mask_b64: Optional[str] = Field(default=None)
    mask: Optional[str] = Field(default=None)
    color: Optional[str] = Field(default=None, max_length=9)
    texture_size: int = Field(default=2048)
    strength: float = Field(default=0.85, ge=0.2, le=1.0)
    feather: int = Field(default=24, ge=1, le=128)
    seed: int = Field(default=0, ge=0)

    @field_validator("texture_size")
    @classmethod
    def validate_size(cls, v: int) -> int:
        if v not in (512, 1024, 2048):
            raise ValueError("texture_size must be 512, 1024, or 2048")
        return v


def _auth(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def _task_name(task_id: str) -> str:
    return f"{TASK_PREFIX}/{task_id}.task.json"


def _persist(task: dict) -> None:
    try:
        _bucket.blob(_task_name(task["task_id"])).upload_from_string(json.dumps(task), content_type="application/json")
    except Exception:  # noqa: BLE001 - the in-memory record still answers
        log.warning("[%s] could not persist task record", task.get("task_id"), exc_info=True)


def run_region_edit(body: RegionTextureRequest, inpaint=None) -> bytes:
    """The whole edit, blocking. `inpaint` is the Space call (a seam for tests)."""
    inpaint = inpaint or space_inpaint
    color = region_edit.parse_hex_color(body.color)
    if not body.prompt and color is None:
        raise ValueError("provide a prompt and/or a color for the region")
    data = fetch_remote_bytes(body.mesh, timeout=60, max_bytes=128 * 1024 * 1024)
    suffix = Path(body.mesh.split("?")[0]).suffix.lower() or ".glb"
    data, suffix = decode_if_meshopt(data, suffix)
    gltf, _ = glb_region.read_glb(data)
    tp.assert_face_budget(glb_region.triangle_count(gltf))
    mask_bytes = region_edit.decode_mask_bytes(body.mask_b64, body.mask, fetch_remote_bytes)
    prompt = region_edit.full_prompt(body.prompt, body.color)

    def paint(base_rgb, work):
        inpaint_mask, blend_alpha = region_edit.build_masks(mask_bytes, (work, work), body.feather, tp.open_bounded_image)
        init_small, mask_small = region_edit.prepare_inpaint(base_rgb, inpaint_mask, color)
        painted = inpaint(init_small, mask_small, prompt, body.negative_prompt, body.strength, steps=INPAINT_STEPS)
        return region_edit.composite(painted, base_rgb, blend_alpha)

    out, info = glb_region.repaint_base_color(data, body.texture_size, paint, open_image=tp.open_bounded_image)
    log.info("region edit wrote material %s at %dpx", info["material"], info["atlas"])
    return out


async def _process(task_id: str, body: RegionTextureRequest) -> None:
    task = _tasks[task_id]
    async with _sem:
        task["status"] = "running"
        t0 = time.time()
        loop = asyncio.get_event_loop()
        try:
            glb = await asyncio.wait_for(loop.run_in_executor(None, run_region_edit, body), JOB_TIMEOUT_S)
            name = f"{TASK_PREFIX}/{task_id}.glb"
            await loop.run_in_executor(None, lambda: _bucket.blob(name).upload_from_string(glb, content_type="model/gltf-binary"))
            task.update({"status": "done", "result_url": result_store.public_url(_bucket, name), "bytes": len(glb)})
        except inpaint_space.SpaceError as exc:
            if not exc.quota:
                task.update({"status": "failed", "error": safe_error(exc, context=f"[{task_id}] inpaint space"), "error_kind": "internal"})
                task["elapsed_ms"] = int((time.time() - t0) * 1000)
                await loop.run_in_executor(None, _persist, dict(task))
                return
            minutes = max(1, round((exc.reset_seconds or 3600) / 60))
            task.update({
                "status": "failed",
                "error": f"Today's free GPU time for the Magic Brush is used up. It comes back in about {minutes} minutes.",
                "error_kind": "quota",
            })
        except ValueError as exc:
            task.update({"status": "failed", "error": str(exc), "error_kind": "input"})
        except asyncio.TimeoutError:
            task.update({"status": "failed", "error": f"the edit exceeded the {int(JOB_TIMEOUT_S)}s time limit", "error_kind": "internal"})
        except Exception as exc:  # noqa: BLE001
            task.update({"status": "failed", "error": safe_error(exc, context=f"[{task_id}] retexture_region"), "error_kind": "internal"})
        task["elapsed_ms"] = int((time.time() - t0) * 1000)
    await loop.run_in_executor(None, _persist, dict(task))


@app.post("/retexture_region", status_code=202)
async def retexture_region(body: RegionTextureRequest, background_tasks: BackgroundTasks, authorization: Optional[str] = Header(default=None)) -> dict:
    _auth(authorization)
    if not body.mask_b64 and not body.mask:
        raise HTTPException(status_code=400, detail="a region mask is required (mask_b64 or mask)")
    if not body.prompt and not region_edit.parse_hex_color(body.color):
        raise HTTPException(status_code=400, detail="provide a prompt and/or a valid color")
    task_id = str(uuid.uuid4())
    _tasks[task_id] = {"task_id": task_id, "status": "queued", "prompt": body.prompt, "kind": "region"}
    background_tasks.add_task(_process, task_id, body)
    return {"task_id": task_id, "status": "queued"}


@app.post("/texture")
@app.post("/tile")
async def gpu_only(authorization: Optional[str] = Header(default=None)) -> dict:
    _auth(authorization)
    raise HTTPException(status_code=501, detail="this is the CPU region worker; the full retexture and tiles need the GPU texture worker")


@app.get("/tasks/{task_id}")
async def get_task(task_id: str, authorization: Optional[str] = Header(default=None)) -> dict:
    _auth(authorization)
    task = _tasks.get(task_id)
    if task is not None:
        return task
    try:
        uuid.UUID(task_id)
        return json.loads(_bucket.blob(_task_name(task_id)).download_as_bytes())
    except Exception:  # noqa: BLE001 - unknown, malformed, or never stored
        raise HTTPException(status_code=404, detail="task not found")


@app.get("/health")
async def health() -> dict:
    return {"ok": True, "inpaint": "space", "space": _space()}
