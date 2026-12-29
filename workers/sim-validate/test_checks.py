"""Tests for the verdicts and the stage reader. No physics engine needed.

The traces here are written by hand from the equations of motion, so every
verdict is checked against a case whose right answer is known.
"""

from __future__ import annotations

import json
import math

import numpy as np
import pytest
from pxr import Gf, Usd, UsdGeom, UsdPhysics

import checks
import stage_io
from fixtures import make_box_asset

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
    # A toppling body can go a centimeter under for a few frames. That is
    # contact compliance during an impact, not a hull through the floor.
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


def test_every_cause_a_drop_can_raise_has_advice():
    causes = ("did_not_fall", "exploded", "penetrated_floor", "did_not_settle", "mass_not_imported")
    assert [a["cause"] for a in checks.advice_for(causes)] == list(causes)


# ---------------------------------------------------------------- stage reading

def _edit(path, change):
    stage = Usd.Stage.Open(path)
    change(stage)
    stage.GetRootLayer().Save()
    return path


def test_read_asset_takes_mass_inertia_hulls_and_labels(box):
    _, body, info = box
    assert info.dynamic and not info.kinematic
    assert info.label == "box" and info.category == "container"
    assert info.collision_meshes == 1
    assert math.isclose(body.mass_kg, 4.0)
    np.testing.assert_allclose(body.extent, [0.4, 0.3, 0.2], atol=1e-6)
    np.testing.assert_allclose(body.center_of_mass, [0.0, 0.0, 0.1], atol=1e-6)
    np.testing.assert_allclose(np.diag(body.inertia), [4 / 12 * 0.13, 4 / 12 * 0.2, 4 / 12 * 0.25], atol=1e-6)


def test_values_left_to_the_engine_are_not_read_as_numbers(tmp_path):
    body, _ = stage_io.read_asset(make_box_asset(str(tmp_path / "m.usda"), mass_only=True))
    assert body.mass_kg == 4.0 and body.center_of_mass is None and body.inertia is None


def test_static_and_kinematic_assets_are_not_dropped(tmp_path):
    static, info_s = stage_io.read_asset(make_box_asset(str(tmp_path / "s.usda"), rigid=False))
    kin, info_k = stage_io.read_asset(make_box_asset(str(tmp_path / "k.usda"), kinematic=True))
    assert static is None and not info_s.dynamic and not info_s.kinematic
    assert kin is None and info_k.kinematic


@pytest.mark.parametrize("change, message", [
    (lambda s: UsdGeom.SetStageUpAxis(s, UsdGeom.Tokens.y), "Y-up"),
    (lambda s: s.ClearMetadata("upAxis"), "Y-up"),
    (lambda s: UsdGeom.SetStageMetersPerUnit(s, 0.01), "metersPerUnit = 0.01"),
    (lambda s: s.ClearMetadata("metersPerUnit"), "does not set metersPerUnit"),
    (lambda s: UsdPhysics.SetStageKilogramsPerUnit(s, 0.001), "kilogramsPerUnit = 0.001"),
    (lambda s: UsdGeom.Xformable(s.GetDefaultPrim()).AddScaleOp().Set(Gf.Vec3f(2, 2, 2)), "scaled"),
    (lambda s: UsdPhysics.CollisionAPI.Apply(UsdGeom.Cube.Define(s, "/Box/Extra").GetPrim()), "only mesh colliders"),
    (lambda s: UsdPhysics.RigidBodyAPI.Apply(UsdGeom.Xform.Define(s, "/Box/Lid").GetPrim()), "/Box/Lid moves"),
    (lambda s: s.GetDefaultPrim().RemoveProperty("physics:mass"), "no authored physics:mass"),
])
def test_files_that_would_get_a_wrong_verdict_are_refused(box, change, message):
    with pytest.raises(ValueError, match=message):
        stage_io.read_asset(_edit(box[0], change))


def test_a_file_openusd_cannot_open_is_a_clear_error(tmp_path):
    bad = tmp_path / "bad.usda"
    bad.write_text("not a stage")
    with pytest.raises(ValueError, match="could not open"):
        stage_io.read_asset(str(bad))


def test_the_thresholds_record_is_json():
    json.dumps(checks.thresholds_record())
