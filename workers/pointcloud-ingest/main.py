"""Point cloud service: scanner files to COPC, and room scans to floor plans.

API contract (every route except /health needs Authorization: Bearer <API_KEY>):
  PUT  /scans/{filename}   body = the raw scan (local storage only)
      -> { source, bytes }
  POST /upload-session     { filename, size, origin? } (bucket storage only)
      -> { upload_url, source }   a resumable upload the client PUTs the scan to
  POST /ingest             { source, in_srs?, out_srs?, denoise?, voxel? }
      -> { copc_url, source, num_points, bounds, srs, bytes, seconds, ... }
  POST /extract            { source, up?, pixel_m? }
      -> { up_axis, floor, ceiling, ceiling_height_m, wall_planes, floor_footprint, raster, points_used }
  GET  /files/{path}       -> a stored file, with Range support (local storage only)
  GET  /health             -> { ok, service, pdal, open3d, storage }

`source` is an https URL, or the value an upload or an ingest returned.

Environment variables:
  API_KEY              bearer secret (required)
  FILES_DIR            folder for uploads and results (set to /data in the image), or
  GCS_BUCKET           Google Cloud Storage bucket. Wins when both are set, and
                       needs requirements-gcs.txt.
  PUBLIC_FILES_BASE    URL of GET /files as callers see it, used in copc_url
                       (default http://localhost:8080/files)
  PUBLIC_RESULTS       1 lets anyone who has a copc_url read it without the key.
                       Uploaded scans always need the key.
  MAX_CONCURRENT       jobs at once (default 1; PDAL is memory hungry)
  JOB_TIMEOUT_SECONDS  time allowed for a download or a PDAL run (default 3600)
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import subprocess
import tempfile
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal, Optional
from urllib.parse import unquote, urlsplit

import httpx
from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field, field_validator

import ingest as ingest_mod
import structure as structure_mod
from fetch import MAX_SOURCE_BYTES, download
from ingest import IngestError
from worker_security import UnsafeUrlError, require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # its INFO lines hold full URLs, which may be signed
log = logging.getLogger("pointcloud-ingest")

API_KEY = os.environ.get("API_KEY", "")
if not API_KEY:
    raise RuntimeError("set API_KEY, the secret callers send as a bearer token")
GCS_BUCKET = os.environ.get("GCS_BUCKET", "")
FILES_DIR = Path(os.environ["FILES_DIR"]) if os.environ.get("FILES_DIR") else None
if not GCS_BUCKET and FILES_DIR is None:
    raise RuntimeError("set FILES_DIR or GCS_BUCKET")
PUBLIC_FILES_BASE = (os.environ.get("PUBLIC_FILES_BASE") or "http://localhost:8080/files").rstrip("/")
PUBLIC_RESULTS = os.environ.get("PUBLIC_RESULTS") == "1"
MAX_CONCURRENT = max(1, int(os.environ.get("MAX_CONCURRENT", "1")))
JOB_TIMEOUT_SECONDS = int(os.environ.get("JOB_TIMEOUT_SECONDS", "3600"))
PREFIX = "pointclouds"
# The only stored paths a caller can name: no "..", no hidden or partial files.
KEY = re.compile(PREFIX + r"/(uploads|copc)/[0-9a-f]{32}/[\w][\w.\- ]*")

_bucket = None  # google.cloud.storage.Bucket when GCS_BUCKET is set
_slots: Optional[asyncio.Semaphore] = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _bucket, _slots
    if GCS_BUCKET:
        from google.cloud import storage

        _bucket = storage.Client().bucket(GCS_BUCKET)
    else:
        FILES_DIR.mkdir(parents=True, exist_ok=True)
    _slots = asyncio.Semaphore(MAX_CONCURRENT)
    yield


app = FastAPI(title="pointcloud-ingest", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
# Browser viewers stream results from other origins. The key is a header, never
# a cookie, so this gives no other site access.
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "PUT", "POST"],
                   allow_headers=["authorization", "content-type", "range"],
                   expose_headers=["accept-ranges", "content-length", "content-range"])


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": code, "message": message}, status_code=status)


@app.exception_handler(IngestError)
@app.exception_handler(structure_mod.StructureError)
async def _known_error(_request: Request, exc) -> JSONResponse:
    return _error(exc.status, exc.code, exc.message)


@app.exception_handler(RequestValidationError)
async def _bad_request(_request: Request, exc: RequestValidationError) -> JSONResponse:
    first = exc.errors()[0]
    field = ".".join(str(p) for p in first["loc"] if p != "body")
    return _error(400, "bad_request", f"{field}: {first['msg']}" if field else first["msg"])


def _auth(authorization: Optional[str] = Header(None)) -> None:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise IngestError("unauthorized", "missing or invalid bearer token", 401) from exc


class UploadRequest(BaseModel):
    filename: str = Field(..., max_length=255)
    size: int
    origin: Optional[str] = Field(None, max_length=255)


class IngestRequest(BaseModel):
    source: str = Field(..., min_length=1, max_length=2048)
    in_srs: Optional[str] = Field(None, max_length=64)
    out_srs: Optional[str] = Field(None, max_length=64)
    denoise: bool = True
    voxel: Optional[float] = Field(None, gt=0, allow_inf_nan=False)


class ExtractRequest(BaseModel):
    source: str = Field(..., min_length=1, max_length=2048)
    up: Literal["auto", "x", "y", "z"] = "auto"
    pixel_m: float = Field(0.02, ge=0.005, le=0.25)

    @field_validator("up", mode="before")
    @classmethod
    def _lower(cls, v):
        return v.lower() if isinstance(v, str) else v


# ---------------------------------------------------------------- storage

def _safe_name(filename: str) -> str:
    """The base name with unusual characters replaced. Refuses unsupported formats."""
    name = re.sub(r"[^\w.\- ]", "_", os.path.basename(filename.strip()))[-120:].lstrip(".- ")
    ingest_mod.reader_for(name)
    return name


def _source(key: str) -> str:
    return f"gs://{GCS_BUCKET}/{key}" if _bucket is not None else f"local:{key}"


def _stored_key(source: str) -> Optional[str]:
    """The storage key a source names, or None when it is a URL to download."""
    if source.startswith("https://"):
        return None
    prefix = _source("")
    key = source[len(prefix):] if source.startswith(prefix) else ""
    if not KEY.fullmatch(key):
        raise IngestError("bad_source", "source must be an https URL or a value returned by an upload or an ingest.", 400)
    return key


def _fetch_source(source: str, work: str) -> tuple[str, str]:
    """Makes `source` a local file. Returns its path and its file name."""
    key = _stored_key(source)
    if key is None:
        name = _safe_name(unquote(urlsplit(source).path))
        path = os.path.join(work, name)
        download(source, path, max_seconds=JOB_TIMEOUT_SECONDS)
        return path, name
    name = os.path.basename(key)
    if _bucket is None:
        path = FILES_DIR / key
        if not path.is_file():
            raise IngestError("source_not_found", "There is no stored scan with this source.", 404)
        return str(path), name
    path = os.path.join(work, name)
    blob = _bucket.blob(key)
    if not blob.exists():
        raise IngestError("source_not_found", "There is no stored scan with this source.", 404)
    blob.download_to_filename(path)
    return path, name


def _store_result(path: str) -> dict:
    key = f"{PREFIX}/copc/{uuid.uuid4().hex}/cloud.copc.laz"
    if _bucket is None:
        dest = FILES_DIR / key
        dest.parent.mkdir(parents=True)
        # Copied under a hidden name first, so a reader never sees half a file.
        partial = dest.parent / ".partial"
        with open(path, "rb") as src, open(partial, "wb") as out:
            while chunk := src.read(1 << 20):
                out.write(chunk)
        os.replace(partial, dest)
        return {"copc_url": f"{PUBLIC_FILES_BASE}/{key}", "source": _source(key)}
    _bucket.blob(key).upload_from_filename(path, content_type="application/octet-stream")
    return {"copc_url": f"https://storage.googleapis.com/{GCS_BUCKET}/{key}", "source": _source(key)}


# ---------------------------------------------------------------- uploads and files

@app.put("/scans/{filename}", dependencies=[Depends(_auth)])
async def put_scan(filename: str, request: Request) -> dict:
    if _bucket is not None:
        raise IngestError("use_upload_session", "This service stores scans in a bucket. Use POST /upload-session.", 400)
    name = _safe_name(filename)
    folder = FILES_DIR / PREFIX / "uploads" / uuid.uuid4().hex
    folder.mkdir(parents=True)
    partial = folder / ".partial"
    total = 0
    try:
        with open(partial, "wb") as out:
            async for chunk in request.stream():
                total += len(chunk)
                if total > MAX_SOURCE_BYTES:
                    raise IngestError("file_too_large", f"Scans can be up to {MAX_SOURCE_BYTES >> 30} GB.", 413)
                out.write(chunk)
        if not total:
            raise IngestError("empty_file", "The request body is empty.", 400)
        os.replace(partial, folder / name)
    except BaseException:  # a dropped connection must not leave part of a scan behind
        partial.unlink(missing_ok=True)
        folder.rmdir()
        raise
    return {"source": _source(f"{PREFIX}/uploads/{folder.name}/{name}"), "bytes": total}


@app.post("/upload-session", dependencies=[Depends(_auth)])
async def upload_session(req: UploadRequest) -> dict:
    if _bucket is None:
        raise IngestError("no_bucket", "Upload sessions need GCS_BUCKET. Use PUT /scans/{filename}.", 400)
    name = _safe_name(req.filename)
    if not 0 < req.size <= MAX_SOURCE_BYTES:
        raise IngestError("file_too_large", f"size must be between 1 byte and {MAX_SOURCE_BYTES >> 30} GB.", 413)
    key = f"{PREFIX}/uploads/{uuid.uuid4().hex}/{name}"
    try:
        url = await asyncio.to_thread(
            _bucket.blob(key).create_resumable_upload_session,
            content_type="application/octet-stream", size=req.size, origin=req.origin or None)
    except Exception as exc:
        raise IngestError("upload_session_failed", safe_error(exc, context="upload-session"), 500) from exc
    return {"upload_url": url, "source": _source(key)}


@app.get("/files/{key:path}")
async def get_file(key: str, authorization: Optional[str] = Header(None)) -> FileResponse:
    match = KEY.fullmatch(key)
    if not (PUBLIC_RESULTS and match and match[1] == "copc"):
        _auth(authorization)
    if _bucket is not None or not match or not (FILES_DIR / key).is_file():
        raise IngestError("not_found", "There is no such file.", 404)
    return FileResponse(FILES_DIR / key, media_type="application/octet-stream",
                        headers={"cache-control": "private", "x-content-type-options": "nosniff"})


# ---------------------------------------------------------------- jobs

async def _job(name: str, work_fn) -> dict:
    """Runs work_fn(work_dir) in a thread, one slot at a time, and names every failure."""
    async with _slots:
        with tempfile.TemporaryDirectory() as work:
            try:
                return await asyncio.to_thread(work_fn, work)
            except (IngestError, structure_mod.StructureError) as exc:
                exc.message = exc.message.replace(work + "/", "")
                raise
            except UnsafeUrlError as exc:
                raise IngestError("unsafe_url", str(exc), 400) from exc
            except httpx.HTTPError as exc:  # its text holds the URL, which may be signed
                why = f"HTTP {exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError) else type(exc).__name__
                raise IngestError("download_failed", f"The scan could not be downloaded: {why}.", 400) from exc
            except (subprocess.TimeoutExpired, TimeoutError) as exc:
                raise IngestError("timeout", "This took too long. Send a smaller area, or set voxel to thin the cloud.", 504) from exc
            except Exception as exc:
                raise IngestError(f"{name}_failed", safe_error(exc, context=name), 500) from exc


@app.post("/ingest", dependencies=[Depends(_auth)])
async def ingest_route(req: IngestRequest) -> dict:
    started = time.monotonic()

    def work_fn(work: str) -> dict:
        src, name = _fetch_source(req.source, work)
        dst = os.path.join(work, "out.copc.laz")
        info = ingest_mod.ingest(src, dst, name, timeout=JOB_TIMEOUT_SECONDS, in_srs=req.in_srs or None,
                                 out_srs=req.out_srs or None, denoise=req.denoise, voxel=req.voxel)
        return _store_result(dst) | info

    info = await _job("ingest", work_fn)
    info["seconds"] = round(time.monotonic() - started, 1)
    log.info("ingested %d points, %d bytes in %.1fs", info["num_points"], info["bytes"], info["seconds"])
    return info


@app.post("/extract", dependencies=[Depends(_auth)])
async def extract_route(req: ExtractRequest) -> dict:
    def work_fn(work: str) -> dict:
        src, name = _fetch_source(req.source, work)
        # Open3D reads PLY, and planes need far fewer points than a scanner records.
        ply = os.path.join(work, "thin-xyz.ply")
        stages = ingest_mod.ply_stages(src, name, ply, max(0.01, req.pixel_m / 2))
        ingest_mod.run_pipeline(stages, os.path.join(work, "pipeline.json"), timeout=JOB_TIMEOUT_SECONDS)
        return structure_mod.extract(structure_mod.load_points(ply), up=req.up, pixel_m=req.pixel_m)

    return await _job("extract", work_fn)


@app.get("/health")
async def health() -> dict:
    import open3d

    out = await asyncio.to_thread(subprocess.run, ["pdal", "--version"], capture_output=True, text=True)
    version = re.search(r"pdal (\d+\.\d+\.\d+)", out.stdout)
    return {"ok": bool(version), "service": "pointcloud-ingest", "pdal": version[1] if version else None,
            "open3d": open3d.__version__, "storage": "gcs" if GCS_BUCKET else "local"}
