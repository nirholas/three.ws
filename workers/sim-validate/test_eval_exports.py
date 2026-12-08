"""The evaluation harness's sampling and id reading (eval_exports.py).

The sample decides which creations the evaluation measures, so its rules are
pinned here: one creation per distinct prompt, a cap per exporter group,
unclassifiable prompts left out, and both id file formats accepted. The
classifier is the exporter's real one (workers/usd-export/semantics.py).
"""

from __future__ import annotations

import json

import eval_exports


def _creation(n: int, prompt: str, category: str | None = None) -> dict:
    return {"id": f"c{n}", "prompt": prompt, "model_category": category}


def test_balance_caps_each_group_and_keeps_archive_order():
    classify = eval_exports._exporter_classify()
    creations = [
        _creation(1, "a wooden dining chair"),
        _creation(2, "a leather armchair"),
        _creation(3, "an oak bookshelf"),
        _creation(4, "a ceramic coffee mug"),
    ]
    picked = eval_exports.balance(creations, classify, per_group=2)
    furniture = [p["id"] for p in picked if p["group"] == "furniture"]
    assert furniture == ["c1", "c2"]  # newest first, third furniture prompt over the cap
    assert {p["group"] for p in picked} >= {"furniture"}
    for p in picked:
        assert set(p) == {"id", "prompt", "category", "label", "group"}


def test_balance_drops_repeated_prompts_and_unclassifiable_ones():
    classify = eval_exports._exporter_classify()
    creations = [
        _creation(1, "A wooden dining chair"),
        _creation(2, "a wooden dining chair  "),  # same prompt, other case and spacing
        _creation(3, ""),
        _creation(4, "zxqv plorb"),  # no class word: the exporter's generic default
    ]
    picked = eval_exports.balance(creations, classify, per_group=25)
    assert [p["id"] for p in picked] == ["c1"]
    assert classify("zxqv plorb", None).source == "default"


def test_balance_groups_by_the_exporters_class_not_the_forge_category():
    classify = eval_exports._exporter_classify()
    expected = classify("a red sports car", "furniture").cls
    picked = eval_exports.balance([_creation(1, "a red sports car", "furniture")], classify, per_group=5)
    assert picked[0]["group"] == expected.group
    assert picked[0]["label"] == expected.label
    assert picked[0]["category"] == "furniture"


def test_read_ids_accepts_a_sample_file(tmp_path):
    sample = [{"id": "a", "prompt": "p", "category": None, "label": "chair", "group": "furniture"}]
    path = tmp_path / "sample.json"
    path.write_text(json.dumps(sample))
    assert eval_exports._read_ids(str(path)) == sample


def test_read_ids_accepts_one_id_per_line(tmp_path):
    path = tmp_path / "ids.txt"
    path.write_text("a1\n\n  b2 \nc3\n")
    assert eval_exports._read_ids(str(path)) == [{"id": "a1"}, {"id": "b2"}, {"id": "c3"}]


def _section(per_orientation: list[dict]) -> dict:
    return {
        "status": "done",
        "physics": {
            "status": "failed",
            "causes": ["did_not_settle"],
            "engines": {"newton": {"status": "ran", "version": "1.8.0", "passed": False, "drops": 2,
                                   "drops_passed": 1, "causes": ["did_not_settle"], "wall_s": 12.5,
                                   "device": "cpu", "per_orientation": per_orientation}},
        },
        "sensors": {},
    }


_EXPORT = {"task": "t1", "group": "bag", "label": "backpack", "usd_url": "https://example.invalid/a.usd"}


def test_row_keeps_each_failed_drop_and_why():
    section = _section([
        {"orientation": "upright", "passed": True, "causes": [], "penetration_m": 0.0003,
         "penetration_limit_m": 0.01, "final_linear_speed_m_s": 0.0, "final_angular_speed_rad_s": 0.0},
        {"orientation": "side_y", "passed": False, "causes": ["did_not_settle"], "penetration_m": 0.00107,
         "penetration_limit_m": 0.01, "final_linear_speed_m_s": 0.00126, "final_angular_speed_rad_s": 0.00367,
         "rest_on_local_axis": "+y", "time_to_rest_s": None},
    ])
    newton = eval_exports._row(_EXPORT, section)["physics"]["engines"]["newton"]
    assert newton["failed_drops"] == [{
        "orientation": "side_y", "causes": ["did_not_settle"], "penetration_m": 0.00107,
        "penetration_limit_m": 0.01, "final_linear_speed_m_s": 0.00126, "final_angular_speed_rad_s": 0.00367,
    }]
    assert "per_orientation" not in newton


def test_report_counts_failed_drops_by_orientation_and_cause():
    failed = {"orientation": "side_y", "passed": False, "causes": ["did_not_settle"]}
    rows = [eval_exports._row(_EXPORT, _section([failed])), eval_exports._row({**_EXPORT, "task": "t2"}, _section([
        {"orientation": "side_y", "passed": False, "causes": ["did_not_settle", "penetrated_floor"]},
        {"orientation": "upside_down", "passed": False, "causes": ["penetrated_floor"]},
    ]))]
    meta = {"checker": "threews.sim.check.v1", "seed": 7, "engines": ["newton"], "sensors": False, "mode": "local"}
    text = eval_exports.report(rows, meta)
    assert "| newton | side_y | 2 | did_not_settle 2, penetrated_floor 1 |" in text
    assert "| newton | upside_down | 1 | penetrated_floor 1 |" in text
