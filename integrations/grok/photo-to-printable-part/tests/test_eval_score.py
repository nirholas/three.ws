"""eval/score.py and eval/run.py: scores round-trip, parameters match the right feature, and
replayed runs are labelled by where their answers came from."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parent.parent


def _score_module() -> Any:
    spec = importlib.util.spec_from_file_location("eval_score", ROOT / "eval" / "score.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["eval_score"] = module
    spec.loader.exec_module(module)
    return module


def test_score_round_trips_through_json() -> None:
    score = _score_module()
    original = score.Score(
        object="m8-washer",
        found=2,
        features=3,
        mean_error_pct=1.5,
        max_error_pct=3.0,
        bbox_error_pct=0.4,
        printable=True,
        rounds=2,
        final_round=1,
        cost_usd=0.41,
        cost_source="api",
        seconds=1234.5,
        details=[score.FeatureScore("hole", 8.4, "hole_d", 8.5, 1.2)],
    )
    loaded = score.Score.from_dict(json.loads(json.dumps(original.to_dict())))
    assert loaded == original
    assert isinstance(loaded.details[0], score.FeatureScore)


def _truth(obj: str) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(
        (ROOT / "eval" / "objects" / obj / "truth.json").read_text(encoding="utf-8")
    )
    return data


def _matches(obj: str, parameters: dict[str, float]) -> dict[str, str]:
    score = _score_module()
    found = {}
    for feature in _truth(obj)["features"]:
        hit = score.match(feature, parameters)
        found[feature["name"]] = hit[0] if hit else ""
    return found


def test_edge_treatments_and_allowances_are_never_a_feature() -> None:
    score = _score_module()
    feature = {"name": "width", "truth_mm": 7.0, "patterns": ["width", "_w$"]}
    for helper in ("od_chamfer_w", "edge_fillet_w", "slide_clearance_w", "lip_gap_w"):
        assert score.match(feature, {helper: 0.5}) is None
    assert score.match(feature, {"od_chamfer_w": 0.5, "ring_w": 7.0}) == ("ring_w", 7.0)


def test_bearing_names_from_a_live_run_match_the_right_features() -> None:
    # Parameter names grok-4.7 used for the 608 in eval/recordings/20261219-092948.
    live = {
        "od_d": 22.0,
        "axial_l": 7.0,
        "bore_d": 8.0,
        "od_chamfer_w": 0.5,
        "bore_chamfer_w": 0.5,
        "inner_race_od": 12.0,
        "outer_race_id": 18.0,
    }
    assert _matches("608-bearing", live) == {
        "bore": "bore_d",
        "outer diameter": "od_d",
        "width": "axial_l",
    }


def test_extrusion_length_along_z_is_its_height() -> None:
    # The truth CAD extrudes the 40 mm length along Z; a model that names the depth body_l
    # and the Z extent body_h has the length in body_h.
    assert (
        _matches("2020-extrusion", {"body_w": 20.0, "body_l": 20.0, "body_h": 40.0})["length"]
        == "body_h"
    )
    assert _matches("2020-extrusion", {"profile_w": 20.0, "length": 40.0})["length"] == "length"


def test_hole_spacing_is_not_the_hole() -> None:
    # Names grok-4.7 used for the NEMA 17 plate: the spacing must not stand in for the screw hole.
    live = {
        "plate_w": 42.3,
        "plate_l": 42.3,
        "plate_t": 4.0,
        "corner_r": 5.0,
        "pilot_hole_d": 23.0,
        "mounting_hole_spacing": 31.0,
        "mounting_hole_d": 3.4,
    }
    found = _matches("nema17-plate", live)
    assert found["screw hole"] == "mounting_hole_d"
    assert found["hole spacing"] == "mounting_hole_spacing"
    assert found["pilot hole"] == "pilot_hole_d"


def test_a_shelf_pin_rest_may_be_called_a_tab() -> None:
    live = {
        "pin_d": 5.0,
        "pin_l": 14.2,
        "tab_w": 5.0,
        "tab_l": 7.6,
        "collar_d": 7.2,
        "collar_t": 0.8,
    }
    assert _matches("shelf-pin", live)["rest length"] == "tab_l"


def test_hand_authored_fixture_names_still_match() -> None:
    assert _matches("608-bearing", {"outer_d": 22.0, "bore_d": 8.0, "width": 7.0}) == {
        "bore": "bore_d",
        "outer diameter": "outer_d",
        "width": "width",
    }
    assert (
        _matches(
            "nema17-plate",
            {
                "plate_w": 42.3,
                "plate_t": 4.0,
                "corner_r": 4.0,
                "hole_spacing": 31.0,
                "screw_hole_d": 3.0,
                "pilot_d": 22.0,
            },
        )["screw hole"]
        == "screw_hole_d"
    )
    assert (
        _matches(
            "shelf-pin",
            {
                "pin_d": 5.0,
                "pin_l": 8.0,
                "collar_d": 7.0,
                "collar_t": 1.0,
                "rest_d": 5.0,
                "rest_l": 8.0,
            },
        )["rest length"]
        == "rest_l"
    )
    assert _matches("m8-washer", {"outer_d": 16.0, "inner_d": 8.4, "washer_t": 1.6}) == {
        "inner diameter": "inner_d",
        "outer diameter": "outer_d",
        "thickness": "washer_t",
    }


def _run_module() -> Any:
    _score_module()
    spec = importlib.util.spec_from_file_location("eval_run", ROOT / "eval" / "run.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_replays_are_labelled_by_where_the_answers_came_from() -> None:
    run = _run_module()
    recordings = Path("eval/recordings/20261219-092948")
    label, name = run.replay_label({"live"}, recordings, "grok-4.7")
    assert label.startswith("Replay of live recordings in 20261219-092948") and "grok-4.7" in label
    assert name == "results-replay"
    label, name = run.replay_label({"live", "authored"}, recordings, "grok-4.7")
    assert "mixed" in label and name == "results-replay"
    label, name = run.replay_label({"authored"}, Path("eval/fixtures"), "grok-4.7")
    assert "hand-authored" in label and name == "results-offline"


def test_a_replay_with_no_answers_never_overwrites_the_offline_results() -> None:
    run = _run_module()
    label, name = run.replay_label(set(), Path("eval/recordings/2026121-092948"), "grok-4.7")
    assert name == "results-replay" and "no recorded answers" in label


def test_a_hole_sized_for_clearance_is_still_a_dimension() -> None:
    score = _score_module()
    feature = {"name": "screw hole", "truth_mm": 3.4, "patterns": ["screw", "m3"]}
    assert score.match(feature, {"screw_clearance_d": 3.4}) == ("screw_clearance_d", 3.4)
    assert score.match(feature, {"screw_clearance": 0.3}) is None
    assert score.match(feature, {"screw_chamfer_d": 4.0}) is None


def test_a_part_that_fails_oddly_keeps_its_spend(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    # An error the runner doesn't expect (here a KeyError) must end only that part, with its
    # spend still reported, so the parent can add it to the ledger and the pool goes on.
    run = _run_module()

    def failing_run(request: object, model: Any, say: object) -> None:
        model.inner.budget.spent_usd = 0.3
        raise KeyError("surprise")

    monkeypatch.setattr(run, "run", failing_run)
    outcome = run.run_object(
        ROOT / "eval" / "objects" / "m8-washer",
        True,
        ROOT / "eval" / "fixtures",
        "grok-4.7",
        1.0,
        "stamp",
        tmp_path / "out",
        False,
        tmp_path / "recordings",
    )
    assert outcome["error"].startswith("KeyError") and outcome["spent"] == 0.3


def test_a_spend_ledger_of_your_own(tmp_path: Path) -> None:
    run = _run_module()
    ledger = tmp_path / "ledgers" / "mine.json"
    assert run.spent_so_far(ledger) == 0.0
    run.record_spend(0.25, "first", ledger)
    run.record_spend(0.5, "second", ledger)
    assert run.spent_so_far(ledger) == 0.75
    assert [r["note"] for r in json.loads(ledger.read_text())["runs"]] == ["first", "second"]


def test_a_centre_bore_is_not_the_centre_boss() -> None:
    # Live grok-4.7, 2026-12-19: center_bore_d = 4.2 was exact, but "center" matched
    # center_boss_w = 8.5 first and scored a 102% error.
    params = {"profile_w": 20.0, "center_boss_w": 8.5, "slot_mouth_w": 6.0, "center_bore_d": 4.2}
    assert _matches("2020-extrusion", params)["centre bore"] == "center_bore_d"
