"""The TripoSR worker hands back meshes in glTF's frame, photo side facing the camera (+Z)."""

import importlib.util
from pathlib import Path

import numpy as np

_spec = importlib.util.spec_from_file_location(
    "triposr_orient", Path(__file__).resolve().parent.parent / "workers" / "triposr" / "orient.py"
)
assert _spec and _spec.loader
orient = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(orient)


def _apply(v):
    return (orient.GLTF_FROM_TRIPOSR @ np.array([*v, 0.0]))[:3]


def test_photo_side_faces_gltf_front():
    # TripoSR sees the input photo from +X (azimuth 0); glTF's front is +Z.
    assert np.allclose(_apply([1, 0, 0]), [0, 0, 1])


def test_up_axis_becomes_y():
    assert np.allclose(_apply([0, 0, 1]), [0, 1, 0])


def test_is_a_rotation_without_mirroring():
    r = orient.GLTF_FROM_TRIPOSR[:3, :3]
    assert np.allclose(r @ r.T, np.eye(3))
    assert np.isclose(np.linalg.det(r), 1.0)


def test_vertex_colors_become_linear():
    srgb = np.array([[0, 46, 128, 200], [255, 10, 188, 255]], dtype=np.uint8)
    lin = orient.srgb_to_linear_u8(srgb)
    assert lin.dtype == np.uint8
    assert lin[0, 0] == 0 and lin[1, 0] == 255  # end points stay put
    assert lin[0, 1] == 7  # sRGB 46 -> linear 0.027
    assert lin[0, 2] == 55  # sRGB 128 -> linear 0.216
    assert lin[0, 3] == 200 and lin[1, 3] == 255  # alpha untouched


def test_vertex_colors_without_alpha():
    assert orient.srgb_to_linear_u8(np.array([[255, 255, 255]], dtype=np.uint8)).tolist() == [[255, 255, 255]]


def test_worker_image_gives_numba_a_writable_cache():
    """rembg -> pymatting compiles numba kernels with cache=True. In the image the worker user can't write
    site-packages, so without NUMBA_CACHE_DIR on the /models volume the import raised "cannot cache function"
    and the worker exited at start (found running docker/Dockerfile.triposr on 2026-12-19)."""
    dockerfile = (Path(__file__).resolve().parent.parent / "docker" / "Dockerfile.triposr").read_text()
    env = " ".join(line for line in dockerfile.replace("\\\n", " ").splitlines() if line.startswith("ENV "))
    assert "NUMBA_CACHE_DIR=/models/" in env
    assert "chown worker:worker /models" in dockerfile
