"""USD check service: a USD or USDZ stage in, a usdchecker and Asset Validator report out.

CPU only, stateless: each body is checked in its own process and deleted.

API contract:
  POST /validate        body = the raw .usd/.usda/.usdc/.usdz bytes
    Content-Type: model/vnd.usdz+zip | model/vnd.usd | model/vnd.usda | application/octet-stream
    Authorization: Bearer <API_KEY>
    -> 200 { passed, openusd, usdchecker: {errors, warnings, ...}, asset_validator: {...} }
    -> 400 { detail } when OpenUSD cannot open the bytes, or they name a file outside the upload
    -> 422 { detail } when the stage is too large or too deep to check within the limits
  POST /inspect         same body and auth; -> 200 { openusd, stage, counts, bounds, layers, variant_sets, arcs }
  GET  /health -> { ok, service, openusd }

Environment variables:
  API_KEY                 bearer secret (required)
  MAX_CONCURRENT          checks running at once (default 2)
  CHECK_TIMEOUT_SECONDS   time allowed for one check (default 60)
  CHECK_MEMORY_BYTES      memory allowed for one check (default 4 GiB)
"""

from __future__ import annotations

import asyncio
import logging
import os

from fastapi import FastAPI, Header, HTTPException, Request
from starlette.concurrency import run_in_threadpool

import isolate
from worker_security import require_api_key

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("usd-check")

API_KEY = os.environ["API_KEY"]
MAX_CONCURRENT = max(1, int(os.environ.get("MAX_CONCURRENT", "2")))
MAX_BYTES = 64 * 1024 * 1024

app = FastAPI(title="usd-check-service")
_slots = asyncio.Semaphore(MAX_CONCURRENT)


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


@app.get("/health")
def health() -> dict:
    from pxr import Usd

    return {"ok": True, "service": "usd-check", "openusd": ".".join(str(x) for x in Usd.GetVersion())}


async def _stage_request(request: Request, authorization: str | None, job: str) -> dict:
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as e:
        raise HTTPException(401, str(e))
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BYTES:
            raise HTTPException(413, "stage is larger than 64 MB")
    if not body:
        raise HTTPException(400, "the request body is empty")
    data = bytes(body)
    ext = _extension(data, request.headers.get("content-type", ""))
    async with _slots:
        try:
            return await run_in_threadpool(isolate.run, job, data, ext)
        except isolate.CheckError as e:
            log.info("%s refused: %s", job, e)
            if e.kind == "failed":
                raise HTTPException(500, "The check failed.")
            raise HTTPException(422 if e.kind == "too_complex" else 400, str(e))


@app.post("/validate")
async def validate(request: Request, authorization: str | None = Header(default=None)) -> dict:
    return await _stage_request(request, authorization, "validate")


@app.post("/inspect")
async def inspect(request: Request, authorization: str | None = Header(default=None)) -> dict:
    return await _stage_request(request, authorization, "inspect")
