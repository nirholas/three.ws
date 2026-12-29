"""Drop-check service: an OpenUSD asset in, a physics report out.

API contract (every route except /health needs Authorization: Bearer <API_KEY>):
  POST /check/file?seed=0   body = the raw .usd/.usda/.usdc/.usdz bytes
  POST /check               { usd_url, seed? }   an https URL to download
    -> 202 record of a queued or running check, 200 the finished record
  GET  /checks/{check_id}   -> { check_id, status: queued|running|done|error, simulation?, error? }
  GET  /health              -> { ok, service, checker, storage, engines }

check_id is a hash of the file, the seed and the checker version, so posting
the same file again returns the stored result.

Environment variables:
  API_KEY     bearer secret (required)
  FILES_DIR   folder for the records (set to /data in the image), or
  GCS_BUCKET  Google Cloud Storage bucket for the records. Wins when both are
              set, and needs requirements-gcs.txt.
  CHECK_TIMEOUT_SECONDS  time allowed for one check (default 600)
  CHECK_MEMORY_BYTES     memory allowed for one check (default 8 GiB)
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import shutil
import tempfile
import time
from contextlib import asynccontextmanager
from importlib import metadata
from pathlib import Path
from typing import Optional

import httpx
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

import checks
import simulate
from worker_security import UnsafeUrlError, fetch_remote_bytes, require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # its INFO lines hold full URLs, which may be signed
log = logging.getLogger("sim-validate")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
GCS_BUCKET = os.environ.get("GCS_BUCKET", "")
FILES_DIR = Path(os.environ["FILES_DIR"]) if os.environ.get("FILES_DIR") else None
if not GCS_BUCKET and FILES_DIR is None:
    raise RuntimeError("set FILES_DIR or GCS_BUCKET")
MAX_USD_BYTES = 128 * 1024 * 1024
MAX_SEED = 2**31 - 1
PREFIX = "sim"
# A record queued or running for longer than this belonged to a process that
# died; the next request for the same file starts it again.
STALE_SECONDS = 1800

_bucket = None  # google.cloud.storage.Bucket when GCS_BUCKET is set
_one_at_a_time: Optional[asyncio.Semaphore] = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _one_at_a_time
    if GCS_BUCKET:
        from google.cloud import storage

        _bucket = storage.Client().bucket(GCS_BUCKET)
    else:
        FILES_DIR.mkdir(parents=True, exist_ok=True)
    _one_at_a_time = asyncio.Semaphore(1)
    log.info("sim-validate ready: %s, engines %s", checks.CHECKER_VERSION, _engine_versions())
    yield


app = FastAPI(title="sim-validate-service", lifespan=lifespan)


class CheckRequest(BaseModel):
    usd_url: str = Field(..., max_length=2048)
    seed: int = Field(simulate.DEFAULT_SEED, ge=0, le=MAX_SEED)


def _engine_versions() -> dict:
    return {"newton": metadata.version("newton"), "warp": metadata.version("warp-lang"),
            "openusd": metadata.version("usd-core")}


def _auth(authorization: Optional[str]) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def check_key(data: bytes, seed: int) -> str:
    body = json.dumps({"checker": checks.CHECKER_VERSION, "sha256": hashlib.sha256(data).hexdigest(), "seed": seed},
                      sort_keys=True)
    return hashlib.sha256(body.encode()).hexdigest()[:40]


def _extension(data: bytes) -> str:
    if data[:4] == b"PK\x03\x04":
        return ".usdz"
    if data[:8] == b"PXR-USDC":
        return ".usdc"
    if data.lstrip()[:5] == b"#usda":
        return ".usda"
    raise HTTPException(status_code=400, detail="this is not a .usd, .usda, .usdc or .usdz file")


def _read_record(key: str) -> Optional[dict]:
    try:
        if _bucket is None:
            return json.loads((FILES_DIR / PREFIX / f"{key}.json").read_bytes())
        return json.loads(_bucket.blob(f"{PREFIX}/{key}.json").download_as_bytes())
    except Exception as exc:  # a missing record and an unreadable one both mean "run the check"
        if not isinstance(exc, FileNotFoundError) and type(exc).__name__ != "NotFound":
            log.warning("record %s could not be read: %s", key, type(exc).__name__)
        return None


def _write_record(key: str, record: dict) -> None:
    text = json.dumps({**record, "updated_at": int(time.time())})
    if _bucket is None:
        folder = FILES_DIR / PREFIX
        folder.mkdir(parents=True, exist_ok=True)
        tmp = folder / f".{key}.{time.monotonic_ns()}.tmp"
        tmp.write_text(text)
        os.replace(tmp, folder / f"{key}.json")
        return
    blob = _bucket.blob(f"{PREFIX}/{key}.json")
    blob.cache_control = "no-store"
    blob.upload_from_string(text, content_type="application/json")


def _run_check(key: str, asset: Path, seed: int, record: dict) -> None:
    try:
        record["status"] = "running"
        _write_record(key, record)
        report = simulate.simulate_isolated(str(asset), seed=seed)
        record.update(status="done", simulation=report)
        log.info("check %s: %s in %ss", key, report["status"], report.get("seconds", 0))
    except ValueError as exc:  # the file cannot be judged, and the message says why
        record.update(status="error", error=str(exc)[:500])
    except Exception as exc:
        record.update(status="error", error=safe_error(exc, context=f"check {key}"))
    finally:
        shutil.rmtree(asset.parent, ignore_errors=True)
    _write_record(key, record)


async def _queued(key: str, asset: Path, seed: int, record: dict) -> None:
    async with _one_at_a_time:
        await asyncio.to_thread(_run_check, key, asset, seed, record)


def _reusable(record: Optional[dict]) -> Optional[int]:
    """The status code to answer a stored record with, or None when the check must run (again)."""
    if not record:
        return None
    if record.get("status") == "done" and record["simulation"]["status"] != "unavailable":
        return 200
    if record.get("status") in ("queued", "running") and time.time() - record["updated_at"] < STALE_SECONDS:
        return 202
    return None


async def _start(data: bytes, seed: int, background: BackgroundTasks) -> JSONResponse:
    extension = _extension(data)
    key = check_key(data, seed)
    existing = await asyncio.to_thread(_read_record, key)
    code = _reusable(existing)
    if code:
        return JSONResponse(existing, status_code=code)
    record = {"check_id": key, "status": "queued", "checker": checks.CHECKER_VERSION, "seed": seed,
              "created_at": int(time.time())}
    asset = Path(tempfile.mkdtemp(prefix="sim-validate-")) / f"asset{extension}"
    await asyncio.to_thread(asset.write_bytes, data)
    await asyncio.to_thread(_write_record, key, record)
    background.add_task(_queued, key, asset, seed, dict(record))
    return JSONResponse(record, status_code=202)


@app.post("/check/file", status_code=202)
async def check_file(request: Request, background: BackgroundTasks,
                     seed: int = Query(simulate.DEFAULT_SEED, ge=0, le=MAX_SEED),
                     authorization: Optional[str] = Header(None)):
    _auth(authorization)
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_USD_BYTES:
            raise HTTPException(status_code=413, detail="the file is larger than 128 MB")
    return await _start(bytes(data), seed, background)


@app.post("/check", status_code=202)
async def check_url(req: CheckRequest, background: BackgroundTasks, authorization: Optional[str] = Header(None)):
    _auth(authorization)
    try:
        data = await asyncio.to_thread(fetch_remote_bytes, req.usd_url.strip(), timeout=60.0, max_bytes=MAX_USD_BYTES)
    except UnsafeUrlError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ValueError as exc:  # too large, or a URL that does not parse
        raise HTTPException(status_code=413 if str(exc).startswith("response") else 400, detail=str(exc)) from exc
    except httpx.HTTPError as exc:  # its text holds the URL, which may be signed
        why = f"HTTP {exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError) else type(exc).__name__
        raise HTTPException(status_code=400, detail=f"could not download usd_url: {why}") from exc
    return await _start(data, req.seed, background)


@app.get("/checks/{check_id}")
async def get_check(check_id: str, authorization: Optional[str] = Header(None)) -> dict:
    _auth(authorization)
    record = await asyncio.to_thread(_read_record, check_id) if re.fullmatch(r"[0-9a-f]{40}", check_id) else None
    if record is None:
        raise HTTPException(status_code=404, detail="check not found")
    return record


@app.get("/health")
async def health() -> dict:
    return {"ok": True, "service": "sim-validate", "checker": checks.CHECKER_VERSION,
            "storage": "gcs" if GCS_BUCKET else "local", "engines": _engine_versions()}
