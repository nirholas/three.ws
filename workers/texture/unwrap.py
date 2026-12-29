"""New UVs for a mesh, made by xatlas in a process of its own.

xatlas is native code that keeps every other thread of the calling process
waiting, for minutes on a detailed model, and some shapes make it loop for ever.
A separate process can be stopped.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile

import numpy as np

from inputs import InputError

TIMEOUT_S = 1800.0
MEMORY_BYTES = 4 * 1024**3
# What Python needs to start and to find xatlas. None of the service's secrets.
_ENV = ("PATH", "HOME", "PYTHONPATH", "LD_LIBRARY_PATH")


def unwrap(points: np.ndarray, faces: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(the old vertex each new one comes from, the new faces, a UV per new
    vertex). `points` must be about one unit in size: xatlas works with absolute
    tolerances, and a very small or large mesh gets UVs that are not numbers."""
    with tempfile.TemporaryDirectory() as folder:
        source, result = os.path.join(folder, "mesh.npz"), os.path.join(folder, "uv.npz")
        np.savez(source, points=points, faces=faces)
        try:
            done = subprocess.run(
                [sys.executable, "-B", os.path.abspath(__file__), source, result, str(TIMEOUT_S)],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=TIMEOUT_S,
                env={name: os.environ[name] for name in _ENV if name in os.environ})
        except subprocess.TimeoutExpired as exc:
            raise InputError("making UVs for the model took too long; send a simpler model, or one with UVs "
                             "that do not overlap") from exc
        if done.returncode > 0:  # a Python error, such as a missing package
            raise RuntimeError("unwrapping failed: " + done.stderr.decode("utf-8", "replace")[-2000:])
        if done.returncode < 0:
            raise InputError("no UVs could be made for the model; send one with UVs that do not overlap")
        with np.load(result) as arrays:
            return arrays["vertex_map"], arrays["faces"], arrays["uv"]


def _main(source: str, result: str, timeout_s: str) -> None:
    import resource

    import xatlas

    resource.setrlimit(resource.RLIMIT_DATA, (MEMORY_BYTES, MEMORY_BYTES))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    # Ends a loop also when the service is gone. xatlas uses every core.
    cpu_s = int(float(timeout_s) + 1) * (os.cpu_count() or 1)
    resource.setrlimit(resource.RLIMIT_CPU, (cpu_s, cpu_s))
    with np.load(source) as arrays:
        vertex_map, faces, uv = xatlas.parametrize(arrays["points"], arrays["faces"])
    np.savez(result, vertex_map=vertex_map, faces=faces, uv=uv)


if __name__ == "__main__":
    _main(*sys.argv[1:])
