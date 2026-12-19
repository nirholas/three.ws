"""The prompts carry the facts and rules the model can't see for itself."""

from __future__ import annotations

import json
from pathlib import Path

from photo_to_part import prompts
from photo_to_part.spec import PartSpec

BRACKET = Path(__file__).parent / "fixtures" / "bracket"


def _spec() -> PartSpec:
    record = json.loads((BRACKET / "read.json").read_text(encoding="utf-8"))
    return PartSpec.model_validate(record["response"])


def test_write_rules_warn_that_shapes_made_in_a_builder_are_added() -> None:
    # A cutter built inside `with BuildPart()` is added to the part before it is subtracted:
    # grok-4.7 did this on the 2020 extrusion and left a 20 mm pin under the part.
    assert "mode=Mode.PRIVATE" in prompts.WRITE_SYSTEM
    assert "added to the part at once" in prompts.WRITE_SYSTEM


def test_review_gets_the_measured_size_and_the_lowest_point() -> None:
    spec = _spec()
    text = prompts.review_prompt(
        spec, "result = None", [1], ((-10.0, -10.0, -21.0), (10.0, 10.0, 40.0))
    )
    assert "20.0 x 20.0 x 61.0 mm" in text
    assert "from Z = -21.0 to Z = 40.0" in text
    want = spec.overall_mm
    assert f"{want.x:g} x {want.y:g} x {want.z:g} mm" in text
    assert "below Z = 0" in text


def test_review_never_prints_minus_zero() -> None:
    text = prompts.review_prompt(
        _spec(), "result = None", [], ((0.0, 0.0, -0.0001), (5.0, 5.0, 5.0))
    )
    assert "-0.0" not in text and "from Z = 0.0 to Z = 5.0" in text
