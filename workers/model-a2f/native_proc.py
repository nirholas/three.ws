"""Talks to native/a2f_serve, the long-lived process linked to the Audio2Face-3D SDK.

One process, one request at a time. The line protocol is documented at the top
of native/a2f_serve.cpp.
"""

from __future__ import annotations

import logging
import os
import subprocess
import threading
from dataclasses import dataclass
from typing import IO, Optional, Sequence

import numpy as np

log = logging.getLogger("a2f.native")

# The whole bundle load (network, engine deserialisation, solver setup) is
# bounded so a wedged GPU surfaces as a startup failure, not a hang.
READY_TIMEOUT_S = 300
INFERENCE_TIMEOUT_S = 120.0


def child_env() -> dict[str, str]:
    """The environment for child processes, without the service's key."""
    return {k: v for k, v in os.environ.items() if k != "API_KEY"}


class NativeError(RuntimeError):
    """The native process answered ERROR, timed out or did not start."""


class NativeDied(NativeError):
    """The native process is gone: it exited, or was killed after a broken reply."""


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
    if not raw.endswith(b"\n"):
        # A number cut short still looks like a number.
        raise NativeDied("native process stopped in the middle of a line")
    return raw.decode("utf-8", "replace").rstrip("\n")


def parse_ready(first: str, read_line) -> NativeInfo:
    parts = first.split()
    if not parts:
        raise NativeError("empty start line from native process")
    if parts[0] == "FAIL":
        raise NativeError(first[5:].strip() or "native process failed to start")
    if parts[0] != "READY" or len(parts) != 6:
        raise NativeError(f"unexpected start line: {first[:200]!r}")
    try:
        count, emotion_size, num, den, rate = (int(p) for p in parts[1:])
    except ValueError:
        raise NativeError(f"unexpected start line: {first[:200]!r}") from None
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
    def __init__(self, binary: str, model_json: str, timeout_s: float = INFERENCE_TIMEOUT_S):
        self.binary = binary
        self.timeout_s = timeout_s
        self.model_json = model_json
        self.proc: Optional[subprocess.Popen] = None
        self.info: Optional[NativeInfo] = None
        # Held by start() too, so a queued request cannot talk to a process
        # that is still loading.
        self._lock = threading.RLock()

    def start(self) -> NativeInfo:
        with self._lock:
            return self._start()

    def _start(self) -> NativeInfo:
        self.stop()
        log.info("starting %s %s", self.binary, self.model_json)
        proc = self.proc = subprocess.Popen(
            [self.binary, self.model_json],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=None,  # SDK errors go straight to the service log
            env=child_env(),
        )
        result: dict = {}

        def read_ready():
            try:
                result["info"] = parse_ready(_readline(proc.stdout), lambda: _readline(proc.stdout))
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
        proc = self.proc
        return proc is not None and proc.poll() is None

    def animate(self, samples: np.ndarray, emotion: Sequence[float]) -> NativeResult:
        pcm = np.ascontiguousarray(samples, dtype="<f4")
        with self._lock:
            if not self.alive() or self.info is None:
                raise NativeDied("native process is not running")
            proc = self.proc
            timed_out = threading.Event()

            def expire():
                timed_out.set()
                proc.kill()

            # Killing the process ends a blocked read or write on its pipes.
            timer = threading.Timer(self.timeout_s, expire)
            timer.daemon = True
            timer.start()
            try:
                return self._exchange(proc, pcm, emotion)
            except NativeDied:
                if timed_out.is_set():
                    # Not NativeDied: a clip that hung once is not worth a retry.
                    raise NativeError(f"no answer after {self.timeout_s:g} s") from None
                raise
            finally:
                timer.cancel()

    def _exchange(self, proc: subprocess.Popen, pcm: np.ndarray, emotion: Sequence[float]) -> NativeResult:
        def read() -> str:
            return _readline(proc.stdout)

        try:
            proc.stdin.write(request_header(pcm.size, emotion))
            proc.stdin.write(pcm.tobytes())
            proc.stdin.flush()
            first = read()
        except OSError as exc:
            raise NativeDied(f"native process pipe broke: {exc}") from exc
        try:
            return parse_frames(first, read, len(self.info.pose_names))
        except NativeDied:
            raise
        except (NativeError, ValueError) as exc:
            if first.startswith("ERROR"):
                raise
            # Unread lines would be taken for the next answer, so start afresh.
            proc.kill()
            raise NativeDied(f"broken reply: {exc}") from exc

    def kill(self) -> None:
        """End the process now, without waiting for a request in progress."""
        proc = self.proc
        if proc is not None:
            proc.kill()

    def stop(self) -> None:
        with self._lock:
            proc, self.proc = self.proc, None
            if proc is None:
                return
            proc.kill()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                log.error("native process %d did not exit after it was killed", proc.pid)
            # A process that died mid-request leaves unflushed bytes in the
            # stdin buffer; close the pipes here so the flush fails quietly now
            # instead of raising from the garbage collector later.
            for pipe in (proc.stdin, proc.stdout):
                try:
                    pipe.close()
                except OSError:
                    pass
