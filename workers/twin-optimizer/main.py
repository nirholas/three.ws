"""
three.ws twin-optimizer worker: layout optimisation (OR-Tools CP-SAT) and
shift simulation (SimPy) for the factory twin at /twin/new.

  POST /optimize   { problem, time_limit? }  -> { ok, assign, cost, optimal, bound, engine, ms }
  POST /simulate   { stations, shift_seconds?, bucket_seconds? } -> see solver.simulate
  GET  /health     -> { ok, ortools, simpy }

Auth: Authorization: Bearer <API_KEY> on the POST routes. CPU only.

Env: API_KEY (required), MAX_CONCURRENT (default 2), MAX_TIME_LIMIT (seconds, default 20).
"""

from __future__ import annotations

import asyncio
import logging
import os
from importlib.metadata import version
from typing import Optional

from fastapi import FastAPI, Header, Request
from fastapi.responses import JSONResponse

from solver import optimize, simulate
from worker_security import require_api_key

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("twin-optimizer")

API_KEY = os.environ["API_KEY"]
MAX_CONCURRENT = max(1, int(os.environ.get("MAX_CONCURRENT", "2")))
MAX_TIME_LIMIT = float(os.environ.get("MAX_TIME_LIMIT", "20"))
MAX_ITEMS = 200
MAX_SLOTS = 600
MAX_STATIONS = 60
MAX_BODY = 4 * 1024 * 1024

app = FastAPI(title="three.ws twin optimizer", docs_url=None, redoc_url=None, openapi_url=None)
_slots = asyncio.Semaphore(MAX_CONCURRENT)


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"ok": False, "error": code, "message": message}, status_code=status)


def _check_problem(p: dict) -> Optional[str]:
    if not isinstance(p, dict):
        return "problem must be an object"
    slots, items = p.get("slots"), p.get("items")
    if not isinstance(slots, list) or not isinstance(items, list) or not items:
        return "problem needs slots and items"
    if len(items) > MAX_ITEMS or len(slots) > MAX_SLOTS:
        return f"at most {MAX_ITEMS} machines and {MAX_SLOTS} slots"
    try:
        for s in slots:
            float(s["x"]), float(s["z"])
        float(p["depot"]["x"]), float(p["depot"]["z"])
        for it in items:
            float(it["depotWeight"])
            if any(not isinstance(a, int) or a < 0 or a >= len(slots) for a in it["allowed"]):
                return "allowed slots out of range"
        for a, b, w in p["edges"]:
            if not (0 <= int(a) < len(items) and 0 <= int(b) < len(items)):
                return "edge out of range"
            float(w)
        for i, x, z, w in p.get("anchors", []):
            if not 0 <= int(i) < len(items):
                return "anchor out of range"
            float(x), float(z), float(w)
    except (KeyError, TypeError, ValueError):
        return "malformed problem"
    return None


async def _json(request: Request, authorization: Optional[str]):
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError:
        return None, _error(401, "unauthorized", "missing or invalid bearer token")
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_BODY:
        return None, _error(413, "too_large", "request body is too large")
    try:
        body = await request.json()
    except ValueError:
        return None, _error(400, "bad_json", "send a JSON body")
    return body, None


@app.post("/optimize")
async def post_optimize(request: Request, authorization: Optional[str] = Header(default=None)):
    body, err = await _json(request, authorization)
    if err:
        return err
    problem = body.get("problem") if isinstance(body, dict) else None
    bad = _check_problem(problem)
    if bad:
        return _error(400, "bad_problem", bad)
    limit = min(MAX_TIME_LIMIT, max(1.0, float(body.get("time_limit", 10))))
    async with _slots:
        result = await asyncio.to_thread(optimize, problem, limit)
    return JSONResponse(result, status_code=200 if result.get("ok") else 422)


@app.post("/simulate")
async def post_simulate(request: Request, authorization: Optional[str] = Header(default=None)):
    body, err = await _json(request, authorization)
    if err:
        return err
    stations = body.get("stations") if isinstance(body, dict) else None
    if not isinstance(stations, list) or not stations or len(stations) > MAX_STATIONS:
        return _error(400, "bad_stations", f"send 1 to {MAX_STATIONS} stations")
    try:
        for s in stations:
            if not (float(s["cycle"]) > 0 and int(s["quantity"]) >= 1) or not str(s["id"]):
                raise ValueError
    except (KeyError, TypeError, ValueError):
        return _error(400, "bad_stations", "each station needs id, cycle > 0 and quantity >= 1")
    shift = min(24 * 3600.0, max(60.0, float(body.get("shift_seconds", 8 * 3600))))
    bucket = min(shift, max(10.0, float(body.get("bucket_seconds", 300))))
    async with _slots:
        result = await asyncio.to_thread(simulate, stations, shift, bucket)
    return JSONResponse(result, status_code=200 if result.get("ok") else 422)


@app.get("/health")
async def health():
    return {"ok": True, "service": "twin-optimizer", "ortools": version("ortools"), "simpy": version("simpy")}
