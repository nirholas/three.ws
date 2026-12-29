"""OpenUSD export service: a GLB url in, a validated simulation-ready USD package out.

Runs export.py (glTF -> UsdGeom/UsdShade/UsdSkel, CoACD collision, UsdPhysics
mass, UsdSemantics labels) and both validators (OpenUSD UsdValidation and
NVIDIA's omniverse-asset-validator) on every job, then stores the package in a
local folder or a Google Cloud Storage bucket. CPU only.

API contract:
  POST /export {
    glb_url: https url of a .glb (required; meshopt-compressed input is decoded),
    prompt?: str,          # drives the semantic class, density and typical size
    category?: str,        # avatar, creature, vehicle, accessory or scene: used when the prompt is unclassified
    label?: str,           # override of the semantic class label
    size_m?: float,        # override of the longest dimension in meters
    density_kg_m3?: float, # override of the material density
    creation_id?: str,     # your own id for the model, recorded in the asset metadata
    hull_vertex_limit?: int, # cap each convex collision hull at this many vertices (8 to 255)
  } -> 202 { task_id, status, stage }     (200 with the finished task on a cache hit)

  GET /tasks/{task_id} -> {
    task_id, status: queued|running|done|error, stage, stages,
    files?: { usd, usda, usdz, zip, report }, summary?, error?
  }

  GET /health -> { ok, service, exporter, openusd }

  GET /files/{task_id}/{path} -> a finished package file (local storage only; no auth)

Jobs are content-addressed: task_id = sha256(glb_url, options, exporter
version), and the task record lives at usd/<task_id>/status.json, so a repeat
request is a cache hit and any instance can answer a poll.

Storage is one of two places, chosen by which variable is set:
  FILES_DIR      a local directory (a Docker volume); this service serves the
                 files itself at PUBLIC_FILES_BASE/<task_id>/<path>
  GCS_BUCKET     a Google Cloud Storage bucket; files are its public object
                 URLs. Wins when both are set, and needs requirements-gcs.txt.

Environment variables:
  API_KEY           bearer secret (required)
  FILES_DIR         output directory, or
  GCS_BUCKET        output bucket
  PUBLIC_FILES_BASE URL of GET /files as callers see it, used in the returned
                    links (default http://localhost:8080/files)
  MAX_CONCURRENT    parallel exports per instance (default 2; CoACD is CPU bound)
  ALLOW_LOCAL_URLS  1 lets glb_url be http and point at this machine or its
                    network. For local testing only: it turns off the check that
                    keeps callers from reaching internal services.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import shutil
import tempfile
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

import httpx
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field, field_validator

from export import EXPORTER_VERSION, STAGES, ExportOptions, export_glb, source_name
from gltf_meshopt import decode_if_meshopt
from gltf_reader import InputFormatError
from worker_security import UnsafeUrlError, assert_safe_url, fetch_remote_bytes, require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
# httpx logs every URL in full at INFO, and a signed link is a secret.
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("usd-export")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
GCS_BUCKET = os.environ.get("GCS_BUCKET", "")
FILES_DIR = Path(os.environ["FILES_DIR"]) if os.environ.get("FILES_DIR") else None
PUBLIC_FILES_BASE = (os.environ.get("PUBLIC_FILES_BASE") or "http://localhost:8080/files").rstrip("/")
if not GCS_BUCKET and FILES_DIR is None:
    raise RuntimeError("set FILES_DIR or GCS_BUCKET")
if not PUBLIC_FILES_BASE.startswith(("https://", "http://")):
    raise RuntimeError("PUBLIC_FILES_BASE must be the http(s) URL of GET /files")
ALLOW_LOCAL_URLS = os.environ.get("ALLOW_LOCAL_URLS") == "1"
MAX_CONCURRENT = int(os.environ.get("MAX_CONCURRENT", "2"))
MAX_GLB_BYTES = 96 * 1024 * 1024
USER_AGENT = "usd-export/1.0"
PREFIX = "usd"
# A record stuck in queued/running longer than this belonged to an instance
# that died mid-job; the next request for the same key starts it again.
STALE_SECONDS = 1800

CONTENT_TYPES = {
    ".usd": "model/vnd.usd",
    ".usda": "model/vnd.usda",
    ".usdz": "model/vnd.usdz+zip",
    ".zip": "application/zip",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
}

_bucket = None  # google.cloud.storage.Bucket when GCS_BUCKET is set
_sem: Optional[asyncio.Semaphore] = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _sem
    if GCS_BUCKET:
        from google.cloud import storage

        _bucket = storage.Client().bucket(GCS_BUCKET)
    else:
        FILES_DIR.mkdir(parents=True, exist_ok=True)
    _sem = asyncio.Semaphore(MAX_CONCURRENT)
    from pxr import Usd

    log.info("usd-export ready: %s, OpenUSD %s", EXPORTER_VERSION, Usd.GetVersion())
    yield


app = FastAPI(title="usd-export-service", lifespan=lifespan)


class ExportRequest(BaseModel):
    glb_url: str = Field(..., max_length=2048)
    prompt: Optional[str] = Field(None, max_length=2000)
    category: Optional[str] = Field(None, max_length=64)
    label: Optional[str] = Field(None, max_length=64)
    size_m: Optional[float] = Field(None, gt=0.01, le=500)
    density_kg_m3: Optional[float] = Field(None, gt=1, le=25000)
    creation_id: Optional[str] = Field(None, max_length=128)
    # Opt-in: cap each convex collision hull at this many vertices (64 is the
    # limit physics engines cook to).
    hull_vertex_limit: Optional[int] = Field(None, ge=8, le=255)

    @field_validator("glb_url")
    @classmethod
    def _https(cls, v: str) -> str:
        v = v.strip()
        if not v.startswith(("https://", "http://") if ALLOW_LOCAL_URLS else "https://"):
            raise ValueError("glb_url must be an https URL")
        return v

    def options_key(self) -> dict:
        # The limit joins the key only when set, so requests without it keep their task id.
        exclude = {"creation_id"} | ({"hull_vertex_limit"} if self.hull_vertex_limit is None else set())
        return self.model_dump(exclude=exclude)


def task_key(req: ExportRequest) -> str:
    body = json.dumps({"exporter": EXPORTER_VERSION, **req.options_key()}, sort_keys=True)
    return hashlib.sha256(body.encode()).hexdigest()[:40]


def _auth(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def _fetch_glb(url: str) -> bytes:
    if not ALLOW_LOCAL_URLS:
        return fetch_remote_bytes(url, timeout=60.0, max_bytes=MAX_GLB_BYTES, headers={"User-Agent": USER_AGENT})
    data = bytearray()
    with httpx.stream("GET", url, follow_redirects=True, timeout=60.0, headers={"User-Agent": USER_AGENT}) as resp:
        resp.raise_for_status()
        for chunk in resp.iter_bytes(65536):
            data += chunk
            if len(data) > MAX_GLB_BYTES:
                raise ValueError(f"response exceeded {MAX_GLB_BYTES} bytes")
    return bytes(data)


def _status_blob(key: str):
    return _bucket.blob(f"{PREFIX}/{key}/status.json")


def _local_dir(key: str) -> Path:
    return FILES_DIR / PREFIX / key


def _read_status(key: str) -> Optional[dict]:
    if _bucket is None:
        try:
            return json.loads((_local_dir(key) / "status.json").read_bytes())
        except FileNotFoundError:
            return None
        except (OSError, ValueError) as exc:
            log.warning("status read failed for %s: %s", key, type(exc).__name__)
            return None
    blob = _status_blob(key)
    try:
        return json.loads(blob.download_as_bytes())
    except Exception as exc:  # NotFound and transient read errors both mean "no record"
        if exc.__class__.__name__ != "NotFound":
            log.warning("status read failed for %s: %s", key, type(exc).__name__)
        return None


def _write_status(key: str, record: dict) -> None:
    record = {**record, "updated_at": int(time.time())}
    if _bucket is None:
        folder = _local_dir(key)
        folder.mkdir(parents=True, exist_ok=True)
        tmp = folder / f".status.{os.getpid()}.{time.monotonic_ns()}.tmp"
        tmp.write_text(json.dumps(record))
        os.replace(tmp, folder / "status.json")
        return
    blob = _status_blob(key)
    blob.cache_control = "no-store"
    blob.upload_from_string(json.dumps(record), content_type="application/json")


def _public_url(key: str, rel: str) -> str:
    if _bucket is None:
        return f"{PUBLIC_FILES_BASE}/{key}/{rel}"
    return f"https://storage.googleapis.com/{GCS_BUCKET}/{PREFIX}/{key}/{rel}"


def _summary(report: dict) -> dict:
    v = report.get("validation") or {}
    phys = report.get("physics") or {}

    def counts(kind: str) -> dict:
        r = v.get(kind) or {}
        return {tool: {"errors": len(r[tool]["errors"]), "warnings": len(r[tool]["warnings"])}
                for tool in ("usdchecker", "asset_validator") if tool in r}

    return {
        "label": report["semantics"]["label"],
        "group": report["semantics"].get("group"),
        "classified_by": report["semantics"].get("source"),
        "rigged": report.get("rigged"),
        "animated": report.get("animated"),
        "size_m": report["stats"].get("size_m"),
        "triangles": report["stats"].get("triangles"),
        "joints": report["stats"].get("joints"),
        "mass_kg": phys.get("mass_kg"),
        "mass_method": phys.get("mass_method"),
        "body": phys.get("body"),
        "hulls": (phys.get("collision") or {}).get("hulls"),
        "static_body": report["semantics"].get("static_body"),
        "articulated": len(phys.get("articulated") or []),
        "articulated_labels": sorted({p["label"] for p in phys.get("articulated") or []}),
        "scale": report.get("scale"),
        "validation": {"passed": v.get("passed"), "usd": counts("usd"), "usdz": counts("usdz")},
        "seconds": report.get("seconds"),
    }


def _upload_dir(key: str, out_dir: Path) -> dict:
    if _bucket is None:
        folder = _local_dir(key)
        for path in sorted(out_dir.rglob("*")):
            if path.is_file():
                dest = folder / path.relative_to(out_dir)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, dest)
        return {name: _public_url(key, f"asset.{ext}") for name, ext in
                (("usd", "usd"), ("usda", "usda"), ("usdz", "usdz"), ("zip", "zip"))} | {
            "report": _public_url(key, "report.json")}
    for path in sorted(out_dir.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(out_dir).as_posix()
        blob = _bucket.blob(f"{PREFIX}/{key}/{rel}")
        blob.cache_control = "public, max-age=31536000, immutable"
        blob.upload_from_filename(str(path), content_type=CONTENT_TYPES.get(path.suffix, "application/octet-stream"))
    return {name: _public_url(key, f"asset.{ext}") for name, ext in
            (("usd", "usd"), ("usda", "usda"), ("usdz", "usdz"), ("zip", "zip"))} | {
        "report": _public_url(key, "report.json")}


def _run_export(key: str, req: ExportRequest, record: dict) -> None:
    def stage(name: str) -> None:
        record.update(status="running", stage=name)
        _write_status(key, record)

    work = Path(tempfile.mkdtemp(prefix="usd-export-"))
    try:
        stage("fetching")
        glb, _ = decode_if_meshopt(_fetch_glb(req.glb_url), ".glb")
        report = export_glb(glb, str(work / "out"), ExportOptions(
            prompt=req.prompt, category=req.category, label=req.label, size_m=req.size_m,
            density_kg_m3=req.density_kg_m3, source_url=req.glb_url, creation_id=req.creation_id,
            hull_vertex_limit=req.hull_vertex_limit,
        ), on_stage=stage)
        summary = _summary(report)
        if not report["validation"]["passed"]:
            failing = [f"{kind}/{tool}: {e['rule']}: {e['message'][:160]}"
                       for kind in ("usd", "usdz") for tool in ("usdchecker", "asset_validator")
                       for e in report["validation"][kind][tool]["errors"]][:5]
            log.error("export %s failed validation: %s", key, failing)
            record.update(status="error", stage="validating", summary=summary,
                          error="the exported USD did not pass validation: " + "; ".join(failing))
            _write_status(key, record)
            return
        stage("uploading")
        files = _upload_dir(key, work / "out")
        record.update(status="done", stage="done", files=files, summary=summary)
        _write_status(key, record)
        log.info("export %s done: %s %s kg, %ss", key, summary["label"], summary["mass_kg"], summary["seconds"])
    except (InputFormatError, UnsafeUrlError, ValueError) as exc:
        # Caller-fixable input problems (unsupported glTF features, Draco, a
        # blocked or oversized URL, a failed meshopt decode) are reported verbatim.
        record.update(status="error", error=str(exc)[:500])
        _write_status(key, record)
    except httpx.HTTPError as exc:
        # Not logged or quoted: the exception text holds the URL, which may be signed.
        why = f"HTTP {exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError) else type(exc).__name__
        record.update(status="error", error=f"could not fetch glb_url: {why}")
        _write_status(key, record)
    except Exception as exc:
        record.update(status="error", error=safe_error(exc, context=f"usd export {key}"))
        _write_status(key, record)
    finally:
        shutil.rmtree(work, ignore_errors=True)


async def _guarded(key: str, req: ExportRequest, record: dict) -> None:
    async with _sem:
        await asyncio.to_thread(_run_export, key, req, record)


@app.post("/export", status_code=202)
async def export(req: ExportRequest, background: BackgroundTasks, authorization: Optional[str] = Header(None)):
    _auth(authorization)
    try:
        if not ALLOW_LOCAL_URLS:
            assert_safe_url(req.glb_url)
    except UnsafeUrlError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    key = task_key(req)
    existing = await asyncio.to_thread(_read_status, key)
    if existing:
        age = time.time() - existing.get("updated_at", 0)
        if existing.get("status") == "done":
            return JSONResponse(existing, status_code=200)
        if existing.get("status") in ("queued", "running") and age < STALE_SECONDS:
            return JSONResponse(existing, status_code=202)
    record = {
        "task_id": key, "status": "queued", "stage": "queued", "stages": ["fetching", *STAGES, "uploading"],
        "exporter": EXPORTER_VERSION, "created_at": int(time.time()),
        "request": {k: v for k, v in req.model_dump().items() if v is not None} | {"glb_url": source_name(req.glb_url)},
    }
    await asyncio.to_thread(_write_status, key, record)
    background.add_task(_guarded, key, req, record)
    return record


@app.get("/tasks/{task_id}")
async def get_task(task_id: str, authorization: Optional[str] = Header(None)) -> dict:
    _auth(authorization)
    if not task_id.isalnum() or len(task_id) > 64:
        raise HTTPException(status_code=400, detail="invalid task id")
    record = await asyncio.to_thread(_read_status, task_id)
    if record is None:
        raise HTTPException(status_code=404, detail="task not found")
    return record


@app.get("/files/{task_id}/{rel:path}")
async def get_file(task_id: str, rel: str):
    """A finished package file, readable by anyone who has its link.

    Only with FILES_DIR. The task id is a content hash, the status record is
    never served, and the path must stay inside the task's folder.
    """
    if _bucket is not None:
        raise HTTPException(status_code=404, detail="not found")
    if len(task_id) != 40 or any(c not in "0123456789abcdef" for c in task_id):
        raise HTTPException(status_code=404, detail="not found")
    root = _local_dir(task_id).resolve()
    path = (root / rel).resolve()
    if root not in path.parents or path.name == "status.json" or path.name.startswith(".") or not path.is_file():
        raise HTTPException(status_code=404, detail="not found")
    return FileResponse(
        path,
        media_type=CONTENT_TYPES.get(path.suffix, "application/octet-stream"),
        headers={"cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*",
                 "x-content-type-options": "nosniff"},
    )


@app.get("/health")
async def health() -> dict:
    from pxr import Usd

    return {"ok": True, "service": "usd-export", "exporter": EXPORTER_VERSION,
            "openusd": ".".join(str(x) for x in Usd.GetVersion())}
