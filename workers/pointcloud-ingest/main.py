"""
three.ws point cloud ingest worker: scanner formats to COPC, and rooms to wall rasters.

  POST /upload-session   { filename, size, origin? }
      -> { upload_url, gs_uri }       a GCS resumable upload session; the browser PUTs
                                      the scan to upload_url in chunks and can resume.
  POST /ingest           { source, in_srs?, out_srs?, denoise?, voxel? }
      -> { copc_url, gs_uri, num_points, bounds, srs, bytes, seconds }
      source is an https URL (SSRF-checked) or a gs:// URI in this worker's bucket.
  POST /extract          { source, up?, pixel_m? }
      -> { up_axis, floor, ceiling, ceiling_height_m, wall_planes[], raster{} }
  GET  /health           -> { ok, pdal, open3d }

Bearer auth on every POST (Authorization: Bearer $API_KEY).

Env:
  API_KEY       shared bearer secret (required; the API sends GCP_RECONSTRUCTION_KEY)
  GCS_BUCKET    bucket for uploads and COPC output (required)
  MAX_CONCURRENT  jobs at once per instance (default 1; PDAL is memory hungry)
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import subprocess
import tempfile
import time
import uuid
from typing import Optional

from fastapi import FastAPI, Header, Request
from fastapi.responses import JSONResponse

import ingest as ingest_mod
import structure as structure_mod
from fetch import download
from worker_security import UnsafeUrlError, require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("pointcloud-ingest")

API_KEY = os.environ["API_KEY"]
GCS_BUCKET = os.environ.get("GCS_BUCKET", "")
MAX_CONCURRENT = max(1, int(os.environ.get("MAX_CONCURRENT", "1")))
MAX_UPLOAD_BYTES = 8 * 1024 * 1024 * 1024
PREFIX = "pointclouds"

app = FastAPI(title="three.ws pointcloud ingest", docs_url=None, redoc_url=None, openapi_url=None)
_slots = asyncio.Semaphore(MAX_CONCURRENT)
_client = None


def _bucket():
    global _client
    from google.cloud import storage

    if not GCS_BUCKET:
        raise ingest_mod.IngestError("storage_unconfigured", "GCS_BUCKET is not set on this worker.", 503)
    if _client is None:
        _client = storage.Client()
    return _client.bucket(GCS_BUCKET)


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": code, "message": message}, status_code=status)


def _auth(authorization: Optional[str]) -> Optional[JSONResponse]:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError:
        return _error(401, "unauthorized", "missing or invalid bearer token")
    return None


def _resolve_source(source: str, workdir: str, filename_hint: str = "") -> tuple[str, str]:
    """Bring `source` to a local file; returns (path, original file name)."""
    if source.startswith("gs://"):
        bucket_name, _, key = source[5:].partition("/")
        if bucket_name != GCS_BUCKET or not key.startswith(PREFIX + "/") or ".." in key:
            raise ingest_mod.IngestError("source_not_allowed", f"gs:// sources must be inside gs://{GCS_BUCKET}/{PREFIX}/.", 400)
        name = os.path.basename(key)
        path = os.path.join(workdir, "src-" + name)
        _bucket().blob(key).download_to_filename(path)
        return path, name
    name = os.path.basename(source.split("?", 1)[0]) or filename_hint
    path = os.path.join(workdir, "src-" + (name or "scan"))
    download(source, path)
    return path, name


def _public_url(key: str) -> str:
    return f"https://storage.googleapis.com/{GCS_BUCKET}/{key}"


@app.post("/upload-session")
async def upload_session(body: dict, authorization: Optional[str] = Header(default=None)):
    if (denied := _auth(authorization)):
        return denied
    filename = os.path.basename(str(body.get("filename", ""))).strip()
    size = int(body.get("size") or 0)
    try:
        ingest_mod.reader_for(filename)
    except ingest_mod.IngestError as exc:
        return _error(exc.status, exc.code, exc.message)
    if size <= 0 or size > MAX_UPLOAD_BYTES:
        return _error(413, "file_too_large", f"Scans can be up to {MAX_UPLOAD_BYTES // (1 << 30)} GB.")
    origin = str(body.get("origin") or "").strip() or None
    try:
        key = f"{PREFIX}/uploads/{uuid.uuid4().hex}/{filename}"
        url = await asyncio.to_thread(
            _bucket().blob(key).create_resumable_upload_session,
            content_type="application/octet-stream",
            size=size,
            origin=origin,
        )
    except ingest_mod.IngestError as exc:
        return _error(exc.status, exc.code, exc.message)
    except Exception as exc:
        return _error(500, "upload_session_failed", safe_error(exc, context="upload-session"))
    return {"upload_url": url, "gs_uri": f"gs://{GCS_BUCKET}/{key}"}


@app.post("/ingest")
async def ingest_route(body: dict, authorization: Optional[str] = Header(default=None)):
    if (denied := _auth(authorization)):
        return denied
    source = str(body.get("source", "")).strip()
    if not source:
        return _error(400, "missing_source", "Send source: an https URL or a gs:// URI.")
    opts = {
        "in_srs": body.get("in_srs") or None,
        "out_srs": body.get("out_srs") or None,
        "denoise": bool(body.get("denoise", True)),
        "voxel": float(body["voxel"]) if body.get("voxel") else None,
    }
    started = time.time()
    async with _slots:
        with tempfile.TemporaryDirectory() as work:
            try:
                src, name = await asyncio.to_thread(_resolve_source, source, work)
                job = hashlib.sha256((source + str(started)).encode()).hexdigest()[:16]
                dst = os.path.join(work, "out.copc.laz")
                info = await asyncio.to_thread(ingest_mod.ingest, src, dst, name, **opts)
                key = f"{PREFIX}/copc/{job}/cloud.copc.laz"
                blob = _bucket().blob(key)
                await asyncio.to_thread(blob.upload_from_filename, dst, content_type="application/octet-stream")
            except ingest_mod.IngestError as exc:
                return _error(exc.status, exc.code, exc.message)
            except UnsafeUrlError as exc:
                return _error(400, "unsafe_url", str(exc))
            except subprocess.TimeoutExpired:
                return _error(504, "timeout", "Ingest took too long. Send a smaller area or set voxel to thin the cloud.")
            except Exception as exc:
                return _error(500, "ingest_failed", safe_error(exc, context="ingest"))
    info.update({"copc_url": _public_url(key), "gs_uri": f"gs://{GCS_BUCKET}/{key}", "seconds": round(time.time() - started, 1)})
    log.info("ingested %s points=%d bytes=%d in %.1fs", name, info["num_points"], info["bytes"], info["seconds"])
    return info


def _to_ply(src: str, name: str, dst: str, cell: float) -> None:
    """Voxel-thin any supported scan to an XYZ PLY that Open3D reads."""
    reader = ingest_mod.reader_for(name)
    stages = [
        {"type": reader, "filename": src},
        {"type": "filters.voxeldownsize", "cell": cell, "mode": "center"},
        {"type": "writers.ply", "filename": dst, "storage_mode": "little endian", "dims": "X,Y,Z", "precision": 6},
    ]
    import json

    pipe = dst + ".json"
    with open(pipe, "w") as f:
        json.dump({"pipeline": stages}, f)
    ingest_mod.run_pdal(["pipeline", pipe], timeout=900)


@app.post("/extract")
async def extract_route(body: dict, authorization: Optional[str] = Header(default=None)):
    if (denied := _auth(authorization)):
        return denied
    source = str(body.get("source", "")).strip()
    if not source:
        return _error(400, "missing_source", "Send source: an https URL or a gs:// URI.")
    up = str(body.get("up", "auto")).lower()
    pixel_m = float(body.get("pixel_m") or 0.02)
    if not (0.005 <= pixel_m <= 0.25):
        return _error(400, "bad_pixel_m", "pixel_m must be between 0.005 and 0.25 metres.")
    async with _slots:
        with tempfile.TemporaryDirectory() as work:
            try:
                src, name = await asyncio.to_thread(_resolve_source, source, work)
                ply = os.path.join(work, "thin.ply")
                await asyncio.to_thread(_to_ply, src, name, ply, max(0.01, pixel_m / 2))
                pts = await asyncio.to_thread(structure_mod.load_points, ply)
                result = await asyncio.to_thread(structure_mod.extract, pts, up=up, pixel_m=pixel_m)
            except (ingest_mod.IngestError, structure_mod.StructureError) as exc:
                return _error(exc.status, exc.code, exc.message)
            except UnsafeUrlError as exc:
                return _error(400, "unsafe_url", str(exc))
            except Exception as exc:
                return _error(500, "extract_failed", safe_error(exc, context="extract"))
    return result


@app.get("/health")
async def health():
    pdal = subprocess.run(["pdal", "--version"], capture_output=True, text=True).stdout.split("\n")[1:2]
    import open3d

    return {"ok": True, "pdal": (pdal[0] if pdal else "").strip(), "open3d": open3d.__version__, "bucket": bool(GCS_BUCKET)}
