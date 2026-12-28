"""
Slicer worker: a print plate in, G-code for one named printer out.

  POST /slice?printer=<id>&material=pla|petg&supports=1   body: a binary STL, mm
    -> 200  the G-code, with the report as JSON in the x-slice-report header
    -> 4xx/5xx  { error: { kind, message } }
         kind: request | fit | thin | timeout | slicer | unsafe | busy
  GET  /health -> { ok, printers, materials, max_concurrent }

It runs an unmodified OrcaSlicer (AGPL-3.0, https://github.com/OrcaSlicer/OrcaSlicer)
as a separate program and reads every file back before handing it over
(gcode_check.py). It holds no credentials and needs no network.

Environment: API_KEY (required), MAX_CONCURRENT (2), SLICE_TIMEOUT_S (75).
"""

import json
import logging
import os
import threading

from fastapi import FastAPI, Header, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response

from gcode_check import UnsafeGcode
from slicing import MATERIALS, SliceError, printers, slice_plate
from worker_security import require_api_key, safe_error

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("slicer")

API_KEY = os.environ.get("API_KEY", "")
MAX_CONCURRENT = max(1, int(os.environ.get("MAX_CONCURRENT", "2")))
MAX_STL_BYTES = 84 + 50 * 1_000_000
STATUS = {"request": 400, "fit": 422, "thin": 422, "timeout": 422, "slicer": 422, "unsafe": 422, "busy": 503}

slots = threading.BoundedSemaphore(MAX_CONCURRENT)
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def problem(kind, message, status=None):
    return JSONResponse({"error": {"kind": kind, "message": message}}, status_code=status or STATUS[kind])


@app.get("/health")
def health():
    return {"ok": True, "printers": list(printers()), "materials": list(MATERIALS), "max_concurrent": MAX_CONCURRENT}


async def read_body(request):
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_STL_BYTES:
            return None
        chunks.append(chunk)
    return b"".join(chunks)


@app.post("/slice")
async def slice_endpoint(request: Request, printer: str, material: str = "pla", supports: bool = True, authorization: str = Header(None)):
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError:
        return problem("request", "Unauthorized.", 401)
    if not slots.acquire(blocking=False):
        return problem("busy", "The slicer is busy. Try again in a moment.")
    try:
        stl = await read_body(request)
        if stl is None:
            return problem("request", "The plate is too large.", 413)
        gcode, report = await run_in_threadpool(slice_plate, stl, printer, material, supports)
    except SliceError as exc:
        if exc.detail:
            log.warning("%s on %s: %s", exc.kind, printer, exc.detail)
        return problem(exc.kind, str(exc))
    except UnsafeGcode as exc:
        log.error("refused a file for %s: %s", printer, exc)
        return problem("unsafe", "The sliced file did not pass our safety check, so it was not sent. Open the plate in a slicer instead.")
    except Exception as exc:  # noqa: BLE001 - the caller gets a reference, the log the rest
        return problem("slicer", safe_error(exc, context="slice"), 500)
    finally:
        slots.release()
    log.info("sliced for %s %s: %s", printer, material, report)
    return Response(gcode, media_type="text/x.gcode", headers={"x-slice-report": json.dumps(report)})
