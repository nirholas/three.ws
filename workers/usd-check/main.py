"""USD check service: a USD or USDZ stage in, a usdchecker and Asset Validator report out.

Backs the Validate panel of the /usd viewer (api/usd/validate.js). CPU only,
stateless: the body is validated in a temp directory and deleted.

API contract:
  POST /validate        body = the raw .usd/.usda/.usdc/.usdz bytes
    Content-Type: model/vnd.usdz+zip | model/vnd.usd | model/vnd.usda | application/octet-stream
    Authorization: Bearer <API_KEY>
    -> 200 { passed, openusd, usdchecker: {errors, warnings, ...}, asset_validator: {...} }
    -> 400 { error } when the bytes are not a stage OpenUSD can open
  POST /inspect         same body and auth; -> 200 { openusd, stage, counts, bounds, layers, variant_sets, arcs }
  GET  /health -> { ok, service, openusd }

Environment variables:
  API_KEY   bearer secret (required)
"""

from __future__ import annotations

import logging
import os
import shutil
import tempfile
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from worker_security import require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("usd-check")

API_KEY = os.environ["API_KEY"]
MAX_BYTES = 64 * 1024 * 1024

app = FastAPI(title="usd-check-service")


def _extension(data: bytes, content_type: str) -> str:
    if data[:4] == b"PK\x03\x04":
        return ".usdz"
    if data[:8] == b"PXR-USDC":
        return ".usdc"
    if data.lstrip()[:7] == b"#usda 1":
        return ".usda"
    if "usdz" in content_type:
        return ".usdz"
    return ".usd"


def _scrub(value, tmp: str):
    """Report text names the temp file the stage was written to; callers see only 'stage'."""
    if isinstance(value, str):
        return value.replace(tmp + "/", "")
    if isinstance(value, list):
        return [_scrub(v, tmp) for v in value]
    if isinstance(value, dict):
        return {k: _scrub(v, tmp) for k, v in value.items()}
    return value


def _with_stage(data: bytes, ext: str, work) -> dict:
    tmp = tempfile.mkdtemp(prefix="usd-check-")
    try:
        path = Path(tmp) / f"stage{ext}"
        path.write_bytes(data)
        return _scrub(work(str(path)), tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _check(data: bytes, ext: str) -> dict:
    from validate import validate_file

    return _with_stage(data, ext, validate_file)


def _inspect(data: bytes, ext: str) -> dict:
    from inspect_stage import inspect_stage

    return _with_stage(data, ext, inspect_stage)


@app.get("/health")
def health() -> dict:
    from pxr import Usd

    return {"ok": True, "service": "usd-check", "openusd": ".".join(str(x) for x in Usd.GetVersion())}


async def _stage_request(request: Request, authorization: str | None, work) -> dict:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as e:
        raise HTTPException(401, str(e))
    declared = int(request.headers.get("content-length") or 0)
    if declared > MAX_BYTES:
        raise HTTPException(413, "stage is larger than 64 MB")
    data = await request.body()
    if not data:
        raise HTTPException(400, "the request body is empty")
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "stage is larger than 64 MB")
    ext = _extension(data, request.headers.get("content-type", ""))
    try:
        return await run_in_threadpool(work, data, ext)
    except Exception as e:
        raise HTTPException(400, "OpenUSD could not open this stage: " + safe_error(e, context="stage"))


@app.post("/validate")
async def validate(request: Request, authorization: str | None = Header(default=None)) -> dict:
    return await _stage_request(request, authorization, _check)


@app.post("/inspect")
async def inspect(request: Request, authorization: str | None = Header(default=None)) -> dict:
    return await _stage_request(request, authorization, _inspect)
