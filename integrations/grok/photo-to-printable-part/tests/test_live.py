"""Live checks against the xAI API. They spend credits, so they only run when asked:

    PHOTO_TO_PART_LIVE=1 XAI_API_KEY=... pytest -m live

Each test has its own small cap, well inside the project's $10 total.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from photo_to_part import prompts
from photo_to_part.grok import Budget, Image, XaiModel
from photo_to_part.materials import get_material
from photo_to_part.params import parse_known
from photo_to_part.photos import load_photo
from photo_to_part.spec import PartSpec

pytestmark = [
    pytest.mark.live,
    pytest.mark.skipif(
        not (os.environ.get("XAI_API_KEY") and os.environ.get("PHOTO_TO_PART_LIVE") == "1"),
        reason="needs XAI_API_KEY and PHOTO_TO_PART_LIVE=1",
    ),
]

WASHER = Path(__file__).parent.parent / "eval" / "objects" / "m8-washer" / "photos" / "photo-1.jpg"


def test_read_step_returns_a_usable_spec() -> None:
    model = XaiModel(budget=Budget(cap_usd=0.25))
    photo = load_photo(WASHER, 1)
    known = [parse_known("outer diameter = 16 mm")]
    spec, usage = model.ask(
        "read",
        prompts.READ_SYSTEM,
        [Image(photo.jpeg, "Photo 1:"), prompts.read_prompt(known, "", get_material("PETG"), 1)],
        PartSpec,
    )
    assert spec.check() == []
    assert usage.prompt_image_tokens > 0
    assert usage.cost_usd < 0.25
