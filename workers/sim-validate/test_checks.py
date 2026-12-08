"""Tests for the checker, the stage reader and the scene authoring.

Pure: no simulation engine and no GPU. They run in the image build (the
Dockerfile gate) and locally:

    pip install -r requirements.txt && python -m pytest test_checks.py test_main.py

The traces here are written by hand from the equations of motion, so every
verdict is checked against a case whose right answer is known.

SIM_VALIDATE_NEWTON=1 also runs a real Newton drop of the synthetic box
(slow on a CPU: the first run compiles Warp kernels for several minutes).
"""

from __future__ import annotations

import json
import math
import os

import numpy as np
import pytest
from pxr import Usd, UsdGeom, UsdPhysics

import checks
import stage_io
from fixtures import make_box_asset
from sensor_ovrtx import decode_id_map

G = checks.GRAVITY_M_S2
DT = checks.THRESHOLDS["timestep"].value


@pytest.fixture()
def box(tmp_path):
    path = str(tmp_path / "box.usda")
    make_box_asset(path)
    body, info = stage_io.read_asset(path)
    return path, body, info


def drop_trace(body, placement, *, rest_z=None, sink=0.0, bounce_energy=0.0, rock=0.0, duration=3.0):
    """An analytic upright drop: free fall from the placement, then rest on the floor.

    sink: how far the lowest point ends below z=0 (penetration).
    bounce_energy: kinetic energy (J) injected at landing (an exploding contact).
    rock: an angular speed that never decays (a body that never settles).
    """
    t = np.arange(0.0, duration + DT / 2, DT)
    z0 = placement.position[2]
    lowest0 = float((body.hull_points @ checks.quat_to_matrix(placement.orientation.quat_xyzw).T)[:, 2].min())
    rest = rest_z if rest_z is not None else z0 - (z0 + lowest0) - sink
    t_contact = math.sqrt(2 * (z0 - rest) / G)
    pos = np.zeros((len(t), 3))
    vel = np.zeros((len(t), 3))
    pos[:, 0] = placement.position[0]
    falling = t < t_contact
    pos[:, 2] = np.where(falling, z0 - 0.5 * G * t ** 2, rest)
    vel[:, 2] = np.where(falling, -G * t, 0.0)
    if bounce_energy:
        v = math.sqrt(2 * bounce_energy / body.mass_kg)
        vel[~falling, 2] = v
        pos[~falling, 2] = rest + v * (t[~falling] - t_contact)
    quat = np.tile(placement.orientation.quat_xyzw, (len(t), 1))
    ang = np.zeros((len(t), 3))
    if rock:
        ang[~falling, 0] = rock
    return checks.Trace(t, pos, quat, vel, ang)


# ---------------------------------------------------------------- orientations and placement

def test_orientations_are_fixed_plus_seeded_and_deterministic():
    a = checks.drop_orientations(0)
    b = checks.drop_orientations(0)
    c = checks.drop_orientations(1)
    assert [o.name for o in a] == ["upright", "tilt_17_x", "side_x", "side_y", "upside_down", "random_0", "random_1"]
    assert [o.quat_xyzw for o in a] == [o.quat_xyzw for o in b]
    assert a[:5] == c[:5] and a[5:] != c[5:]
    for o in a:
        assert math.isclose(float(np.linalg.norm(o.quat_xyzw)), 1.0, abs_tol=1e-9)


def test_every_drop_starts_at_the_same_clearance_and_cannot_touch_another(box):
    _, body, _ = box
    placements = checks.place_drops(body, checks.drop_orientations(0))
    clearance = checks.THRESHOLDS["drop_clearance"].value
    for p in placements:
        world = body.hull_points @ checks.quat_to_matrix(p.orientation.quat_xyzw).T + np.asarray(p.position)
        assert math.isclose(float(world[:, 2].min()), clearance, abs_tol=1e-9)
    radius = float(np.linalg.norm(body.hull_points, axis=1).max())
    xs = [p.position[0] for p in placements]
    assert min(np.diff(xs)) > 2 * radius


def test_penetration_limit_scales_with_the_thinnest_dimension_inside_bounds():
    assert checks.penetration_limit([2.0, 2.0, 2.0]) == 0.01
    assert checks.penetration_limit([0.001, 1.0, 1.0]) == 0.002
    assert math.isclose(checks.penetration_limit([0.05, 1.0, 1.0]), 0.005)


def test_every_threshold_states_its_reason():
    for name, th in checks.THRESHOLDS.items():
        assert th.reason and len(th.reason) > 20, name
        assert th.unit, name


# ---------------------------------------------------------------- drop verdicts

def test_a_clean_drop_passes_and_reports_its_rest(box):
    _, body, _ = box
    p = checks.place_drops(body, checks.drop_orientations(0))[0]
    out = checks.analyze_drop(body, drop_trace(body, p))
    assert out["passed"] and out["causes"] == []
    assert out["fell"] and out["settled"]
    assert math.isclose(out["first_contact_s"], math.sqrt(2 * 0.2 / G), abs_tol=2 * DT)
    assert out["penetration_m"] < 1e-6 and out["energy_growth"] <= 1e-6
    assert out["rest_upright"] and out["rest_on_local_axis"] == "-z"


def test_sinking_past_the_limit_is_penetration(box):
    _, body, _ = box
    p = checks.place_drops(body, checks.drop_orientations(0))[0]
    out = checks.analyze_drop(body, drop_trace(body, p, sink=0.05))
    assert not out["passed"] and "penetrated_floor" in out["causes"]
    assert math.isclose(out["penetration_m"], 0.05, abs_tol=1e-6)


def test_a_small_sink_inside_the_limit_passes(box):
    _, body, _ = box
    p = checks.place_drops(body, checks.drop_orientations(0))[0]
    out = checks.analyze_drop(body, drop_trace(body, p, sink=0.001))
    assert out["passed"], out["causes"]


def _dip(trace, depth, start_s, length_s):
    """Push the body `depth` further into the floor for `length_s` from `start_s`."""
    pos = trace.pos.copy()
    during = (trace.t >= start_s) & (trace.t < start_s + length_s)
    pos[during, 2] -= depth
    return checks.Trace(trace.t, pos, trace.quat, trace.lin_vel, trace.ang_vel)


def test_a_brief_dip_at_impact_that_recovers_is_not_penetration(box):
    # Measured in Newton on a real export (a dog figure): its lowest point went
    # 1.36 cm under the floor for a few frames as it toppled onto its side at
    # 1.6 m/s, then rested 2.2 mm under it. That is contact compliance during
    # an impact, not a hull through the floor, and v1 failed it on the peak.
    _, body, _ = box
    p = checks.place_drops(body, checks.drop_orientations(0))[0]
    trace = drop_trace(body, p, sink=0.002)
    out = checks.analyze_drop(body, _dip(trace, 0.012, 0.5, 0.03))
    assert out["passed"], out["causes"]
    assert math.isclose(out["penetration_m"], 0.002, abs_tol=1e-6)
    assert math.isclose(out["peak_penetration_m"], 0.014, abs_tol=1e-6)


def test_resting_deeper_than_the_limit_is_penetration_even_without_a_peak(box):
    _, body, _ = box
    p = checks.place_drops(body, checks.drop_orientations(0))[0]
    out = checks.analyze_drop(body, drop_trace(body, p, sink=0.02))
    assert not out["passed"] and out["causes"] == ["penetrated_floor"]
    assert math.isclose(out["penetration_m"], 0.02, abs_tol=1e-6)


def test_a_part_pushed_far_through_the_floor_fails_even_when_it_comes_back(box):
    # A quarter of the thinnest side (5 cm for this 20 cm box) under the floor
    # at any instant is a hull passing through, whatever happens after.
    _, body, _ = box
    p = checks.place_drops(body, checks.drop_orientations(0))[0]
    out = checks.analyze_drop(body, _dip(drop_trace(body, p), 0.06, 0.5, 0.03))
    assert not out["passed"] and out["causes"] == ["penetrated_floor"]
    assert out["penetration_m"] < 1e-6
    assert math.isclose(out["peak_penetration_m"], 0.06, abs_tol=1e-6)
    assert math.isclose(out["pass_through_limit_m"], 0.05, abs_tol=1e-6)


def test_penetration_of_a_body_that_never_settles_is_read_over_the_last_window(box):
    _, body, _ = box
    p = checks.place_drops(body, checks.drop_orientations(0))[0]
    trace = drop_trace(body, p, sink=0.02, rock=0.5)
    window = trace.t >= trace.t[-1] - checks.THRESHOLDS["rest_window"].value
    pos = trace.pos.copy()
    pos[window, 2] += 0.02  # out of the floor only for the final half second
    out = checks.analyze_drop(body, checks.Trace(trace.t, pos, trace.quat, trace.lin_vel, trace.ang_vel))
    assert out["causes"] == ["did_not_settle"]
    assert out["penetration_m"] < 1e-6
    assert math.isclose(out["peak_penetration_m"], 0.02, abs_tol=1e-6)


def test_the_checker_version_names_the_rest_depth_rule():
    assert checks.CHECKER_VERSION == "threews.sim.check.v2"


def test_energy_gained_at_contact_is_an_explosion(box):
    _, body, _ = box
    p = checks.place_drops(body, checks.drop_orientations(0))[0]
    potential = body.mass_kg * G * p.position[2]
    out = checks.analyze_drop(body, drop_trace(body, p, bounce_energy=potential, duration=1.0))
    assert out["exploded"] and "exploded" in out["causes"]


def test_rocking_for_the_whole_run_did_not_settle(box):
    _, body, _ = box
    p = checks.place_drops(body, checks.drop_orientations(0))[0]
    out = checks.analyze_drop(body, drop_trace(body, p, rock=0.3))
    assert out["fell"] and not out["settled"]
    assert out["causes"] == ["did_not_settle"]


def test_a_body_that_never_moves_did_not_fall(box):
    _, body, _ = box
    p = checks.place_drops(body, checks.drop_orientations(0))[0]
    t = np.arange(0.0, 2.0, DT)
    still = checks.Trace(t, np.tile(p.position, (len(t), 1)), np.tile(p.orientation.quat_xyzw, (len(t), 1)),
                         np.zeros((len(t), 3)), np.zeros((len(t), 3)))
    out = checks.analyze_drop(body, still)
    assert out["causes"] == ["did_not_fall"]


def test_non_finite_state_is_an_explosion(box):
    _, body, _ = box
    p = checks.place_drops(body, checks.drop_orientations(0))[0]
    tr = drop_trace(body, p)
    tr.pos[50, 2] = np.nan
    out = checks.analyze_drop(body, tr)
    assert out["exploded"] and not out["finite"] and out["causes"] == ["exploded"]


# ---------------------------------------------------------------- engine combination

def _engine(passed, causes=()):
    return {"status": "ran", "passed": passed, "causes": list(causes)}


def test_engines_must_all_pass_and_disagreement_is_kept():
    agree = checks.combine_engines({"ovphysx": _engine(True), "newton": _engine(True)})
    assert agree["status"] == "passed" and agree["agreement"] is True
    split = checks.combine_engines({"ovphysx": _engine(True), "newton": _engine(False, ["did_not_settle"])})
    assert split["status"] == "failed" and split["agreement"] is False
    assert split["verdicts"] == {"ovphysx": True, "newton": False}
    assert split["advice"][0]["cause"] == "did_not_settle" and split["advice"][0]["try"]


def test_an_engine_that_did_not_run_is_left_out_not_counted_as_a_pass():
    one = checks.combine_engines({"ovphysx": {"status": "unavailable", "reason": "no GPU"}, "newton": _engine(False, ["exploded"])})
    assert one["status"] == "failed" and set(one["verdicts"]) == {"newton"}
    none = checks.combine_engines({"ovphysx": {"status": "unavailable", "reason": "no GPU"}})
    assert none["status"] == "unavailable" and "no GPU" in none["reason"]


def test_every_cause_the_checker_can_raise_has_advice():
    for cause in ("did_not_fall", "exploded", "penetrated_floor", "did_not_settle", "mass_not_imported",
                  "label_missing", "asset_has_no_label", "no_frames", "renderer_ignores_usd_semantics"):
        assert cause in checks.ADVICE, cause


# ---------------------------------------------------------------- sensors

def test_semantic_label_strings_parse_by_taxonomy():
    assert checks.parse_semantic_label("class: vase; category: container;") == {"class": ["vase"], "category": ["container"]}
    assert checks.parse_semantic_label("class:chair,seat") == {"class": ["chair", "seat"]}
    assert checks.parse_semantic_label("ground") == {"class": ["ground"]}
    assert checks.parse_semantic_label("") == {}


def test_sensor_verdict_needs_the_label_in_most_views():
    seen = [checks.SensorView(f"Cam_{i}", {"box": 500, "ground": 9000}, 262144) for i in range(6)]
    missed = [checks.SensorView(f"Cam_{i}", {"ground": 9000}, 262144) for i in range(6, 8)]
    ok = checks.sensor_verdict("box", seen + missed)
    assert ok["status"] == "passed" and ok["views_with_label"] == 6 and ok["views"] == 8
    bad = checks.sensor_verdict("box", seen[:5] + missed + [checks.SensorView("Cam_x", {"box": 10}, 262144)])
    assert bad["status"] == "failed" and bad["causes"] == ["label_missing"]
    assert checks.sensor_verdict("box", [])["causes"] == ["no_frames"]


def test_overall_status_lets_physics_lead():
    passed, failed = {"status": "passed"}, {"status": "failed"}
    off = {"status": "unavailable"}
    na = {"status": "not_applicable"}
    assert checks.overall_status(passed, off) == "passed"
    assert checks.overall_status(failed, {"status": "passed"}) == "failed"
    assert checks.overall_status(passed, failed) == "failed"
    assert checks.overall_status(na, {"status": "passed"}) == "passed"
    assert checks.overall_status(na, off) == "unavailable"
    assert checks.overall_status(off, off) == "unavailable"


def test_the_id_map_decoder_reads_class_ids_and_labels():
    labels = [b"class: box", b"class: ground"]
    data = b"".join(labels)
    offsets = np.array([0, len(labels[0]), len(data)], dtype=np.uint32)
    ids = np.array([[2, 0, 0, 0], [3, 0, 0, 0]], dtype=np.uint32)
    out = decode_id_map({"id": ids, "label_offsets": offsets, "label_data": np.frombuffer(data, dtype=np.uint8)})
    assert out == {2: "class: box", 3: "class: ground"}
    with pytest.raises(ValueError):
        decode_id_map({"id": ids, "label_offsets": offsets[:2], "label_data": np.frombuffer(data, dtype=np.uint8)})


# ---------------------------------------------------------------- stage reading

def test_read_asset_takes_mass_inertia_hulls_and_labels_from_the_exported_layout(box):
    _, body, info = box
    assert info.dynamic and not info.kinematic and not info.static_body
    assert info.label == "box" and info.category == "container"
    assert info.collision_meshes == 1 and info.exporter == "threews.usd.export.v1"
    assert math.isclose(body.mass_kg, 4.0)
    np.testing.assert_allclose(body.extent, [0.4, 0.3, 0.2], atol=1e-6)
    np.testing.assert_allclose(body.center_of_mass, [0.0, 0.0, 0.1], atol=1e-6)
    assert body.diagonal_inertia[2] > body.diagonal_inertia[0]


def test_static_and_kinematic_assets_are_not_dropped(tmp_path):
    static, info_s = stage_io.read_asset(make_box_asset(str(tmp_path / "s.usda"), rigid=False, static_body=True))
    kin, info_k = stage_io.read_asset(make_box_asset(str(tmp_path / "k.usda"), kinematic=True))
    assert static is None and info_s.static_body and not info_s.dynamic
    assert kin is None and info_k.kinematic


# ---------------------------------------------------------------- scene authoring

def test_physics_scene_references_the_asset_once_per_drop_over_a_labelled_ground(box, tmp_path):
    path, body, _ = box
    placements = checks.place_drops(body, checks.drop_orientations(0))
    scene = str(tmp_path / "physics.usda")
    bodies = stage_io.write_physics_scene(path, placements, scene)
    stage = Usd.Stage.Open(scene)
    assert UsdGeom.GetStageUpAxis(stage) == UsdGeom.Tokens.z
    assert len(bodies) == len(placements)
    for b, p in zip(bodies, placements):
        prim = stage.GetPrimAtPath(b)
        assert prim.HasAPI(UsdPhysics.RigidBodyAPI)
        xf = UsdGeom.Xformable(prim).ComputeLocalToWorldTransform(Usd.TimeCode.Default())
        np.testing.assert_allclose(list(xf.ExtractTranslation()), p.position, atol=1e-5)
    ground = stage.GetPrimAtPath("/World/Ground")
    assert ground.HasAPI(UsdPhysics.CollisionAPI)
    assert list(ground.GetAttribute("semantics:labels:class").Get()) == [stage_io.GROUND_LABEL]
    assert any(p.IsA(UsdPhysics.Scene) for p in stage.Traverse())


def test_sensor_scene_aims_every_camera_at_the_asset(box, tmp_path):
    path, body, _ = box
    scene = str(tmp_path / "sensors.usda")
    products = stage_io.write_sensor_scene(path, body.hull_points, scene)
    stage = Usd.Stage.Open(scene)
    assert len(products) == stage_io.CAMERA_RING
    center = (body.hull_points.min(axis=0) + body.hull_points.max(axis=0)) / 2
    for product in products:
        prim = stage.GetPrimAtPath(product)
        cam_path = prim.GetRelationship("camera").GetTargets()[0]
        names = [stage.GetPrimAtPath(t).GetAttribute("sourceName").Get()
                 for t in prim.GetRelationship("orderedVars").GetTargets()]
        assert names == list(stage_io.RENDER_VARS)
        xf = UsdGeom.Xformable(stage.GetPrimAtPath(cam_path)).ComputeLocalToWorldTransform(Usd.TimeCode.Default())
        eye = np.array(xf.ExtractTranslation())
        forward = -np.array(xf.ExtractRotationMatrix().GetRow(2))  # USD cameras look down -Z
        to_target = (center - eye) / np.linalg.norm(center - eye)
        assert float(forward @ to_target) > 0.995


def test_sensor_scene_can_add_the_legacy_label_for_the_diagnosis(box, tmp_path):
    path, body, _ = box
    scene = str(tmp_path / "legacy.usda")
    stage_io.write_sensor_scene(path, body.hull_points, scene, legacy_label="box")
    text = open(scene).read()
    assert "SemanticsAPI:class" in text and '"box"' in text


def test_the_thresholds_record_is_json(box):
    json.dumps(checks.thresholds_record())


# ---------------------------------------------------------------- one real engine run (opt in)

@pytest.mark.skipif(os.environ.get("SIM_VALIDATE_NEWTON") != "1", reason="set SIM_VALIDATE_NEWTON=1 for a real Newton drop")
def test_newton_drops_the_box_and_it_settles_in_every_orientation(box):
    import engine_newton

    path, body, _ = box
    placements = checks.place_drops(body, checks.drop_orientations(0))
    out = engine_newton.run(path, placements)
    drops = [checks.analyze_drop(body, tr) for tr in out["traces"]]
    assert all(d["passed"] for d in drops), [d["causes"] for d in drops]
    assert all(abs(m - 4.0) < 1e-3 for m in out["imported_mass_kg"])
