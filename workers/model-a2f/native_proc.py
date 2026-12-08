"""Talks to native/a2f_serve, the long-lived process linked to the Audio2Face-3D SDK.

One process per instance, one request at a time (the bundle holds one track).
The line protocol is documented at the top of native/a2f_serve.cpp; this module
is its only client.
"""

from __future__ import annotations

import logging
import subprocess
import threading
from dataclasses import dataclass
from typing import IO, Optional, Sequence

import numpy as np

log = logging.getLogger("a2f.native")

# The whole bundle load (network, engine deserialisation, solver setup) is
# bounded so a wedged GPU surfaces as a startup failure, not a hang.
READY_TIMEOUT_S = 300


class NativeError(RuntimeError):
    """The native process answered ERROR, or the protocol broke."""


class NativeDied(NativeError):
    """The native process exited or its pipes closed."""


@dataclass
class NativeInfo:
    pose_names: list[str]
    emotion_size: int
    fps: float
    sampling_rate: int


@dataclass
class NativeResult:
    timestamps: np.ndarray  # int64, in samples
    weights: np.ndarray  # float32, frames x poses
    inference_ms: float


def _readline(stream: IO[bytes]) -> str:
    raw = stream.readline()
    if not raw:
        raise NativeDied("native process closed its output")
    return raw.decode("utf-8", "replace").rstrip("\n")


def parse_ready(first: str, read_line) -> NativeInfo:
    parts = first.split()
    if not parts:
        raise NativeError("empty start line from native process")
    if parts[0] == "FAIL":
        raise NativeError(first[5:].strip() or "native process failed to start")
    if parts[0] != "READY" or len(parts) != 6:
        raise NativeError(f"unexpected start line: {first[:200]!r}")
    count, emotion_size, num, den, rate = (int(p) for p in parts[1:])
    names = [read_line().strip() for _ in range(count)]
    return NativeInfo(pose_names=names, emotion_size=emotion_size, fps=num / max(1, den), sampling_rate=rate)


def request_header(n_samples: int, emotion: Sequence[float]) -> bytes:
    vals = " ".join(f"{float(v):.6f}" for v in emotion)
    line = f"ANIMATE {int(n_samples)} {len(emotion)}" + (f" {vals}" if vals else "")
    return (line + "\n").encode("ascii")


def parse_frames(first: str, read_line, pose_count: int) -> NativeResult:
    parts = first.split()
    if parts and parts[0] == "ERROR":
        raise NativeError(first[6:].strip() or "native inference failed")
    if len(parts) != 4 or parts[0] != "FRAMES":
        raise NativeError(f"unexpected answer: {first[:200]!r}")
    n, width, ms = int(parts[1]), int(parts[2]), float(parts[3])
    if width != pose_count:
        raise NativeError(f"answer has {width} weights per frame, expected {pose_count}")
    ts = np.empty(n, dtype=np.int64)
    w = np.empty((n, width), dtype=np.float32)
    for i in range(n):
        row = read_line().split()
        if len(row) != width + 1:
            raise NativeError(f"frame {i} has {len(row) - 1} weights, expected {width}")
        ts[i] = int(row[0])
        w[i] = np.asarray(row[1:], dtype=np.float32)
    return NativeResult(timestamps=ts, weights=w, inference_ms=ms)


class NativeServer:
    def __init__(self, binary: str, model_json: str):
        self.binary = binary
        self.model_json = model_json
        self.proc: Optional[subprocess.Popen] = None
        self.info: Optional[NativeInfo] = None
        self._lock = threading.Lock()

    def start(self) -> NativeInfo:
        self.stop()
        log.info("starting %s %s", self.binary, self.model_json)
        self.proc = subprocess.Popen(
            [self.binary, self.model_json],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=None,  # SDK logs go straight to the container log
        )
        result: dict = {}

        def read_ready():
            try:
                result["info"] = parse_ready(_readline(self.proc.stdout), lambda: _readline(self.proc.stdout))
            except Exception as exc:  # noqa: BLE001 - re-raised below on the caller's thread
                result["error"] = exc

        t = threading.Thread(target=read_ready, daemon=True)
        t.start()
        t.join(READY_TIMEOUT_S)
        if t.is_alive():
            self.stop()
            raise NativeError(f"native process not ready after {READY_TIMEOUT_S} s")
        if "error" in result:
            self.stop()
            raise result["error"]
        self.info = result["info"]
        return self.info

    def alive(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def animate(self, samples: np.ndarray, emotion: Sequence[float]) -> NativeResult:
        if not self.alive() or self.info is None:
            raise NativeDied("native process is not running")
        pcm = np.ascontiguousarray(samples, dtype="<f4")
        with self._lock:
            try:
                self.proc.stdin.write(request_header(pcm.size, emotion))
                self.proc.stdin.write(pcm.tobytes())
                self.proc.stdin.flush()
                read = lambda: _readline(self.proc.stdout)  # noqa: E731
                return parse_frames(read(), read, len(self.info.pose_names))
            except (BrokenPipeError, OSError) as exc:
                raise NativeDied(f"native process pipe broke: {exc}") from exc

    def stop(self) -> None:
        if self.proc is None:
            return
        try:
            if self.proc.poll() is None:
                try:
                    self.proc.stdin.write(b"QUIT\n")
                    self.proc.stdin.flush()
                except OSError:
                    pass
                try:
                    self.proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    self.proc.kill()
                    self.proc.wait(timeout=10)
        finally:
            # A process that died mid-request leaves unflushed bytes in the
            # stdin buffer; close the pipes here so the flush fails quietly now
            # instead of raising from the garbage collector later.
            for pipe in (self.proc.stdin, self.proc.stdout):
                try:
                    if pipe is not None:
                        pipe.close()
                except OSError:
                    pass
            self.proc = None
