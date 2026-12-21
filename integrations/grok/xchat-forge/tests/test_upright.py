"""Models are stood on their base before the turntable and the STL (forge_bot/render/upright.py)."""

from __future__ import annotations

import io
import json
import struct

import numpy as np
import pytest
import trimesh

from forge_bot.render.printable import make_printable
from forge_bot.render.turntable import load_scene, normalized
from forge_bot.render.upright import upright_glb, upright_transform


def _mug() -> trimesh.Trimesh:
    """A cup: an open-topped cylinder with a handle, standing on y=0 (glTF is y-up)."""
    outer = trimesh.creation.cylinder(radius=0.4, height=0.7, sections=64)
    inner = trimesh.creation.cylinder(radius=0.33, height=0.7, sections=64)
    inner.apply_translation([0, 0, 0.08])
    cup = trimesh.boolean.difference([outer, inner], engine="manifold")
    handle = trimesh.creation.annulus(r_min=0.12, r_max=0.18, height=0.06, sections=32)
    handle.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [1, 0, 0]))
    handle.apply_translation([0.45, 0, 0])
    mug = trimesh.boolean.union([cup, handle], engine="manifold")
    mug.apply_transform(trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0]))  # z-up -> y-up
    return mug.subdivide().subdivide()  # as dense as a real model, so the bot's mesh check passes


def _figure() -> trimesh.Trimesh:
    """A toy robot: body and head on two feet, already upright."""
    parts = []
    for x in (-0.15, 0.15):
        foot = trimesh.creation.box([0.18, 0.1, 0.25])
        foot.apply_translation([x, 0.05, 0.03])
        leg = trimesh.creation.cylinder(radius=0.06, height=0.3)
        leg.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [1, 0, 0]))
        leg.apply_translation([x, 0.25, 0])
        parts += [foot, leg]
    body = trimesh.creation.box([0.5, 0.45, 0.35])
    body.apply_translation([0, 0.6, 0])
    head = trimesh.creation.icosphere(radius=0.25)
    head.apply_translation([0, 1.05, 0])
    return trimesh.util.concatenate(parts + [body, head])


def _tilted(mesh: trimesh.Trimesh, degrees: float, axis=(1, 0, 0)) -> bytes:
    mesh = mesh.copy()
    mesh.apply_transform(trimesh.transformations.rotation_matrix(np.radians(degrees), axis))
    return trimesh.Scene(mesh).export(file_type="glb")


def _up_axis_tilt(glb: bytes) -> float:
    """How far the cup's axis leans from vertical after normalized(), in degrees."""
    mesh = normalized(load_scene(glb)).to_geometry()
    # The cup's rim is the top ring of vertices; its axis is the rim normal.
    top = mesh.vertices[mesh.vertices[:, 1] > mesh.bounds[1][1] - 0.02]
    centered = top - top.mean(axis=0)
    normal = np.linalg.svd(centered)[2][-1]
    return float(np.degrees(np.arccos(min(1.0, abs(normal[1])))))


def test_a_tilted_mug_is_stood_up():
    for degrees, axis in ((25, (1, 0, 0)), (-20, (1, 0, 0)), (22, (0, 0, 1))):
        glb = _tilted(_mug(), degrees, axis)
        _, turn = upright_transform(load_scene(glb))
        assert abs(turn - abs(degrees)) < 2.5, (degrees, turn)
        assert _up_axis_tilt(glb) < 2.5


def test_an_upright_figure_is_left_alone():
    scene = load_scene(trimesh.Scene(_figure()).export(file_type="glb"))
    rotation, turn = upright_transform(scene)
    assert turn == 0.0 and np.allclose(rotation, np.eye(4))


def test_a_round_blob_is_left_alone():
    blob = trimesh.creation.icosphere(subdivisions=3)
    blob.apply_scale([0.6, 1.0, 0.6])
    _, turn = upright_transform(load_scene(trimesh.Scene(blob).export(file_type="glb")))
    assert turn == 0.0


def test_nothing_is_laid_on_its_side():
    # A cup tipped 70 degrees could rest on its side; that is past the limit, so it is not turned further.
    _, turn = upright_transform(load_scene(_tilted(_mug(), 70)))
    assert turn == 0.0


def _cart() -> trimesh.Trimesh:
    """A body on four wheels: it touches the ground in four small patches, not all round."""
    body = trimesh.creation.box([0.9, 0.3, 0.45])
    body.apply_translation([0, 0.35, 0])
    wheels = []
    for x in (-0.3, 0.3):
        for z in (-0.2, 0.2):
            wheel = trimesh.creation.cylinder(radius=0.12, height=0.08, sections=32)  # axis along z
            wheel.apply_translation([x, 0.12, z])
            wheels.append(wheel)
    return trimesh.util.concatenate([body, *wheels])


def test_a_car_tipped_toward_the_camera_is_put_back_on_its_wheels():
    # Tipped toward +Z is what a picture taken from above does. 2026-12-21: a sneaker (30 deg) and a toy car
    # (27 deg) came out like this, and the outline test alone refused both.
    for degrees in (12, 20, 30):
        _, turn = upright_transform(load_scene(_tilted(_cart(), degrees)))
        assert abs(turn - degrees) < 2.0, (degrees, turn)


def test_a_car_on_its_wheels_or_tipped_any_other_way_is_left_alone():
    for degrees, axis in ((0, (1, 0, 0)), (-20, (1, 0, 0)), (20, (0, 0, 1))):
        _, turn = upright_transform(load_scene(_tilted(_cart(), degrees, axis)))
        assert turn == 0.0, (degrees, axis, turn)


def test_a_figure_with_a_tail_is_not_sat_down_on_it():
    # Two feet and a raised tail behind them span a wide plane too, but the figure already stands.
    tail = trimesh.creation.cylinder(radius=0.04, segment=[[0, 0.45, -0.15], [0, 0.2, -0.75]])
    figure = trimesh.util.concatenate([_figure(), tail])
    _, turn = upright_transform(load_scene(trimesh.Scene(figure).export(file_type="glb")))
    assert turn == 0.0


def test_the_printable_stl_of_a_tilted_mug_stands_flat_and_is_one_solid():
    printable = make_printable(_tilted(_mug(), 25))
    stl = trimesh.load(io.BytesIO(printable.stl), file_type="stl")
    assert stl.is_watertight and len(stl.split(only_watertight=False)) == 1
    # Upright, the cup is about as tall as it is wide: 0.7 + base vs 0.8 + handle.
    assert printable.height_mm < 1.1 * max(printable.width_mm, printable.depth_mm)
    # The rim is level: its highest vertices all sit at the top.
    rim = stl.vertices[stl.vertices[:, 2] > stl.bounds[1][2] - 1.0]
    assert np.ptp(rim[:, 2]) < 1.0


def test_upright_glb_is_lossless_and_idempotent():
    glb = _tilted(_mug(), 25)
    out, turn = upright_glb(glb)
    assert 23 < turn < 27
    doc = json.loads(out[20 : 20 + struct.unpack_from("<I", out, 12)[0]])
    assert doc["nodes"][doc["scenes"][0]["nodes"][0]]["name"] == "forge_upright"
    # Same mesh data, only a new root node: the binary chunk is carried over byte for byte.
    assert out.endswith(glb[20 + struct.unpack_from("<I", glb, 12)[0] :])
    again, turn2 = upright_glb(out)
    assert turn2 == 0.0 and again == out


@pytest.mark.render
def test_the_bot_delivers_a_tilted_model_standing_up(world):
    from tests.test_e2e import make_model

    world.fake3d.glb = _tilted(_mug(), 25)
    alice = world.user()
    out = make_model(world, alice)
    glb = next(r for r in out if r.media and r.media[0]["kind"] == "file").media[0]["data"]
    assert upright_transform(load_scene(glb))[1] == 0.0  # the GLB itself now stands on its foot
    assert _up_axis_tilt(glb) < 2.5
