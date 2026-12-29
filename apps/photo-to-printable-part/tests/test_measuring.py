"""Reading sizes from photos: pixel evidence, honest labels, and the outline check in reviews."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
import trimesh
from PIL import Image as PILImage

from photo_to_part import grok, prompts
from photo_to_part.materials import get_material
from photo_to_part.params import parse_known
from photo_to_part.photos import load_photo
from photo_to_part.pipeline import keep_walls_printable, read_parts
from photo_to_part.render import (
    MARGIN,
    Camera,
    crop_like_render,
    outline_box,
    photo_like,
    render,
)
from photo_to_part.spec import (
    ASSUMED_CONFIDENCE_CAP,
    Dimension,
    Mismatch,
    PartSpec,
    PixelSpan,
    Review,
)

BRACKET = Path(__file__).parent / "fixtures" / "bracket"
PETG = get_material("PETG")


def _spec() -> PartSpec:
    record = json.loads((BRACKET / "read.json").read_text(encoding="utf-8"))
    return PartSpec.model_validate(record["response"])


def _bar() -> trimesh.Trimesh:
    bar: trimesh.Trimesh = trimesh.creation.box(extents=(40.0, 10.0, 10.0))
    return bar


# --- honest labels --------------------------------------------------------------------------


def test_a_hidden_size_is_assumed_with_low_confidence_whatever_the_answer_says() -> None:
    # A model can return a high confidence for a size no photo shows; settle() caps it.
    spec = _spec()
    hidden, standard, seen = spec.dimensions()[1:4]
    hidden.visibility, hidden.source, hidden.confidence = "hidden", "derived", 0.9
    standard.source, standard.confidence = "assumed", 0.86
    seen.visibility, seen.source, seen.confidence = "across", "derived", 0.8
    spec.settle()
    assert (hidden.source, hidden.confidence) == ("assumed", ASSUMED_CONFIDENCE_CAP)
    assert standard.confidence == ASSUMED_CONFIDENCE_CAP
    assert (seen.source, seen.confidence) == ("derived", 0.8)
    asked = [d.name for d in spec.to_measure()]
    assert hidden.name in asked and standard.name in asked and seen.name not in asked


def test_a_measured_size_is_never_on_the_list_to_measure() -> None:
    spec = _spec()
    given = next(d for d in spec.dimensions() if d.source == "measured")
    given.confidence = 0.1
    assert given.name not in [d.name for d in spec.to_measure()]


def test_grok_is_asked_for_the_pixel_evidence_but_older_answers_still_load() -> None:
    schema = PartSpec.model_json_schema()["$defs"]
    assert {"visibility", "span"} <= set(schema["Dimension"]["required"])
    assert "part_box" in schema["PhotoView"]["required"]
    old = Dimension.model_validate(
        {"name": "a", "value_mm": 1, "source": "derived", "confidence": 0.5, "basis": "x"}
    )
    assert old.visibility == "unstated" and old.span is None
    assert PixelSpan(photo=1, x1=0, y1=0, x2=3, y2=4).length() == 5


# --- what the read step sends ---------------------------------------------------------------


def test_the_read_step_sends_each_photo_its_size_and_how_to_measure() -> None:
    photo = load_photo(BRACKET / "photo-1.jpg", 1)
    parts = read_parts([photo], [parse_known("hole diameter = 5 mm")], "", PETG)
    assert [p.label for p in parts if isinstance(p, grok.Image)] == ["Photo 1:"]
    text = parts[-1]
    assert isinstance(text, str)
    assert f"photo 1 is {photo.width} x {photo.height}" in text
    assert "don't judge proportions by eye" in text
    assert f"at most {ASSUMED_CONFIDENCE_CAP:g}" in text


# --- the review's comparison ----------------------------------------------------------------


def test_the_cropped_photo_is_framed_like_the_render() -> None:
    camera = Camera(30, 25, perspective=True)
    photo = photo_like(_bar(), camera, 512, color=(20, 200, 20))
    pixels = np.asarray(photo).astype(int)
    part = pixels[..., 1] - pixels[..., 0] > 30  # the part is green, the desk is not
    ys, xs = np.nonzero(part)
    box = (float(xs.min()), float(ys.min()), float(xs.max() + 1), float(ys.max() + 1))
    cut = crop_like_render(photo, box, 256)
    assert cut is not None
    c = np.asarray(cut).astype(int)
    cols = np.nonzero((c[..., 1] - c[..., 0] > 30).any(axis=0))[0]
    drawn = np.asarray(render(_bar(), camera, 256)).astype(int)
    drawn_cols = np.nonzero((np.abs(drawn - drawn[0, 0]).max(axis=2) > 20).any(axis=0))[0]
    assert abs(cols.min() - drawn_cols.min()) <= 3 and abs(cols.max() - drawn_cols.max()) <= 3
    assert abs(cols.min() - 256 * MARGIN) <= 4
    width, height = outline_box(_bar(), 30, 25)
    assert width / height == pytest.approx((box[2] - box[0]) / (box[3] - box[1]), rel=0.03)


def test_an_unusable_box_is_not_cropped() -> None:
    photo = PILImage.new("RGB", (400, 300))
    assert crop_like_render(photo, (100, 100, 100, 100)) is None
    assert crop_like_render(photo, (300, 200, 100, 50)) is None
    assert crop_like_render(photo, (900, 900, 990, 990)) is None


def test_the_review_is_told_how_far_the_outlines_differ() -> None:
    # A review by eye can miss a part drawn at the wrong proportions, so it gets the numbers.
    bounds = ((0.0, 0.0, 0.0), (1.0, 1.0, 1.0))
    text = prompts.review_prompt(
        _spec(), "result = None", [1], bounds, PETG, [prompts.Outline(1, 2.0, 3.0)]
    )
    assert "2.00 wide for 1 high in the photo, 3.00 in the render (+50%)" in text
    assert "whole outline" not in prompts.review_prompt(_spec(), "x = 1", [1], bounds, PETG)


def test_the_review_checks_the_scale_and_hears_which_photo_did_not_match() -> None:
    # If a shaded half is taken for a shadow, the known size is laid on half of the feature and
    # every other size comes out twice too large. The review is asked to check this first.
    bounds = ((0.0, 0.0, 0.0), (1.0, 1.0, 1.0))
    spec = _spec()
    given = next(d for d in spec.dimensions() if d.source == "measured")
    text = prompts.review_prompt(spec, "x = 1", [1, 2], bounds, PETG, None, [2])
    assert f"The person measured {given.name} = {given.value_mm:g} mm" in text
    assert "could not be laid over the edges in photo 2." in text
    matched = prompts.review_prompt(spec, "x = 1", [1, 2], bounds, PETG)
    assert "could not be laid over" not in matched


# --- walls ----------------------------------------------------------------------------


def _asks(parameter: str, value: float) -> Review:
    return Review(
        summary="",
        mismatches=[
            Mismatch(
                feature="collar", kind="wrong_size", severity="medium", description="",
                parameter=parameter, suggested_value_mm=value,
            )
        ],
    )  # fmt: skip


def test_a_wall_under_the_minimum_is_raised_to_it() -> None:
    notes: list[str] = []
    review = keep_walls_printable(_asks("collar_t", 0.6), "collar_t = 1.2\n", PETG, notes)
    assert [m.suggested_value_mm for m in review.mismatches] == [PETG.min_wall_mm]
    assert notes == [
        "the review asked for collar_t = 0.6 mm, under the 0.8 mm minimum wall in PETG"
    ]


def test_a_wall_already_at_the_minimum_is_left_alone() -> None:
    assert not keep_walls_printable(_asks("collar_t", 0.6), "collar_t = 0.8\n", PETG).mismatches


@pytest.mark.parametrize(
    ("parameter", "value"), [("collar_t", 0.8), ("collar_t", 2.0), ("chamfer_w", 0.4), ("tab_x", 0)]
)
def test_other_suggestions_pass_unchanged(parameter: str, value: float) -> None:
    asked = _asks(parameter, value)
    assert keep_walls_printable(asked, f"{parameter} = 5.0\n", PETG) == asked
