"""Wire, rods and open frames: one picture can't show them well enough to rebuild, so the bot says so before
anyone spends a model on it, and names what works instead."""

from __future__ import annotations

import pytest

from forge_bot import copy, styles
from forge_bot.safety import decide_image, decide_text
from sim.xai_sim import scenario_photo
from tests.test_chat_fixes import _first, _jobs, _say
from tests.test_units import OK_IMAGE


def test_a_thin_photo_is_warned_about_with_the_style_question(world):
    alice = world.user()
    alice.send_photo(scenario_photo("wire"))
    world.step(jobs=False)
    asked = alice.wait_for(lambda g: any(r.quick_reply for r in g))[-1]
    assert asked.text == f"{copy.THIN_WARNING}\n{copy.ASK_STYLE}"
    assert asked.quick_reply  # a warning, not a refusal


def test_picking_realistic_anyway_is_allowed_and_warned(world):
    alice = world.user()
    _first(world, alice, "a birdcage")
    _say(world, alice, "realistic")
    text = alice.wait_for(lambda g: bool(g))[-1].text
    assert text == f"{copy.WORKING}\n{copy.THIN_PICKED.format(style='Realistic')}"
    assert _jobs(world)[0]["thin"] is True


def test_a_style_that_fills_the_gaps_gets_no_second_warning(world):
    alice = world.user()
    _first(world, alice, "a birdcage")
    _say(world, alice, "plush")
    assert alice.wait_for(lambda g: bool(g))[-1].text == copy.WORKING


def test_a_solid_thing_is_not_warned_about(world):
    alice = world.user()
    got = _first(world, alice, "a mug")
    assert got[-1].text == copy.ASK_STYLE_TEXT


def test_another_style_still_knows_it_was_thin(world):
    alice = world.user()
    _first(world, alice, "a birdcage")
    alice.send_text("clay")
    world.step()
    alice.wait_for(lambda g: any(r.quick_reply for r in g))
    _say(world, alice, "another style")
    assert copy.THIN_WARNING in alice.wait_for(lambda g: bool(g))[-1].text


@pytest.mark.parametrize("value", [None, "yes", 1])
def test_a_missing_or_odd_answer_never_refuses_or_warns(value):
    # Advice, not a safety gate: unlike every other field it does not fail closed.
    assert decide_image({**OK_IMAGE, "thin_or_open": value}).action == "allow"
    assert not decide_image({**OK_IMAGE, "thin_or_open": value}).thin
    text = {k: False for k in ("names_real_person", "trademark", "weapon", "sexual", "minor_sexual",
                               "hateful_or_harassing", "violent", "crypto")} | {"makeable": True}
    assert decide_text({**text, "thin_or_open": value}).action == "allow"
    assert decide_text({**text, "thin_or_open": True}).thin


def test_only_the_style_that_keeps_the_shape_leaves_gaps_open():
    for style in styles.STYLES:
        for prompt in (styles.photo_prompt(style, False), styles.text_prompt(style, "a birdcage")):
            assert (styles.FILL_IN in prompt) == (style.id != "real")
