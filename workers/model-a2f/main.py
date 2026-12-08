"""Self-hosted Audio2Face-3D worker (three.ws).

Speech in, ARKit blendshape weights out, on our own Cloud Run GPU. The network
is NVIDIA's Audio2Face-3D v2.3.1 James regression model, run by the open
Audio2Face-3D SDK (MIT) through TensorRT. /api/a2f calls this when the hosted
NVIDIA function fails (api/_lib/a2f-selfhost.js); the browser gets the same
track shape either way.

Routes
  GET  /health   unauthenticated. 200 once the engine is loaded, 503 before.
  POST /animate  Bearer API_KEY.
       body  {"audio": base64 s16le mono, "sampleRateHz": 16000,
              "emotion": {"joy": 0.4, ...} | null}
       200   {"ok": true, "fps": 30, "blendShapeNames": [...], "frames": [{"t", "w"}],
              "durationSec", "model", "gpu", "tensorrt",
              "engine": {"key", "source", "buildMs", "cacheWrite"},
              "timings": {"inferenceMs", "totalMs", "waitedForEngineMs"},
              "instance": {"requests", "uptimeSec"}}

Boot happens on a background thread so the port binds immediately; a request
that lands during boot waits for the engine (a cache miss means a trtexec
build) instead of failing.
"""

from __future__ import annotations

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
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

import engine_cache
from native_proc import NativeDied, NativeError, NativeServer
from worker_security import require_api_key

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("a2f")

API_KEY = os.environ.get("API_KEY", "")
WEIGHTS_DIR = Path(os.environ.get("A2F_WEIGHTS_DIR", "/weights/audio2face-3d/james-v2.3.1"))
CACHE_DIR = Path(os.environ.get("A2F_ENGINE_CACHE_DIR", "/weights/audio2face-3d/engines"))
RUN_DIR = Path(os.environ.get("A2F_RUN_DIR", "/tmp/a2f-run"))
SERVE_BIN = os.environ.get("A2F_SERVE_BIN", "/opt/a2f/bin/a2f-serve")
MAX_SECONDS = float(os.environ.get("A2F_MAX_SECONDS", "60"))
# A request arriving on a cold instance waits this long for boot (weights
# mount, engine copy or build, bundle load) before it is answered 503.
ENGINE_WAIT_S = float(os.environ.get("A2F_ENGINE_WAIT_S", "900"))

SAMPLE_RATE_HZ = 16000
MIN_SAMPLES = SAMPLE_RATE_HZ // 10  # 0.1 s: shorter than one network window yields no frames
MODEL_ID = "audio2face-3d-v2.3.1-james"


def explicit_emotions(weights_dir: Path) -> list[str]:
    """The network's emotion input order, from the model's own network_info.json."""
    try:
        info = json.loads((weights_dir / "network_info.json").read_text())
        return [str(n) for n in info["params"]["explicit_emotions"]]
    except (OSError, KeyError, ValueError) as exc:
        log.warning("network_info.json unreadable (%s); emotion input disabled", exc)
        return []


def emotion_vector(emotion: Optional[dict], order: list[str], size: int) -> list[float]:
    """Map {"joy": 0.4} onto the network's emotion slots. Unknown names are ignored."""
    vec = [0.0] * size
    if not emotion:
        return vec
    for i, name in enumerate(order[:size]):
        try:
            v = float(emotion.get(name, 0) or 0)
        except (TypeError, ValueError):
            continue
        if v == v:  # not NaN
            vec[i] = max(0.0, min(1.0, v))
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


class Runtime:
    """Boot state and the native process, shared by every request."""

    def __init__(self) -> None:
        self.started_at = time.time()
        self.ready = threading.Event()
        self.phase = "starting"
        self.error: Optional[str] = None
        self.engine: Optional[engine_cache.EngineState] = None
        self.native: Optional[NativeServer] = None
        self.emotions: list[str] = []
        self.requests = 0
        self._count_lock = threading.Lock()
        self._restart_lock = threading.Lock()

    def boot(self) -> None:
        try:
            self.emotions = explicit_emotions(WEIGHTS_DIR)
            self.phase = "engine"
            self.engine = engine_cache.prepare(WEIGHTS_DIR, CACHE_DIR, RUN_DIR)
            self.phase = "loading"
            self.native = NativeServer(SERVE_BIN, str(self.engine.model_json))
            try:
                self.native.start()
            except NativeError as exc:
                if self.engine.source != "bucket":
                    raise
                # A cached engine that will not deserialise (corrupt upload, or
                # a driver the key did not capture) is rebuilt here and the bad
                # cache entry replaced. The request waits; it does not fail.
                log.warning("cached engine failed to load (%s); rebuilding", exc)
                self.phase = "engine"
                try:
                    self.engine = engine_cache.prepare(WEIGHTS_DIR, CACHE_DIR, RUN_DIR, force_build=True)
                    self.engine.notes.append(f"cached engine rejected: {exc}")
                    self.phase = "loading"
                    self.native = NativeServer(SERVE_BIN, str(self.engine.model_json))
                    self.native.start()
                except Exception as again:
                    raise RuntimeError(f"cached engine rejected ({exc}); rebuild failed too ({again})") from again
            self.phase = "ready"
            log.info(
                "ready: gpu=%s trt=%s engine=%s (%s) poses=%d",
                self.engine.gpu,
                self.engine.tensorrt,
                self.engine.key,
                self.engine.source,
                len(self.native.info.pose_names),
            )
        except Exception as exc:  # noqa: BLE001 - surfaced on /health and to every request
            self.phase = "failed"
            self.error = f"{type(exc).__name__}: {exc}"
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
            if self.native is not None and (self.native.proc is died or not self.native.alive()):
                log.warning("native process exited; restarting")
                self.native.start()


rt = Runtime()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    threading.Thread(target=rt.boot, name="a2f-boot", daemon=True).start()
    yield
    if rt.native is not None:
        rt.native.stop()


app = FastAPI(title="three.ws Audio2Face-3D worker", lifespan=lifespan)


def _health_body() -> dict[str, Any]:
    return {
        "ok": rt.phase == "ready",
        "phase": rt.phase,
        "model": MODEL_ID,
        "gpu": rt.engine.gpu if rt.engine else None,
        "tensorrt": rt.engine.tensorrt if rt.engine else None,
        "engine": rt.engine.public() if rt.engine else None,
        "error": rt.error,
        "instance": {"requests": rt.requests, "uptimeSec": int(time.time() - rt.started_at)},
    }


@app.get("/")
@app.get("/health")
def health() -> JSONResponse:
    return JSONResponse(_health_body(), status_code=200 if rt.phase == "ready" else 503)


class AnimateBody(BaseModel):
    audio: str
    sampleRateHz: int = SAMPLE_RATE_HZ
    emotion: Optional[dict] = None


def _fail(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"ok": False, "error": code, "message": message}, status_code=status)


@app.post("/animate")
def animate(body: AnimateBody, authorization: Optional[str] = Header(default=None)):
    try:
        require_api_key(authorization, API_KEY)
    except PermissionError:
        raise HTTPException(status_code=401, detail="unauthorized")

    t0 = time.monotonic()
    if body.sampleRateHz != SAMPLE_RATE_HZ:
        return _fail(400, "bad_sample_rate", f"audio must be {SAMPLE_RATE_HZ} Hz mono s16le")
    try:
        samples = decode_audio(body.audio)
    except ValueError as exc:
        return _fail(400, "bad_audio", str(exc))
    if samples.size < MIN_SAMPLES:
        return _fail(400, "audio_too_short", "send at least 0.1 s of speech")
    if samples.size > MAX_SECONDS * SAMPLE_RATE_HZ:
        return _fail(413, "audio_too_long", f"send at most {MAX_SECONDS:g} s per request")

    if not rt.ready.wait(ENGINE_WAIT_S):
        return _fail(503, "engine_starting", f"engine still {rt.phase} after {ENGINE_WAIT_S:g} s")
    waited_ms = int((time.monotonic() - t0) * 1000)
    if rt.phase != "ready" or rt.native is None:
        return _fail(503, "engine_unavailable", rt.error or rt.phase)

    count = rt.next_request()
    vec = emotion_vector(body.emotion, rt.emotions, rt.native.info.emotion_size)
    proc = rt.native.proc
    try:
        result = rt.native.animate(samples, vec)
    except NativeDied:
        # One restart and retry: a crashed process costs this request a reload,
        # never an error, unless it dies again.
        try:
            rt.restart_native(proc)
            result = rt.native.animate(samples, vec)
        except NativeError as exc:
            log.exception("native animate failed after restart")
            return _fail(502, "inference_failed", str(exc))
    except NativeError as exc:
        log.warning("native animate error: %s", exc)
        return _fail(502, "inference_failed", str(exc))

    info = rt.native.info
    weights = np.clip(result.weights, 0.0, 1.0)
    frames = [
        {"t": round(float(ts) / info.sampling_rate, 4), "w": [round(float(v), 4) for v in row]}
        for ts, row in zip(result.timestamps, weights)
    ]
    return {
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
    }
