from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import BaseModel, ValidationError

from photo_to_part.spec import CadProgram, PartSpec, Review, Revision

READ = Path(__file__).parent / "fixtures" / "bracket" / "read.json"


def spec() -> PartSpec:
    return PartSpec.model_validate(json.loads(READ.read_text())["response"])


def test_fixture_spec_is_valid() -> None:
    assert spec().check() == []
    assert len(spec().dimensions()) == 7


def test_check_finds_bad_names_duplicates_and_ranges() -> None:
    data = json.loads(READ.read_text())["response"]
    dims = data["features"][0]["dimensions"]
    dims[0]["name"] = "Base Length"
    dims[1]["name"] = "plate_t"  # also used by dims[2]
    dims[2]["value_mm"] = 5000
    dims[2]["confidence"] = 1.5
    problems = PartSpec.model_validate(data).check()
    assert any("not snake_case" in p for p in problems)
    assert any("used twice" in p for p in problems)
    assert any("out of range" in p for p in problems)
    assert any("between 0 and 1" in p for p in problems)


def test_a_shared_parameter_may_repeat_with_the_same_value() -> None:
    # Live grok-4.20-0309-reasoning, 2026-12-19: both flanges list plate_t = 5 and both holes
    # hole_d = 5. That is one parameter, not a conflict.
    data = json.loads(READ.read_text())["response"]
    first = data["features"][0]["dimensions"][0]
    data["features"][1]["dimensions"].append(dict(first))
    assert PartSpec.model_validate(data).check() == []
    data["features"][1]["dimensions"][-1]["value_mm"] = first["value_mm"] + 1
    problems = PartSpec.model_validate(data).check()
    assert problems == [
        f"dimension name {first['name']!r} is used twice, with different values "
        f"({first['value_mm']:g} and {first['value_mm'] + 1:g} mm)"
    ]


def test_enums_are_enforced() -> None:
    data = json.loads(READ.read_text())["response"]
    data["features"][0]["dimensions"][0]["source"] = "guessed"
    with pytest.raises(ValidationError):
        PartSpec.model_validate(data)
    with pytest.raises(ValidationError):
        Review.model_validate(
            {"summary": "", "mismatches": [{"feature": "a", "kind": "bent", "severity": "high",
             "description": "", "parameter": "", "suggested_value_mm": None}]}
        )  # fmt: skip


@pytest.mark.parametrize("model", [PartSpec, CadProgram, Revision, Review])
def test_schemas_avoid_keywords_structured_output_may_not_support(model: type[BaseModel]) -> None:
    schema = json.dumps(model.model_json_schema())
    for keyword in ("minimum", "maximum", "pattern", "minLength", "maxLength", "format"):
        assert f'"{keyword}"' not in schema


def test_review_high() -> None:
    review = Review.model_validate(
        json.loads((READ.parent / "review-1.json").read_text())["response"]
    )
    assert [m.parameter for m in review.high()] == ["upright_h"]


def test_a_position_may_be_zero_or_negative() -> None:
    # Live grok-4.7 on a gusset shelf bracket, 2026-12-20: brace_shelf_y = -20 mm and
    # shelf_tip_hole_y = -113 mm are coordinates, and the run stopped after a paid read.
    data = json.loads(READ.read_text())["response"]
    dims = data["features"][0]["dimensions"]
    dims[0]["value_mm"] = -20
    dims[1]["value_mm"] = 0
    assert PartSpec.model_validate(data).check() == []
