"""The shell mesh, the GLB and the point cloud, on made-up distance maps."""

import io
import json
import struct

import numpy as np
from PIL import Image

import shell_mesh


def _room(h=64, w=128, dist=3.0):
    return np.full((h, w), dist, dtype=np.float32), np.ones((h, w), dtype=bool)


def _read_ply(path):
    raw = path.read_bytes()
    start = raw.index(b"end_header\n") + len(b"end_header\n")
    return np.frombuffer(raw[start:], dtype=[("p", "<f4", 3), ("c", "u1", 3)])


def test_near_red_patch_is_up_left_and_ahead(tmp_path):
    """A patch at the upper left of the photo, left of its centre, 1 m away in a 3 m room."""
    h, w = 128, 256
    d, v = _room(h, w)
    rgb = np.full((h, w, 3), (10, 20, 200), dtype=np.uint8)
    patch = np.s_[24:48, 72:104]
    d[patch], rgb[patch] = 1.0, (220, 30, 10)

    shell = shell_mesh.build_shell(d, v, max_faces=4 * h * h)
    assert shell.grid == (w, h)
    texel = np.minimum(shell.uvs % 1.0 * (w, h), (w - 1, h - 1)).astype(int)
    n = shell_mesh.write_point_ply(str(tmp_path / "s.ply"), d, v, rgb, max_points=10_000_000)
    points = _read_ply(tmp_path / "s.ply")
    assert len(points) == n
    for pos, colour in ((shell.positions, rgb[texel[:, 1], texel[:, 0]]), (points["p"], points["c"])):
        near = np.linalg.norm(pos, axis=1) < 2.0
        assert near.sum() > 100
        assert (pos[near] * (-1, 1, -1) > 0).all()  # -X left, +Y up, -Z ahead
        assert (colour[near] == (220, 30, 10)).all() and (colour[~near] == (10, 20, 200)).all()


def test_triangles_face_the_camera():
    shell = shell_mesh.build_shell(*_room(), max_faces=20_000)
    a, b, c = (shell.positions[shell.indices[:, i]].astype(np.float64) for i in range(3))
    assert ((np.cross(b - a, c - a) * (a + b + c)).sum(axis=1) < 0).all()


def test_seam_vertices_coincide_and_uv_wraps():
    # The distance differs in every column, so only the right column closes the seam.
    d = np.tile(np.linspace(3.0, 3.2, 128, dtype=np.float32), (64, 1))
    shell = shell_mesh.build_shell(d, np.ones(d.shape, dtype=bool), max_faces=20_000)
    w, h = shell.grid
    pos = shell.positions[: h * (w + 1)].reshape(h, w + 1, 3)  # the pole vertices come after the grid
    uv = shell.uvs[: h * (w + 1)].reshape(h, w + 1, 2)
    assert (pos[:, w] == pos[:, 0]).all()
    assert np.allclose(uv[:, w], uv[:, 0] + (1.0, 0.0))  # u > 1 on the seam column, REPEAT wraps it


def test_shell_radius_matches_input_distance():
    d, v = _room(dist=2.5)
    shell = shell_mesh.build_shell(d, v, max_faces=20_000)
    r = np.linalg.norm(shell.positions, axis=1)
    assert np.allclose(r, 2.5, atol=1e-3)


def test_depth_jump_is_culled_and_smooth_surface_kept():
    d, v = _room(64, 128, 2.0)
    d[:, 40:60] = 20.0  # a far window in a near wall: a depth discontinuity
    smooth = shell_mesh.build_shell(*_room(64, 128, 2.0), max_faces=20_000)
    jumpy = shell_mesh.build_shell(d, v, max_faces=20_000)
    assert smooth.culled_faces == 0
    assert jumpy.culled_faces > 0


def test_invalid_pixels_become_sky_dome():
    d, v = _room()
    v[:10, :] = False  # sky band
    d[~v] = 0.0
    shell = shell_mesh.build_shell(d, v, max_faces=20_000)
    r = np.linalg.norm(shell.positions, axis=1)
    sky = shell.uvs[:, 1] < 10 / 64
    assert shell.dome_radius == 20.0  # four times the room is 12 m, below the smallest dome
    assert sky.any() and np.allclose(r[sky], 20.0, atol=1e-3) and np.allclose(r[~sky], 3.0, atol=1e-3)


def test_ply_thins_poles_equal_area(tmp_path):
    h, w = 64, 128
    d, v = _room(h, w)
    rgb = np.zeros((h, w, 3), dtype=np.uint8)
    out = tmp_path / "s.ply"
    n = shell_mesh.write_point_ply(str(out), d, v, rgb, max_points=10_000_000)
    assert n < h * w
    rec = _read_ply(out)
    assert len(rec) == n
    y = rec["p"][:, 1] / 3.0
    polar = np.abs(y) > np.sin(np.radians(75))
    equatorial = np.abs(y) < np.sin(np.radians(15))
    # Same solid angle per band would give equal counts per unit area: polar caps
    # (75-90) hold far fewer points than a naive grid dump would.
    naive_polar = int(h * 0.1667) * w
    assert polar.sum() < 0.5 * naive_polar
    assert equatorial.sum() > polar.sum()


def test_glb_structure(tmp_path):
    d, v = _room()
    shell = shell_mesh.build_shell(d, v, max_faces=20_000)
    buf = io.BytesIO()
    Image.new("RGB", (64, 32), (120, 130, 140)).save(buf, "JPEG")
    out = tmp_path / "s.glb"
    shell_mesh.write_glb(str(out), shell, buf.getvalue(), extras={"k": 1})
    raw = out.read_bytes()
    magic, version, length = struct.unpack("<4sII", raw[:12])
    assert magic == b"glTF" and version == 2 and length == len(raw)
    jlen = struct.unpack("<I", raw[12:16])[0]
    gltf = json.loads(raw[20 : 20 + jlen])
    assert "KHR_materials_unlit" in gltf["extensionsUsed"]
    assert gltf["samplers"][0]["wrapS"] == 10497


def test_no_triangle_bridges_a_depth_jump():
    """A street-like scene: ground, open sky, and posts of random depth in front of a far wall."""
    h, w = 240, 480
    dirs = shell_mesh.directions(w, h)
    down = np.maximum(-dirs[..., 1], 1e-6)
    d = np.minimum(1.6 / down, 30.0)
    v = dirs[..., 1] < 0.5  # above 30 degrees is sky
    rng = np.random.default_rng(7)
    for x in range(0, w, 24):
        d[80:130, x:x + 9] = rng.uniform(2.0, 9.0)
    shell = shell_mesh.build_shell(d.astype(np.float32), v, max_faces=200_000)
    assert 100 < shell.culled_faces < 0.2 * len(shell.indices)
    assert shell.indices.max() < len(shell.positions)
    r = np.linalg.norm(shell.positions, axis=1)
    for a, b in ((0, 1), (1, 2), (2, 0)):
        ia, ib = shell.indices[:, a], shell.indices[:, b]
        length = np.linalg.norm(shell.positions[ia] - shell.positions[ib], axis=1)
        jump = np.abs(r[ia] - r[ib]) / np.minimum(r[ia], r[ib])
        assert not ((jump > 0.5) & (length > 1.0)).any()
