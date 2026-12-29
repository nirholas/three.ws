"""Runs mesh_check.checked_glb() in a child process with hard limits.

A small file can describe a scene that takes hours or many gigabytes to read.
A thread cannot be stopped, a process can. The child also gets none of this
service's secrets.
"""

from __future__ import annotations

import os
import resource
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Optional

from mesh_check import InvalidMeshError, checked_glb
from pipeline import STEP_TIMEOUT_S, PipelineStepError

MEMORY_BYTES = 4 * 1024 * 1024 * 1024
PASSED_ENV = ("PATH", "LANG", "LC_ALL", "LD_LIBRARY_PATH", "GLTFPACK_BIN", "GLTFPACK_TIMEOUT_S",
              "PYTHONDONTWRITEBYTECODE")
_REFUSED = 3  # exit code: the reason is in the file next to the result


def _reason_file(target: Path) -> Path:
    return target.with_suffix(".refused")


def check_glb(data: bytes, target: Path, timeout_s: float = STEP_TIMEOUT_S,
              stop: Optional[threading.Event] = None) -> None:
    """Write the checked form of `data` to `target`, or raise InvalidMeshError.
    `target` must be in a folder of its own. When this returns or raises,
    nothing it started is still running."""
    allowed = min(STEP_TIMEOUT_S, timeout_s)
    if allowed <= 0:
        raise PipelineStepError("no time left for the check of the input GLB")
    ends = time.monotonic() + allowed
    stop = stop or threading.Event()
    source = target.with_suffix(".upload")
    source.write_bytes(data)
    env = {name: os.environ[name] for name in PASSED_ENV if name in os.environ}
    # Each extra maths thread reserves address space, which counts as memory.
    env.update(TMPDIR=str(target.parent), OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1")
    proc = subprocess.Popen(
        [sys.executable, str(Path(__file__).resolve()), str(source), str(target), str(MEMORY_BYTES)],
        env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, start_new_session=True,
    )
    try:
        while proc.poll() is None:
            if stop.is_set():
                raise PipelineStepError("the check of the input GLB was stopped because the service is shutting down")
            if time.monotonic() >= ends:
                raise InvalidMeshError(f"input GLB took longer than {allowed:.0f}s to check")
            time.sleep(0.02)
    finally:
        try:
            os.killpg(proc.pid, signal.SIGKILL)  # gltfpack is in the same group
        except ProcessLookupError:
            pass
        proc.wait()
        source.unlink()
    if proc.returncode == _REFUSED:
        raise InvalidMeshError(_reason_file(target).read_text("utf-8"))
    if proc.returncode < 0:
        raise InvalidMeshError("input GLB could not be checked; it may be damaged or need too much memory")
    if proc.returncode != 0:
        raise RuntimeError(f"the check of the input GLB ended with exit code {proc.returncode}")


def _child(source: Path, target: Path, memory: int) -> int:
    resource.setrlimit(resource.RLIMIT_AS, (memory, memory))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    try:
        target.write_bytes(checked_glb(source.read_bytes()))
        return 0
    except InvalidMeshError as exc:
        reason = str(exc)
    except MemoryError:
        reason = "input GLB needs too much memory to check"
    _reason_file(target).write_text(reason, "utf-8", "replace")
    return _REFUSED


if __name__ == "__main__":
    sys.exit(_child(Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3])))
