"""Simulation check service: an exported three.ws OpenUSD asset in, a `simulation` section out.

Runs after workers/usd-export finishes and never blocks it. The export
service is not changed: this service downloads the finished asset.usd and
writes its own record next to it.

API contract:
  POST /check {
    usd_url: https url of the exported asset.usd (required),
    export_task_id?: the usd-export task id, recorded and used in the cache key,
    seed?: int,             # drop-orientation seed, default 0
  } -> 202 { check_id, status, stage }   (200 with the finished record on a cache hit)

  GET /checks/{check_id} -> {
    check_id, status: queued|running|done|error, stage,
    simulation?: { checker, status: passed|failed|unavailable, label, physics, sensors },
    error?
  }

  GET /health -> { ok, service, checker, gpu, engines: { ovphysx, ovrtx, newton, warp } }

Records are content-addressed: check_id = sha256(usd_url, seed, checker
version), stored in GCS at sim/<check_id>/status.json with the full section in
simulation.json and the camera frames under frames/. A repeat POST is a cache
hit and any instance can answer a poll.

Environment variables:
  API_KEY         bearer secret (required)
  GCS_BUCKET      output bucket (required)
  MAX_CONCURRENT  parallel checks per instance (default 1: one GPU)
  WARP_CACHE_PATH Warp kernel cache (set in the image)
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
from importlib import metadata
from pathlib import Path
from typing import Optional

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from google.cloud import storage
from pydantic import BaseModel, Field, field_validator

import checks
import simulate
from worker_security import UnsafeUrlError, assert_safe_url, fetch_remote_bytes, require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("sim-validate")

API_KEY = os.environ["API_KEY"]
GCS_BUCKET = os.environ["GCS_BUCKET"]
MAX_CONCURRENT = int(os.environ.get("MAX_CONCURRENT", "1"))
MAX_USD_BYTES = 128 * 1024 * 1024
PREFIX = "sim"
STALE_SECONDS = 1800
# The API asks on every poll of the export, so a check that errored is answered
# from its record for ten minutes before a new POST may run it again.
ERROR_RETRY_SECONDS = 600
STAGES = ["fetching", "physics", "sensors", "uploading"]

_bucket: Optional[storage.Bucket] = None
_sem: Optional[asyncio.Semaphore] = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _sem
    _bucket = storage.Client().bucket(GCS_BUCKET)
    _sem = asyncio.Semaphore(MAX_CONCURRENT)
    log.info("sim-validate ready: %s, engines %s", checks.CHECKER_VERSION, _engine_versions())
    yield


app = FastAPI(title="sim-validate-service", lifespan=lifespan)


class CheckRequest(BaseModel):
    usd_url: str = Field(..., max_length=2048)
    export_task_id: Optional[str] = Field(None, max_length=64)
    seed: int = Field(simulate.DEFAULT_SEED, ge=0, le=2**31 - 1)

    @field_validator("usd_url")
    @classmethod
    def _https_usd(cls, v: str) -> str:
        v = v.strip()
        if not v.startswith("https://"):
            raise ValueError("usd_url must be an https URL")
        if not v.split("?", 1)[0].endswith((".usd", ".usda", ".usdc")):
            raise ValueError("usd_url must point at a .usd, .usda or .usdc file")
        return v

    @field_validator("export_task_id")
    @classmethod
    def _task_id(cls, v: Optional[str]) -> Optional[str]:
        if v is not None and not v.isalnum():
            raise ValueError("export_task_id must be alphanumeric")
        return v


def check_key(req: CheckRequest) -> str:
    body = json.dumps({"checker": checks.CHECKER_VERSION, "usd_url": req.usd_url, "seed": req.seed}, sort_keys=True)
    return hashlib.sha256(body.encode()).hexdigest()[:40]


def _version(dist: str) -> Optional[str]:
    try:
        return metadata.version(dist)
    except metadata.PackageNotFoundError:
        return None


def _engine_versions() -> dict:
    return {"ovphysx": _version("ovphysx"), "ovrtx": _version("ovrtx"), "newton": _version("newton"),
            "warp": _version("warp-lang"), "openusd": _version("usd-core")}


def _auth(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def _blob(key: str, rel: str) -> storage.Blob:
    return _bucket.blob(f"{PREFIX}/{key}/{rel}")


def _public_url(key: str, rel: str) -> str:
    return f"https://storage.googleapis.com/{GCS_BUCKET}/{PREFIX}/{key}/{rel}"


def _read_status(key: str) -> Optional[dict]:
    try:
        return json.loads(_blob(key, "status.json").download_as_bytes())
    except Exception as exc:  # NotFound and transient read errors both mean "no record"
        if exc.__class__.__name__ != "NotFound":
            log.warning("status read failed for %s: %s", key, type(exc).__name__)
        return None


def _write_status(key: str, record: dict) -> None:
    record = {**record, "updated_at": int(time.time())}
    blob = _blob(key, "status.json")
    blob.cache_control = "no-store"
    blob.upload_from_string(json.dumps(record), content_type="application/json")


def _upload_frames(key: str, frames: list[Path], section: dict) -> None:
    for path in frames:
        blob = _blob(key, f"frames/{path.name}")
        blob.cache_control = "public, max-age=31536000, immutable"
        blob.upload_from_filename(str(path), content_type="image/png")
    sensors = section.get("sensors") or {}
    if sensors.get("frames"):
        sensors["frames"] = [{kind: _public_url(key, f"frames/{name}") for kind, name in files.items()}
                             for files in sensors["frames"]]


def _run_check(key: str, req: CheckRequest, record: dict) -> None:
    def stage(name: str) -> None:
        record.update(status="running", stage=name)
        _write_status(key, record)

    work = Path(tempfile.mkdtemp(prefix="sim-validate-"))
    try:
        stage("fetching")
        raw = fetch_remote_bytes(req.usd_url, timeout=60.0, max_bytes=MAX_USD_BYTES)
        suffix = Path(req.usd_url.split("?", 1)[0]).suffix
        asset = work / f"asset{suffix}"
        asset.write_bytes(raw)
        section, frames = simulate.simulate(str(asset), str(work / "run"), seed=req.seed, on_stage=stage)
        seconds = round(time.time() - record["created_at"], 1)
        stage("uploading")
        section = public_section(section)
        _upload_frames(key, frames, section)
        blob = _blob(key, "simulation.json")
        blob.cache_control = "public, max-age=31536000, immutable"
        blob.upload_from_string(json.dumps(section), content_type="application/json")
        record.update(status="done", stage="done", simulation=_compact(section),
                      files={"simulation": _public_url(key, "simulation.json")})
        _write_status(key, record)
        # Wall time goes to the service log only (see public_section).
        log.info("check %s done in %.1fs: %s (physics %s, sensors %s)", key, seconds, section["status"],
                 section["physics"].get("status"), section["sensors"].get("status"))
    except (UnsafeUrlError, ValueError) as exc:
        record.update(status="error", error=str(exc)[:500])
        _write_status(key, record)
    except Exception as exc:
        record.update(status="error", error=safe_error(exc, context=f"sim check {key}"))
        _write_status(key, record)
    finally:
        shutil.rmtree(work, ignore_errors=True)


# Timing that includes ovphysx or ovrtx run time. The NVIDIA Software License
# Agreement (section 8, item 9) bars disclosing performance data relating to the
# Software without NVIDIA's written permission, and everything under sim/ in the
# bucket is publicly readable, so these keys never leave the process.
NVIDIA_TIMING_KEYS = frozenset({"seconds", "wall_s_internal"})


def public_section(value):
    """The section without any NVIDIA-inclusive timing, at any depth."""
    if isinstance(value, dict):
        return {k: public_section(v) for k, v in value.items() if k not in NVIDIA_TIMING_KEYS}
    if isinstance(value, list):
        return [public_section(v) for v in value]
    return value


def _compact(section: dict) -> dict:
    """The status record's copy of the section: verdicts and causes, without per-frame traces."""
    physics = section["physics"]
    engines = {}
    for name, e in (physics.get("engines") or {}).items():
        engines[name] = {k: e.get(k) for k in ("status", "reason", "name", "version", "device", "passed",
                                               "drops", "drops_passed", "causes", "max_penetration_m",
                                               "max_peak_penetration_m", "max_energy_growth", "upright_rests", "solver") if k in e}
        if e.get("per_orientation"):
            engines[name]["per_orientation"] = [
                {k: d.get(k) for k in ("orientation", "passed", "causes", "time_to_rest_s", "penetration_m",
                                       "peak_penetration_m", "energy_growth", "rest_tilt_deg", "rest_upright", "rest_on_local_axis")}
                for d in e["per_orientation"]]
    sensors = section["sensors"]
    return {
        "checker": section["checker"],
        "status": section["status"],
        "label": section["asset"].get("label"),
        "physics": {k: physics.get(k) for k in ("status", "reason", "agreement", "verdicts", "causes", "advice",
                                                "seed") if k in physics} | {"engines": engines},
        "sensors": {k: sensors.get(k) for k in ("status", "reason", "causes", "expected_label", "views",
                                                "views_with_label", "labels_seen", "renderer", "frames",
                                                "diagnosis", "ground_control_views", "advice") if k in sensors},
    }


async def _guarded(key: str, req: CheckRequest, record: dict) -> None:
    async with _sem:
        await asyncio.to_thread(_run_check, key, req, record)


@app.post("/check", status_code=202)
async def check(req: CheckRequest, background: BackgroundTasks, authorization: Optional[str] = Header(None)):
    _auth(authorization)
    try:
        assert_safe_url(req.usd_url)
    except UnsafeUrlError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    key = check_key(req)
    existing = await asyncio.to_thread(_read_status, key)
    if existing:
        age = time.time() - existing.get("updated_at", 0)
        if existing.get("status") == "done":
            return JSONResponse(existing, status_code=200)
        if existing.get("status") in ("queued", "running") and age < STALE_SECONDS:
            return JSONResponse(existing, status_code=202)
        if existing.get("status") == "error" and age < ERROR_RETRY_SECONDS:
            return JSONResponse(existing, status_code=200)
    record = {
        "check_id": key, "status": "queued", "stage": "queued", "stages": STAGES,
        "checker": checks.CHECKER_VERSION, "created_at": int(time.time()),
        "request": {k: v for k, v in req.model_dump().items() if v is not None},
    }
    await asyncio.to_thread(_write_status, key, record)
    background.add_task(_guarded, key, req, record)
    return record


@app.get("/checks/{check_id}")
async def get_check(check_id: str, authorization: Optional[str] = Header(None)) -> dict:
    _auth(authorization)
    if not check_id.isalnum() or len(check_id) > 64:
        raise HTTPException(status_code=400, detail="invalid check id")
    record = await asyncio.to_thread(_read_status, check_id)
    if record is None:
        raise HTTPException(status_code=404, detail="check not found")
    return record


@app.get("/health")
async def health() -> dict:
    return {"ok": True, "service": "sim-validate", "checker": checks.CHECKER_VERSION,
            "gpu": simulate.nvidia_gpu_present(), "engines": _engine_versions()}
