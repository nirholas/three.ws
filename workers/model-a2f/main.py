"""Audio2Face-3D service: speech in, ARKit face animation weights out.

Runs NVIDIA's Audio2Face-3D v2.3.1 James model on a local GPU, through the
open Audio2Face-3D SDK and TensorRT.

API contract:
  POST /animate
    Authorization: Bearer <API_KEY>
    body  {"audio": base64 16-bit little-endian mono PCM, "sampleRateHz": 16000,
           "emotion": {"joy": 0.4, ...} | null}
    200   {"ok": true, "fps": 30, "blendShapeNames": [...], "frames": [{"t", "w"}], ...}
    else  {"ok": false, "error": code, "message": text}
  GET  /health    200 once the engine is loaded, 503 before and when it cannot be
                  restarted. Needs no key.

The model loads on a background thread, so the port opens at once. A request
that arrives while it loads waits for it. Settings are listed in README.md.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import json
import logging
import os
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

import numpy as np
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ValidationError
from starlette.concurrency import run_in_threadpool

import engine_cache
from native_proc import NativeDied, NativeError, NativeServer
from worker_security import require_api_key

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("a2f")

SAMPLE_RATE_HZ = 16000
MIN_SAMPLES = SAMPLE_RATE_HZ // 10
MODEL_ID = "audio2face-3d-v2.3.1-james"
# a2f_serve.cpp refuses longer clips (kMaxSamples).
NATIVE_MAX_SECONDS = 120.0

# Stripped, because a key read from a file often ends in a newline.
API_KEY = os.environ.get("API_KEY", "").strip()
if not API_KEY:
    raise SystemExit("API_KEY is not set: set it to the key callers must send")
WEIGHTS_DIR = Path(os.environ.get("A2F_WEIGHTS_DIR", "/weights"))
CACHE_DIR = Path(os.environ.get("A2F_ENGINE_CACHE_DIR", "/engines"))
RUN_DIR = Path(os.environ.get("A2F_RUN_DIR", "/tmp/a2f-run"))
SERVE_BIN = os.environ.get("A2F_SERVE_BIN", "/opt/a2f/bin/a2f-serve")
MAX_SECONDS = min(NATIVE_MAX_SECONDS, float(os.environ.get("A2F_MAX_SECONDS", "60")))
MAX_PENDING = max(1, int(os.environ.get("A2F_MAX_PENDING", "8")))
ENGINE_WAIT_S = float(os.environ.get("A2F_ENGINE_WAIT_S", "900"))
INFERENCE_TIMEOUT_S = float(os.environ.get("A2F_INFERENCE_TIMEOUT_S", "120"))
UPLOAD_TIMEOUT_S = 60.0
# The longest clip as base64, plus room for the other fields. Twice the base64,
# because some JSON writers send every "/" as "\/".
MAX_BODY_BYTES = 2 * int(MAX_SECONDS * SAMPLE_RATE_HZ * 2 * 4 / 3) + 64 * 1024


def explicit_emotions(weights_dir: Path) -> list[str]:
    """The network's emotion input order, from the model's own network_info.json."""
    try:
        info = json.loads((weights_dir / "network_info.json").read_text())
        return [str(n) for n in info["params"]["explicit_emotions"]]
    except (OSError, KeyError, ValueError) as exc:
        log.warning("network_info.json unreadable (%s); emotion input disabled", exc)
        return []


def emotion_vector(emotion: Optional[dict], order: list[str], size: int) -> list[float]:
    """Map {"joy": 0.4} onto the network's emotion slots. Unknown names and
    values that are not numbers are ignored."""
    vec = [0.0] * size
    for i, name in enumerate(order[:size]):
        v = (emotion or {}).get(name)
        if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v:
            # Clamp before float(): a huge JSON integer does not fit in one.
            vec[i] = float(max(0, min(1, v)))
    return vec


def decode_audio(b64: str) -> np.ndarray:
    """base64 s16le mono -> float32 in -1..1."""
    try:
        raw = base64.b64decode(b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("audio is not valid base64") from exc
    if len(raw) % 2:
        raise ValueError("audio byte length is odd; expected 16-bit samples")
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


RESTART_FAILED = "the model stopped and could not be started again; see the service log"


def boot_failure_message(exc: BaseException) -> str:
    """What callers may see. Paths and trtexec output stay in the log."""
    if isinstance(exc, engine_cache.WeightsMissing):
        reason = "the model files are missing"
    elif isinstance(exc, engine_cache.EngineBuildFailed):
        reason = "the TensorRT engine could not be built"
    else:
        reason = "the model could not be loaded"
    return f"{reason}; see the service log"


class RestartFailed(Exception):
    """The native process is gone and a new one did not start."""


class Runtime:
    """Boot state and the native process, shared by every request."""

    def __init__(self) -> None:
        self.started_at = time.time()
        self.ready = threading.Event()
        self.phase = "starting"
        self.error: Optional[str] = None
        self.restart_failed = False  # the last restart; the next request tries again
        self.engine: Optional[engine_cache.EngineState] = None
        self.native: Optional[NativeServer] = None
        self.emotions: list[str] = []
        self.requests = 0
        self.pending = 0  # touched only on the event loop
        self._count_lock = threading.Lock()
        self._restart_lock = threading.Lock()

    def _load(self, force_build: bool = False) -> None:
        self.phase = "engine"
        self.engine = engine_cache.prepare(WEIGHTS_DIR, CACHE_DIR, RUN_DIR, force_build=force_build)
        self.phase = "loading"
        self.native = NativeServer(SERVE_BIN, str(self.engine.model_json), INFERENCE_TIMEOUT_S)
        self.native.start()

    def boot(self) -> None:
        try:
            self.emotions = explicit_emotions(WEIGHTS_DIR)
            try:
                self._load()
            except NativeError as exc:
                if self.engine.source != "cache":
                    raise
                # A cached engine can be corrupt, or built under a driver the
                # key does not capture. Rebuild it and replace the bad entry.
                log.warning("cached engine failed to load (%s); rebuilding", exc)
                self._load(force_build=True)
            self.phase = "ready"
            log.info(
                "ready: gpu=%s trt=%s engine=%s (%s) poses=%d",
                self.engine.gpu,
                self.engine.tensorrt,
                self.engine.key,
                self.engine.source,
                len(self.native.info.pose_names),
            )
        except Exception as exc:  # noqa: BLE001 - reported on /health and to every request
            self.error = boot_failure_message(exc)
            self.phase = "failed"
            log.exception("boot failed")
        finally:
            self.ready.set()

    def next_request(self) -> int:
        with self._count_lock:
            self.requests += 1
            return self.requests

    def restart_native(self, died) -> None:
        """Restart the native process that `died` named, once.

        Several queued requests can see the same death; only the first restarts,
        the others find a new process already running and use it.
        """
        with self._restart_lock:
            if self.native.proc is died or not self.native.alive():
                log.warning("native process exited; restarting")
                try:
                    self.native.start()
                except (NativeError, OSError) as exc:
                    self.restart_failed = True
                    raise RestartFailed(str(exc)) from exc
                self.restart_failed = False


rt = Runtime()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    threading.Thread(target=rt.boot, name="a2f-boot", daemon=True).start()
    yield
    if rt.native is not None:
        rt.native.kill()


app = FastAPI(title="audio2face-service", lifespan=lifespan)


# async, so requests waiting in the thread pool cannot hold it up.
@app.get("/health")
async def health() -> JSONResponse:
    ok = rt.phase == "ready" and not rt.restart_failed
    body = {
        "ok": ok,
        "phase": "failed" if rt.restart_failed else rt.phase,
        "model": MODEL_ID,
        "gpu": rt.engine.gpu if rt.engine else None,
        "tensorrt": rt.engine.tensorrt if rt.engine else None,
        "engine": rt.engine.public() if rt.engine else None,
        "error": RESTART_FAILED if rt.restart_failed else rt.error,
        "instance": {"requests": rt.requests, "uptimeSec": int(time.time() - rt.started_at)},
    }
    return JSONResponse(body, status_code=200 if ok else 503)


class AnimateBody(BaseModel):
    audio: str
    sampleRateHz: int = SAMPLE_RATE_HZ
    emotion: Optional[dict[str, Any]] = None


def _fail(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"ok": False, "error": code, "message": message}, status_code=status)


def _too_long() -> JSONResponse:
    return _fail(413, "audio_too_long", f"send at most {MAX_SECONDS:g} s per request")


async def _read_body(request: Request) -> Optional[bytes]:
    """The body, or None once it is larger than any clip we accept."""
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            return None
    return bytes(body)


@app.post("/animate")
async def animate(request: Request, authorization: Optional[str] = Header(default=None)):
    # The key is checked before the body is read, so strangers cannot fill memory.
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    if rt.pending >= MAX_PENDING:
        return _fail(503, "busy", "too many requests are waiting; try again soon")
    rt.pending += 1
    try:
        try:
            raw = await asyncio.wait_for(_read_body(request), UPLOAD_TIMEOUT_S)
        except asyncio.TimeoutError:
            return _fail(408, "upload_timeout", f"the request body took over {UPLOAD_TIMEOUT_S:g} s")
        if raw is None:
            return _too_long()
        return await run_in_threadpool(_animate, raw)
    finally:
        rt.pending -= 1


def _infer(samples: np.ndarray, emotion: list[float]):
    proc = rt.native.proc
    try:
        return rt.native.animate(samples, emotion)
    except NativeDied as exc:
        # One restart and retry: a crash costs this request a reload, not an error.
        log.warning("native process failed: %s", exc)
        rt.restart_native(proc)
        return rt.native.animate(samples, emotion)


def _animate(raw: bytes):
    t0 = time.monotonic()
    try:
        body = AnimateBody.model_validate_json(raw)
    except ValidationError:
        return _fail(400, "bad_request", "send a JSON object with audio, sampleRateHz and emotion")
    if body.sampleRateHz != SAMPLE_RATE_HZ:
        return _fail(400, "bad_sample_rate", f"audio must be {SAMPLE_RATE_HZ} Hz 16-bit mono PCM")
    try:
        samples = decode_audio(body.audio)
    except ValueError as exc:
        return _fail(400, "bad_audio", str(exc))
    if samples.size < MIN_SAMPLES:
        return _fail(400, "audio_too_short", "send at least 0.1 s of speech")
    if samples.size > MAX_SECONDS * SAMPLE_RATE_HZ:
        return _too_long()

    if not rt.ready.wait(ENGINE_WAIT_S):
        return _fail(503, "engine_starting", f"the model is still loading after {ENGINE_WAIT_S:g} s")
    waited_ms = int((time.monotonic() - t0) * 1000)
    if rt.phase != "ready":
        return _fail(503, "engine_unavailable", rt.error or rt.phase)

    count = rt.next_request()
    info = rt.native.info
    try:
        result = _infer(samples, emotion_vector(body.emotion, rt.emotions, info.emotion_size))
        if not np.isfinite(result.weights).all():
            raise NativeError("the model returned weights that are not numbers")
    except RestartFailed:
        log.exception("restart failed")
        return _fail(503, "engine_unavailable", RESTART_FAILED)
    except (NativeError, OSError):
        log.exception("inference failed")
        return _fail(502, "inference_failed", "the model could not process this clip; see the service log")

    weights = np.clip(result.weights, 0.0, 1.0)
    frames = [
        {"t": round(float(ts) / info.sampling_rate, 4), "w": [round(float(v), 4) for v in row]}
        for ts, row in zip(result.timestamps, weights)
    ]
    return JSONResponse({
        "ok": True,
        "fps": info.fps,
        "blendShapeNames": info.pose_names,
        "frames": frames,
        "durationSec": round(samples.size / SAMPLE_RATE_HZ, 4),
        "model": MODEL_ID,
        "gpu": rt.engine.gpu,
        "tensorrt": rt.engine.tensorrt,
        "engine": rt.engine.public(),
        "timings": {
            "inferenceMs": round(result.inference_ms, 1),
            "totalMs": int((time.monotonic() - t0) * 1000),
            "waitedForEngineMs": waited_ms,
        },
        "instance": {"requests": count, "uptimeSec": int(time.time() - rt.started_at)},
    })
