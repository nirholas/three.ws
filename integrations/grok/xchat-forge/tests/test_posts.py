"""A link to a public X post with a photo becomes a model (ported from nirholas/forge-xchat:
the GET /2/tweets route in the simulator and the client that reads the post's photo)."""

from __future__ import annotations

import pytest

from forge_bot import copy
from forge_bot.xchat.api import XApi
from tests.conftest import ALICE, BOB, reference_jpeg

POST = "1869000000000000001"


def test_post_photo_fetch_only_from_x_media():
    api = XApi("https://api.x.com", "t")
    for url in ("https://evil.example/a.jpg", "http://pbs.twimg.com/media/a.jpg", "https://pbs.twimg.com.evil.example/a.jpg",
                "file:///etc/passwd", "https://169.254.169.254/latest/meta-data"):
        with pytest.raises(ValueError):
            api.fetch_post_photo(url)


def test_post_ids_are_validated_before_any_call():
    api = XApi("https://api.x.com", "t")
    for bad in ("", "abc", "12", "1/../../2/users/me", "1" * 30):
        assert api.post_photo_urls(bad) == []


@pytest.mark.render
def test_a_post_link_with_a_photo_makes_a_model(world):
    world.sim.state.add_post(POST, BOB, "our new mug", [reference_jpeg()])
    alice = world.user()
    alice.send_text(f"make this in 3D https://x.com/bob/status/{POST}")
    world.step()
    asked = alice.wait_for(lambda g: any(r.quick_reply for r in g))
    style_q = [r for r in asked if r.quick_reply][-1]
    alice.choose(style_q, "real")
    world.step()
    done = alice.wait_for(lambda g: any(r.text.startswith("Here's your model") for r in g))
    assert done
    assert ("GET", f"/2/tweets/{POST}") in world.sim.state.calls
    items = {r["item"] for r in world.store.spend_breakdown()}
    assert "post_read (est)" in items
    assert world.store.usage(ALICE) == 1


@pytest.mark.render
@pytest.mark.parametrize("kind", ["protected", "missing", "text_only"])
def test_a_post_without_a_public_photo_is_answered_plainly(world, kind):
    if kind == "protected":
        world.sim.state.add_post(POST, BOB, "private", [reference_jpeg()], protected=True)
    elif kind == "text_only":
        world.sim.state.add_post(POST, BOB, "just words")
    alice = world.user()
    calls = len(world.xai_sim.calls)
    alice.send_text(f"https://twitter.com/bob/status/{POST}")
    world.step()
    assert alice.wait_for(lambda g: any(r.text == copy.POST_NO_PHOTO for r in g))
    assert len(world.xai_sim.calls) == calls  # nothing paid for a post with nothing to make


@pytest.mark.render
def test_a_post_link_replaces_a_pending_style_question(world):
    world.sim.state.add_post(POST, BOB, "our new mug", [reference_jpeg()])
    alice = world.user()
    alice.send_text("a brass diving helmet")
    world.step()
    alice.wait_for(lambda g: any(r.quick_reply for r in g))
    alice.send_text(f"https://x.com/bob/status/{POST}")
    world.step()
    asked = alice.wait_for(lambda g: any(r.quick_reply for r in g))
    assert any(r.text == copy.ASK_STYLE for r in asked)  # the photo path's question, not "Pick one"
    assert world.store.user(ALICE)["state_data"]["source"] == "photo"


@pytest.mark.render
def test_post_reads_respect_the_triage_cap(make_world):
    world = make_world()
    world.budget.triage_allowed = lambda _uid: False
    world.sim.state.add_post(POST, BOB, "our new mug", [reference_jpeg()])
    alice = world.user()
    alice.send_text(f"https://x.com/bob/status/{POST}")
    world.step()
    assert alice.wait_for(lambda g: any(r.text == copy.TRIAGE_LIMIT for r in g))
    assert ("GET", f"/2/tweets/{POST}") not in world.sim.state.calls
