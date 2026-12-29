"""Real Newton drops, and the command line's exit codes.

The first run compiles Warp's CPU kernels, which takes a few minutes.
"""

from __future__ import annotations

import json

import numpy as np
import pytest
from pxr import Gf, Usd, UsdGeom

import checks
import simulate
from fixtures import make_box_asset


def test_newton_drops_the_box_and_it_settles_in_every_orientation(tmp_path, capfd):
    path = make_box_asset(str(tmp_path / "box.usda"))
    assert simulate.main([path]) == 0
    report = json.loads(capfd.readouterr().out)  # nothing but the report on stdout
    assert report["status"] == "passed" and report["causes"] == [], report["causes"]
    assert report["summary"]["drops_passed"] == report["summary"]["drops"] == 7
    assert report["engine"]["name"] == "newton"


def test_a_file_with_only_a_mass_and_a_moved_root_is_judged_like_any_other(tmp_path):
    path = make_box_asset(str(tmp_path / "box.usda"), mass_only=True)
    stage = Usd.Stage.Open(path)
    root = UsdGeom.Xformable(stage.GetDefaultPrim())
    root.AddTranslateOp().Set(Gf.Vec3d(3.0, 0.0, -1.0))
    root.AddRotateXOp().Set(90.0)
    stage.GetRootLayer().Save()
    report = simulate.simulate(path)
    assert report["status"] == "passed", report["causes"]
    # Same poses as an unmoved box: the upright drop lands flat on its base.
    assert report["drops"][0]["rest_on_local_axis"] == "-z" and report["drops"][0]["rest_upright"]
    np.testing.assert_allclose(report["body"]["center_of_mass_m"], [0.0, 0.0, 0.1], atol=1e-3)


def _never_lands(path, placements, time_limit=None):
    t = np.arange(0.0, 1.0, 0.01)
    still = [checks.Trace(t, np.tile(p.position, (len(t), 1)), np.tile(p.orientation.quat_xyzw, (len(t), 1)),
                          np.zeros((len(t), 3)), np.zeros((len(t), 3))) for p in placements]
    return {"traces": still, "engine": {"name": "stub"},
            "imported": {"mass_kg": [4.0] * len(placements), "center_of_mass": None, "inertia": None}}


def test_a_failed_drop_exits_1(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(simulate.engine_newton, "run", _never_lands)
    assert simulate.main([make_box_asset(str(tmp_path / "box.usda"))]) == 1
    report = json.loads(capsys.readouterr().out)
    assert report["status"] == "failed" and report["causes"] == ["did_not_fall"]
    assert report["advice"][0]["try"]


def test_a_mass_the_engine_read_differently_fails(tmp_path, monkeypatch):
    monkeypatch.setattr(simulate.engine_newton, "run", _never_lands)
    report = simulate.simulate(make_box_asset(str(tmp_path / "box.usda"), mass=5.0))
    assert "mass_not_imported" in report["causes"]


def test_nothing_checked_never_exits_as_a_pass(tmp_path, monkeypatch, capsys):
    def broken(*args, **kwargs):
        raise RuntimeError("no engine here")

    monkeypatch.setattr(simulate.engine_newton, "run", broken)
    assert simulate.main([make_box_asset(str(tmp_path / "box.usda"))]) == 2
    assert json.loads(capsys.readouterr().out)["status"] == "unavailable"
    assert simulate.main([make_box_asset(str(tmp_path / "wall.usda"), rigid=False)]) == 2
    assert json.loads(capsys.readouterr().out)["status"] == "not_applicable"
    assert simulate.main([str(tmp_path / "missing.usda")]) == 2
    assert "cannot check" in capsys.readouterr().err
