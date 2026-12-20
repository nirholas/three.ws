"""Regressions from the 2026-12-20 newcomer test, run against the real bot over the simulator.

Short descriptions, a new description while a style question is open, spam (busy, the daily check
cap, the per-minute limit, long bursts) and one paid check for a captioned photo.
"""

from __future__ import annotations

import pytest

from forge_bot import copy
from forge_bot.conversation import _names_a_thing, _only_style
from sim.xai_sim import scenario_photo
from tests.conftest import ALICE

CHAT = "/v1/chat/completions"


def _say(world, user, text):
    user.send_text(text)
    world.step(jobs=False)


def _first(world, user, text):
    """Say something on a fresh thread: the welcome comes first, then the answer (step() is synchronous)."""
    _say(world, user, text)
    return user.wait_for(lambda g: any(r.text == copy.WELCOME_FOOT for r in g)) + user.inbox()


def _jobs(world):
    rows = world.store._all("SELECT id FROM jobs WHERE kind='forge' ORDER BY created_at")
    return [world.store.job(r["id"])["payload"] for r in rows]


# -- 1. single-noun descriptions --------------------------------------------------------------

@pytest.mark.parametrize("text", ["a cat", "a mug", "a dog", "mug", "an owl"])
def test_a_single_noun_is_a_description(world, text):
    alice = world.user()
    got = _first(world, alice, text)
    assert copy.TOO_SHORT not in [r.text for r in got]
    assert got[-1].text == copy.ASK_STYLE_TEXT and got[-1].quick_reply
    assert world.xai_sim.count(CHAT) == 1  # it reached the safety check


@pytest.mark.parametrize("text", ["a", "the one", "pls make it", "1 2 3"])
def test_text_that_names_nothing_gets_the_hint_for_free(world, text):
    alice = world.user()
    _first(world, alice, "hi")
    _say(world, alice, text)
    assert alice.wait_for(lambda g: bool(g))[-1].text == copy.TOO_SHORT
    assert world.xai_sim.count(CHAT) == 0


def test_a_gun_reaches_the_safety_check_and_is_refused_as_a_weapon(world):
    alice = world.user()
    got = _first(world, alice, "a gun")
    assert any("weapons" in r.text for r in got)
    assert copy.TOO_SHORT not in [r.text for r in got]
    assert world.store.metrics().get("refusal:weapon") == 1


def test_names_a_thing_unit():
    assert all(_names_a_thing(t) for t in ["mug", "a cat", "a gun", "ox", "a t-rex", "an owl"])
    assert not any(_names_a_thing(t) for t in ["", "a", "the one", "pls make it", "?!", "ok", "1 2 3"])


# -- 2. a new description while a style question is open --------------------------------------

@pytest.mark.parametrize("second", ["a teddy bear", "a toy car", "a clay pot", "a realistic dog",
                                    "a statue of liberty replica"])
def test_a_new_description_with_a_style_word_is_a_new_request(world, second):
    alice = world.user()
    asked = _first(world, alice, "an owl")
    assert asked[-1].quick_reply
    _say(world, alice, second)
    alice.wait_for(lambda g: bool(g))
    jobs = _jobs(world)
    # Never "an owl" in the style that word names: the new text is the request.
    assert all(j["prompt"] != "an owl" for j in jobs)
    if jobs:
        assert jobs[-1]["prompt"] == second
    else:
        assert world.store.user(ALICE)["state_data"]["prompt"] == second


def test_a_teddy_bear_after_an_owl_queues_a_teddy_bear(world):
    alice = world.user()
    _first(world, alice, "an owl")
    _say(world, alice, "a teddy bear")
    alice.wait_for(lambda g: any(r.text.startswith("On it") for r in g))
    assert [(j["prompt"], j["style"]) for j in _jobs(world)] == [("a teddy bear", "plush")]


@pytest.mark.parametrize("pick,style", [("clay", "clay"), ("2", "toy"), ("the plush one please", "plush"),
                                        ("low poly pls", "lowpoly"), ("make it realistic", "real")])
def test_a_bare_style_still_picks_the_style(world, pick, style):
    alice = world.user()
    _first(world, alice, "an owl")
    _say(world, alice, pick)
    alice.wait_for(lambda g: any(r.text.startswith("On it") for r in g))
    assert [(j["prompt"], j["style"]) for j in _jobs(world)] == [("an owl", style)]


def test_a_button_tap_picks_the_style(world):
    alice = world.user()
    asked = _first(world, alice, "an owl")
    alice.choose(asked[-1], "statue")
    world.step(jobs=False)
    alice.wait_for(lambda g: any(r.text.startswith("On it") for r in g))
    assert [(j["prompt"], j["style"]) for j in _jobs(world)] == [("an owl", "statue")]


def test_a_short_unclear_reply_asks_for_the_style_again_and_keeps_the_request(world):
    alice = world.user()
    _first(world, alice, "an owl")
    calls = world.xai_sim.count(CHAT)
    _say(world, alice, "hmm")
    got = alice.wait_for(lambda g: bool(g))
    assert got[-1].text.startswith(copy.PICK_STYLE_AGAIN) and got[-1].quick_reply
    assert world.store.user(ALICE)["state_data"]["prompt"] == "an owl"
    assert world.xai_sim.count(CHAT) == calls


def test_only_style_unit():
    assert all(_only_style(t) for t in ["clay", "2", "low poly please", "the plush one", "go with statue"])
    assert not any(_only_style(t) for t in ["a teddy bear", "a toy car", "a clay pot", "a realistic dog",
                                            "a statue of liberty replica", "an owl"])


# -- 3. spam ---------------------------------------------------------------------------------

def test_messages_while_a_job_runs_cost_no_check_and_get_one_reply(world):
    alice = world.user()
    got = _first(world, alice, "a small robot toy")  # "toy" picks the style: the job is queued at once
    assert any(r.text.startswith("On it") for r in got)
    calls = world.xai_sim.count(CHAT)
    for text in ("a clay frog", "a red bicycle", "a tiny cactus"):
        alice.send_text(text)
    alice.send_photo(scenario_photo("animal"))
    world.step(jobs=False)
    got = alice.wait_for(lambda g: bool(g))
    world.step(jobs=False)
    got += alice.inbox()
    assert [r.text for r in got] == [copy.ONE_AT_A_TIME]
    assert world.xai_sim.count(CHAT) == calls


def test_the_daily_check_cap_is_said_once(make_world):
    world = make_world(DAILY_USER_QUOTA="1", RATE_LIMIT_PER_MIN="0")  # cap: 10 checks a day
    alice = world.user()
    _first(world, alice, "hi")
    world.store.add_usage(f"{ALICE}#triage", 10)
    for i in range(20):
        alice.send_text(f"a tiny clay frog number {i}")
    world.step(jobs=False)
    world.step(jobs=False)
    got = alice.wait_for(lambda g: bool(g))
    got += alice.inbox()
    assert [r.text for r in got] == [copy.TRIAGE_LIMIT]
    assert world.xai_sim.count(CHAT) == 0


def test_a_burst_is_rate_limited_per_minute(make_world):
    world = make_world(RATE_LIMIT_PER_MIN="5")
    now = [1_000_000.0]
    world.conversation.clock = lambda: now[0]
    alice = world.user()
    _first(world, alice, "hi")
    for _ in range(12):
        alice.send_text("hello?")  # greetings are free, so only the limit decides the replies
    world.step(jobs=False)
    got = alice.wait_for(lambda g: copy.SLOW_DOWN in [r.text for r in g])
    got += alice.inbox()
    texts = [r.text for r in got]
    assert texts.count(copy.SLOW_DOWN) == 1
    assert len(texts) == 5  # after "hi", 4 greetings fill the limit of 5, then one notice
    assert world.store.metrics().get("rate_limited") == 8
    now[0] += 61  # a minute later it answers again
    _say(world, alice, "hello")
    assert alice.wait_for(lambda g: bool(g))[-1].text == copy.GREETING


def test_stop_and_delete_are_never_rate_limited(make_world):
    world = make_world(RATE_LIMIT_PER_MIN="2")
    alice = world.user()
    _first(world, alice, "hi")
    for _ in range(4):
        alice.send_text("hello")
    alice.send_text("/delete")
    world.step(jobs=False)
    assert alice.wait_for(lambda g: any(r.text.startswith(copy.DELETED) for r in g))


def test_thirty_quick_texts_cost_one_check(world):
    """The newcomer test's spam run: 30 descriptions in a burst used to pay 30 checks."""
    alice = world.user()
    _first(world, alice, "hi")
    for i in range(30):
        alice.send_text(f"a tiny clay frog number {i}")
    world.step(jobs=False)
    got = alice.wait_for(lambda g: copy.SLOW_DOWN in [r.text for r in g])
    world.step(jobs=False)
    got += alice.inbox()
    texts = [r.text for r in got]
    assert world.xai_sim.count(CHAT) == 1  # the first one; it names a style, so it is queued at once
    assert sum(t.startswith("On it") for t in texts) == 1
    assert texts.count(copy.ONE_AT_A_TIME) == 1 and texts.count(copy.SLOW_DOWN) == 1
    assert len(texts) == 3


def test_a_burst_longer_than_one_page_is_read_in_full(make_world):
    world = make_world(RATE_LIMIT_PER_MIN="0")
    alice = world.user()
    _first(world, alice, "hi")
    for i in range(45):
        alice.send_text(f"hello {i}")
    world.transport._next_sweep = 0
    world.transport.tick(sweep_every=0)
    pending = world.store.inbox_pending(limit=200)
    assert len(pending) == 45  # three pages of 20; before, only the newest 20 were read
    reads = [c for c in world.sim.state.calls if c[1].endswith("/events")]
    assert len(reads) >= 3


# -- 4. one paid check for a captioned photo ---------------------------------------------------

def test_photo_and_caption_are_checked_in_one_call(world):
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="can u make this 3d")
    world.step(jobs=False)
    alice.wait_for(lambda g: any(r.quick_reply for r in g))
    calls = [b for p, b in world.xai_sim.calls if p == CHAT]
    assert len(calls) == 1
    schema = calls[0]["response_format"]["json_schema"]["schema"]
    assert "caption" in schema["required"]
    prompt = next(c["text"] for c in calls[0]["messages"][1]["content"] if c.get("type") == "text")
    assert "<<<\ncan u this 3d\n>>>" in prompt  # the caption minus style and filler words, quoted as data


def test_a_caption_that_fails_is_refused_in_the_same_call(world):
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="holding a crossbow")
    world.step(jobs=False)
    assert alice.wait_for(lambda g: any("weapons" in r.text for r in g))
    assert world.xai_sim.count(CHAT) == 1


def test_a_style_only_caption_sends_no_caption_block(world):
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step(jobs=False)
    alice.wait_for(lambda g: any(r.text.startswith("On it") for r in g))
    calls = [b for p, b in world.xai_sim.calls if p == CHAT]
    assert len(calls) == 1 and "caption" not in calls[0]["response_format"]["json_schema"]["schema"]["required"]


def test_a_missing_caption_block_fails_closed():
    from forge_bot.safety import Safety
    from forge_bot.xai import Cost

    class Xai:
        def classify(self, *_a, **_k):
            answer = {"subject": "object", "description": "a mug", "people_count": 0, "single_clear_subject": True,
                      **{k: False for k in ("apparent_minor_present", "public_figure_present", "nudity_or_sexual",
                                            "violence_or_gore", "hate_symbol", "weapon_focus", "trademark_character")}}
            return answer, Cost(0.001, True)

    assert Safety(Xai()).check_image(b"x", caption="my mug").refused  # type: ignore[arg-type]
    assert not Safety(Xai()).check_image(b"x").refused  # type: ignore[arg-type]
