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
