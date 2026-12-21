"""The TripoSR worker paints the reference image onto the surfaces it shows (workers/triposr/project.py)."""

import io
import json
import re
import struct
import sys
from pathlib import Path

import numpy as np
import pytest
import trimesh
from PIL import Image

from forge_bot.render.turntable import Renderer

WORKER = Path(__file__).resolve().parent.parent / "workers" / "triposr"
sys.path.insert(0, str(WORKER))
import project  # noqa: E402

GRAY = (90, 90, 90, 255)


def _ball(radius=0.45, center=(0.0, 0.0, 0.0), color=GRAY) -> trimesh.Trimesh:
    mesh = trimesh.creation.icosphere(subdivisions=5, radius=radius)
    mesh.apply_translation(center)
    mesh.visual.vertex_colors = np.tile(np.array(color, dtype=np.uint8), (len(mesh.vertices), 1))
    return mesh


def _picture(mesh: trimesh.Trimesh, size=600, shrink=1.0) -> Image.Image:
    """What the camera sees of the mesh, painted red on the left and green on the right."""
    uv, _ = project.camera_uv(np.asarray(mesh.vertices))
    c, r = uv.mean(axis=0), np.abs(uv - uv.mean(axis=0)).max() * shrink
    yy, xx = (np.mgrid[0:size, 0:size] + 0.5) / size
    inside = (xx - c[0]) ** 2 + (yy - c[1]) ** 2 <= r**2
    rgba = np.zeros((size, size, 4), dtype=np.uint8)
    rgba[inside & (xx < c[0])] = (200, 30, 30, 255)
    rgba[inside & (xx >= c[0])] = (30, 160, 30, 255)
    return Image.fromarray(rgba)


def _texel(scene, point) -> np.ndarray:
    """The texture color at the front-mesh vertex nearest to a point."""
    front = scene.geometry["front"]
    i = int(np.linalg.norm(front.vertices - point, axis=1).argmin())
    im = np.asarray(front.visual.material.baseColorTexture.convert("RGB"))
    u, v = front.visual.uv[i]
    return im[int((1 - v) * (im.shape[0] - 1)), int(u * (im.shape[1] - 1))].astype(int)


def test_the_picture_lands_on_the_side_it_shows():
    ball = _ball()
    scene, info = project.project_reference(ball, _picture(ball))
    assert info["overlap"] > 0.97 and 0.2 < info["projected"] < 0.5
    left, right = _texel(scene, [-0.15, 0, 0.42]), _texel(scene, [0.15, 0, 0.42])
    assert left[0] > 180 and left[1] < 60  # red, sharp: not mixed with the gray or the green
    assert right[1] > 140 and right[0] < 60


def _colors(mesh) -> np.ndarray:
    return np.asarray(mesh.visual.vertex_attributes["color"])[:, :3].astype(float)


def test_the_shape_stays_as_it_was():
    ball = _ball()
    scene, _ = project.project_reference(ball, _picture(ball))
    assert sum(len(g.faces) for g in scene.geometry.values()) == len(ball.faces)
    assert np.allclose(scene.bounds, ball.bounds)
    assert (scene.geometry["front"].vertices[:, 2] > 0).all()  # nothing on the back


def test_the_unseen_side_only_uses_the_pictures_colors():
    # TripoSR's guess for the back: blue blotches on a subject that is red and green.
    ball = _ball()
    colors = np.array(ball.visual.vertex_colors)
    colors[::3] = (10, 10, 220, 255)
    ball.visual.vertex_colors = colors
    scene, _ = project.project_reference(ball, _picture(ball))
    back = _colors(scene.geometry["rest"])
    assert back[:, 2].max() < 40  # no blue left
    assert (back.max(axis=1) > 25).all()  # linear: still red or green, not black


def test_a_blend_of_two_subject_colors_is_not_forced_to_a_third():
    # Black fabric with white thread smooths to gray; the nearest single color was a teal wheel, so the back of
    # a black plush car came out with teal patches.
    colors = np.array([[0.1, 0.1, 0.1], [0.95, 0.95, 0.95], [0.2, 0.55, 0.5]])
    gray = np.full((4, 3), 0.42)
    out = project.calm_colors(gray, np.array([[0, 1], [1, 2], [2, 3]]), colors)
    assert np.ptp(out, axis=1).max() < 0.05 and np.abs(out - gray).max() < 0.05


def test_grain_is_never_stronger_than_the_pictures():
    # Fur is mottled in the picture and keeps some of TripoSR's mottling; a smooth vinyl toy gets none of it.
    ball = _ball()
    rng = np.random.default_rng(0)
    raw = np.repeat(0.5 + rng.normal(0, 0.2, (len(ball.vertices), 1)), 3, axis=1)
    trusted = np.ones((project.RASTER, project.RASTER), dtype=bool)
    smooth = np.full((project.RASTER, project.RASTER, 3), 0.5)
    furry = smooth + rng.normal(0, 0.05, (project.RASTER, project.RASTER, 1))
    assert np.abs(project.grain(raw, ball.edges_unique, smooth, trusted)).max() < 1e-6
    fur = project.grain(raw, ball.edges_unique, furry, trusted)
    assert 0.01 < fur.std() < 0.05 and np.abs(fur).max() < 0.06


def test_the_texture_meets_the_vertex_colors_without_a_seam():
    ball = _ball()
    scene, _ = project.project_reference(ball, _picture(ball))
    front, rest = scene.geometry["front"], scene.geometry["rest"]
    shared = [i for i, v in enumerate(rest.vertices) if np.linalg.norm(front.vertices - v, axis=1).min() < 1e-9]
    assert len(shared) > 50
    for i in shared[::9]:
        srgb = project.linear_to_srgb(_colors(rest)[i] / 255.0) * 255
        assert np.abs(_texel(scene, rest.vertices[i]) - srgb).max() <= 25


def test_every_part_has_a_material_that_is_not_metal():
    """glTF's default for a missing material is bare metal: until 2026-12-21 the GLBs had vertex colors and no
    material, so viewers and AR showed every model dark and reflective."""
    ball = _ball()
    square = Image.fromarray(np.full((64, 64, 4), 255, dtype=np.uint8))
    for scene in (project.project_reference(ball, _picture(ball))[0], project.project_reference(ball, square)[0]):
        glb = scene.export(file_type="glb", include_normals=True)
        doc = json.loads(glb[20 : 20 + struct.unpack_from("<I", glb, 12)[0]])
        for mesh in doc["meshes"]:
            for primitive in mesh["primitives"]:
                pbr = doc["materials"][primitive["material"]]["pbrMetallicRoughness"]
                assert pbr["metallicFactor"] == 0.0 and "NORMAL" in primitive["attributes"]


@pytest.mark.render
def test_the_turntable_draws_both_parts_in_color():
    # Vertex colors with a material were dropped by the scene copy, and the back of the model came out white.
    ball = _ball()
    scene, _ = project.project_reference(ball, _picture(ball))
    glb = scene.export(file_type="glb", include_normals=True)
    renderer = Renderer(width=120, height=214, workers=1)
    for angle in (0.0, 180.0):
        still = np.asarray(Image.open(io.BytesIO(renderer.still(glb, size=160, angle_deg=angle))).convert("RGB")).astype(int)
        middle = still[60:90, 60:100].reshape(-1, 3)
        assert (np.ptp(middle, axis=1) > 40).mean() > 0.8, angle  # red or green, not white or gray


def test_a_slightly_small_mesh_is_fitted():
    ball = _ball()
    _, info = project.project_reference(ball, _picture(ball, shrink=1.06))
    assert info["projected"] > 0.2 and info["overlap"] > 0.95


@pytest.mark.parametrize("size", [0.75, 1.0, 1.45])
def test_a_mesh_of_another_size_is_fitted(size):
    # TripoSR built two sneakers a third too small; the fit stopped at 20% and they kept their blurry colors.
    _, info = project.project_reference(_ball(0.25), _picture(_ball(0.25), shrink=size))
    assert info["projected"] > 0.2 and info["overlap"] > 0.95


def test_a_faint_shadow_is_cut_away_and_a_wire_frame_is_kept():
    # Background removal leaves a see-through shadow or plinth, which TripoSR built as a loose slab.
    alpha = np.zeros((400, 400), dtype=np.uint8)
    alpha[100:250, 100:300] = 255
    alpha[250:253, 100:300] = 120  # the soft rim stays
    alpha[270:330, 60:340] = 60
    cutout = Image.merge("RGBA", [Image.new("L", (400, 400), 128)] * 3 + [Image.fromarray(alpha)])
    out = np.asarray(project.without_ghosts(cutout).getchannel("A"))
    assert not out[262:].any() and (out[100:253] == alpha[100:253]).all()
    wires = np.where(np.indices((400, 400)).sum(axis=0) % 20 < 6, 140, 0).astype(np.uint8)
    wires[180:220, 180:220] = 255
    frame = Image.merge("RGBA", [Image.new("L", (400, 400), 128)] * 3 + [Image.fromarray(wires)])
    assert (np.asarray(project.without_ghosts(frame).getchannel("A")) == wires).all()


def test_a_picture_that_does_not_fit_is_not_painted_on():
    ball = _ball()
    bar = np.zeros((600, 600, 4), dtype=np.uint8)
    bar[280:320, 50:550] = (200, 30, 30, 255)
    scene, info = project.project_reference(ball, Image.fromarray(bar))
    assert info["projected"] == 0.0 and info["overlap"] < project.MIN_OVERLAP
    (mesh,) = scene.geometry.values()
    assert (_colors(mesh)[:, 0] > 100).all()  # TripoSR's gray became the subject's one color, red


def test_a_front_part_does_not_paint_what_is_behind_it():
    big, small = _ball(0.4, (0, 0, -0.2)), _ball(0.12, (0, 0, 0.45))
    both = trimesh.util.concatenate([big, small])
    scene, info = project.project_reference(both, _picture(big))
    assert info["projected"] > 0
    front = scene.geometry["front"].vertices
    hidden = (np.hypot(front[:, 0], front[:, 1]) < 0.08) & (front[:, 2] < 0.3)
    assert not hidden.any()  # the big ball right behind the small one keeps its own colors


@pytest.mark.parametrize("mode", ["RGB", "L"])
def test_a_picture_without_a_cutout_is_ignored(mode):
    _, info = project.project_reference(_ball(), Image.new(mode, (64, 64)))
    assert info["projected"] == 0.0


def test_the_worker_image_ships_every_module_the_server_imports():
    server = (WORKER / "server.py").read_text()
    local = {p.stem for p in WORKER.glob("*.py")} - {"server"}
    used = {m for m in re.findall(r"^from (\w+) import", server, flags=re.M) if m in local}
    dockerfile = (WORKER.parent.parent / "docker" / "Dockerfile.triposr").read_text()
    assert used == {"orient", "project"}
    for module in used:
        assert f"workers/triposr/{module}.py" in dockerfile
