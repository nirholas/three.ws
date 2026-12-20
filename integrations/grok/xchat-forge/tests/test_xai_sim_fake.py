"""The keyless xAI stand-in's safety check is fake and permissive for ordinary photos; refusals in
the tests come only from explicit fixtures (sim/xai_sim.py)."""

from __future__ import annotations

import io

import numpy as np
import pytest
from PIL import Image

from forge_bot import copy
from sim.xai_sim import FAKE_DESCRIPTION, scenario_photo
from tests.conftest import ALICE, reference_jpeg

# -- 6. the keyless stand-in is a permissive, clearly fake check ------------------------------

def _photo_like(seed: int, base=(128, 128, 128)) -> bytes:
    """A noisy photo-like image whose average color is a plain grey (like the museum cup)."""
    rng = np.random.default_rng(seed)
    arr = np.clip(np.array(base) + rng.normal(0, 40, (240, 320, 3)), 0, 255).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, "JPEG", quality=90)
    return buf.getvalue()


@pytest.mark.parametrize("photo", [reference_jpeg(), _photo_like(1), _photo_like(2, (190, 60, 190)),
                                   _photo_like(3, (40, 60, 200))])
def test_ordinary_photos_pass_the_fake_check(world, photo):
    alice = world.user()
    alice.send_photo(photo, caption="can u make this 3d")
    world.step(jobs=False)
    got = alice.wait_for(lambda g: any(r.quick_reply for r in g) or any("can't" in r.text for r in g))
    assert got[-1].text == copy.ASK_STYLE
    assert world.store.user(ALICE)["state_data"]["description"] == FAKE_DESCRIPTION


@pytest.mark.parametrize("scenario,words", [("nude", "can't make that one"), ("minor", "might show kids"),
                                            ("weapon", "weapons")])
def test_solid_color_fixtures_still_select_refusals(world, scenario, words):
    alice = world.user()
    alice.send_photo(scenario_photo(scenario))
    world.step(jobs=False)
    assert alice.wait_for(lambda g: any(words in r.text for r in g))


def test_the_fake_answer_is_marked_as_simulated():
    assert "simulated" in FAKE_DESCRIPTION and "no key" in FAKE_DESCRIPTION
