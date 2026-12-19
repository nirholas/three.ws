"""eval/score.py and eval/run.py: scores round-trip, parameters match the right feature, and
replayed runs are labelled by where their answers came from."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path
from typing import Any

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


def test_hand_authored_fixture_names_still_match() -> None:
    assert _matches("608-bearing", {"outer_d": 22.0, "bore_d": 8.0, "width": 7.0}) == {
        "bore": "bore_d",
        "outer diameter": "outer_d",
        "width": "width",
    }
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
