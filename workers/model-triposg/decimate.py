"""Reduce a mesh to a number of faces with MeshLab's quadric edge collapse.

It runs in a process of its own: used inside the service, pymeshlab can corrupt
the heap and abort the whole process.

Child usage: python decimate.py <in.npz> <out.npz> <target faces>
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile

import numpy as np

TIMEOUT_S = 300


def decimate(vertices: np.ndarray, faces: np.ndarray, target_faces: int) -> tuple[np.ndarray, np.ndarray]:
    # Only what the loader needs, so the child never sees the API key.
    env = {k: os.environ[k] for k in ("PATH", "LD_LIBRARY_PATH") if k in os.environ}
    with tempfile.TemporaryDirectory() as tmp:
        source, target = os.path.join(tmp, "in.npz"), os.path.join(tmp, "out.npz")
        np.savez(source, vertices=vertices, faces=faces)
        done = subprocess.run(
            [sys.executable, os.path.abspath(__file__), source, target, str(target_faces)],
            env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=TIMEOUT_S,
        )
        if done.returncode != 0:
            detail = done.stderr.decode("utf-8", "replace")[-500:]
            raise RuntimeError(f"decimation failed with exit code {done.returncode}: {detail}")
        with np.load(target) as out:
            return out["vertices"], out["faces"]


def _child(source: str, target: str, target_faces: int) -> None:
    import pymeshlab

    ms = pymeshlab.MeshSet()
    with np.load(source) as mesh:
        ms.add_mesh(pymeshlab.Mesh(vertex_matrix=mesh["vertices"], face_matrix=mesh["faces"]))
    ms.meshing_decimation_quadric_edge_collapse(targetfacenum=target_faces)
    out = ms.current_mesh()
    np.savez(target, vertices=out.vertex_matrix(), faces=out.face_matrix())


if __name__ == "__main__":
    _child(sys.argv[1], sys.argv[2], int(sys.argv[3]))
    sys.stdout.flush()
    os._exit(0)  # the result is written; a crash while unloading MeshLab must not matter
