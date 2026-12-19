"""The three.ws Forge backend (the service lane that acts for each X user), against a local
stand-in that follows the documented contract (sim/threews_sim.py)."""

from __future__ import annotations

import pytest

from forge_bot import copy
from forge_bot.three_d.base import BackendError
from forge_bot.three_d.threews import CLAIM_URL, ThreeWs, subject_of
from sim.threews_sim import ThreeWsSim
from tests.conftest import ALICE, BOB, colored_glb, reference_jpeg
from tests.test_e2e import make_model


@pytest.fixture()
def lane():
    sim = ThreeWsSim(colored_glb(), polls_before_done=2)
    yield sim
    sim.stop()


def client(sim, key=None):
    return ThreeWs(key or sim.key, sim.url, sleep=lambda _s: None, timeout=30)


def test_subject_is_only_ever_a_numeric_x_id():
    assert subject_of("44196397") == "x:44196397"
    for bad in ("", "abc", "12 34", "x:1", "1" * 21, "1;DROP"):
        with pytest.raises(BackendError):
            subject_of(bad)


def test_generate_uploads_submits_polls_and_downloads(lane):
    handles = []
    out = client(lane).generate(reference_jpeg(), on_submit=handles.append, subject="x:2000000002")
    assert out.glb[:4] == b"glTF" and out.backend == "threews" and out.usd == 0.0
    assert handles and handles[0]["job_id"].startswith("f1.") and len(handles[0]["client"]) == 32
    assert [c[:2] for c in lane.calls] == [("POST", "/api/forge-upload"), ("POST", "/api/forge"), ("GET", "/api/forge"), ("GET", "/api/forge")]
    assert {c[2] for c in lane.calls} == {"x:2000000002"}
    (creation,) = lane.creations.values()
    assert creation == {"subject": "x:2000000002", "visibility": "unlisted"}


def test_resume_polls_the_same_job_without_a_second_submit(lane):
    handles = []
    c = client(lane)
    lane.polls_before_done = 99
    c.timeout = 0.05
    with pytest.raises(BackendError) as err:
        c.generate(reference_jpeg(), on_submit=handles.append, subject="x:2000000002")
    assert err.value.retryable
    lane.polls_before_done = 0
    before = [x for x in lane.calls if x[1] == "/api/forge" and x[0] == "POST"]
    c.timeout = 30
    out = c.generate(reference_jpeg(), resume=handles[0], subject="x:2000000002")
    assert out.glb[:4] == b"glTF"
    assert [x for x in lane.calls if x[1] == "/api/forge" and x[0] == "POST"] == before


def test_refusals_map_to_backend_errors(lane):
    with pytest.raises(BackendError) as no_subject:
        client(lane).generate(reference_jpeg())
    assert not no_subject.value.retryable
    with pytest.raises(BackendError) as bad_key:
        client(lane, "sk_wrong").generate(reference_jpeg(), subject="x:1")
    assert not bad_key.value.retryable
    lane.daily = 0
    with pytest.raises(BackendError) as quota:
        client(lane).generate(reference_jpeg(), subject="x:1")
    assert not quota.value.retryable and "allowance" in str(quota.value)
    lane.daily = 10
    lane.fail_jobs = True
    with pytest.raises(BackendError) as failed:
        client(lane).generate(reference_jpeg(), subject="x:1")
    assert not failed.value.retryable
    with pytest.raises(BackendError):
        client(lane).generate(b"not an image", subject="x:1")


def test_forget_deletes_only_that_persons_models(lane):
    c = client(lane)
    lane.polls_before_done = 0
    for subject in ("x:2000000002", "x:2000000002", "x:3000000003"):
        c.generate(reference_jpeg(), subject=subject)
    assert c.forget("2000000002") == 2
    assert [v["subject"] for v in lane.creations.values()] == ["x:3000000003"]


# -- the whole bot on this backend --------------------------------------------------------


@pytest.mark.render
def test_bot_on_threews_attributes_offers_the_claim_and_deletes_there(make_world):
    world = make_world(FORGE_3D_BACKEND="threews")
    alice = world.user()
    got = make_model(world, alice)
    assert any(r.text.startswith("Here's your model") for r in got)
    claim = next(r for r in got if r.text == copy.THREEWS_KEPT)
    assert claim.ctas[0]["url"] == CLAIM_URL
    assert [c["subject"] for c in world.threews.creations.values()] == [f"x:{ALICE}"]
    assert world.store.spend_breakdown()  # the free lane records $0 for 3D, the rest as usual

    bob = world.user(BOB, "bob")
    make_model(world, bob)
    alice.send_text("/privacy")
    world.step()
    assert alice.wait_for(lambda g: any("three.ws" in r.text and "/delete" in r.text for r in g))

    alice.send_text("/delete")
    world.step()
    assert alice.wait_for(lambda g: any(r.text.startswith("Deleted") for r in g))
    assert [c["subject"] for c in world.threews.creations.values()] == [f"x:{BOB}"]


@pytest.mark.render
def test_delete_still_deletes_locally_when_three_ws_is_down(make_world):
    world = make_world(FORGE_3D_BACKEND="threews")
    alice = world.user()
    make_model(world, alice)
    world.threews.key = "rotated"  # every call now answers 401
    alice.send_text("/delete")
    world.step()
    got = alice.wait_for(lambda g: any(r.text.startswith("Deleted") for r in g))
    assert copy.REMOTE_DELETE_FAILED in next(r.text for r in got if r.text.startswith("Deleted"))
    assert world.store.assets(ALICE) is None


@pytest.mark.render
def test_a_job_cancelled_while_three_ws_works_leaves_no_model_there(make_world):
    world = make_world(FORGE_3D_BACKEND="threews")
    alice = world.user()
    alice.send_photo(reference_jpeg())
    world.step()
    q = [r for r in alice.wait_for(lambda g: any(r.quick_reply for r in g)) if r.quick_reply][-1]
    alice.choose(q, "real")
    world.step(jobs=False)
    job = world.store.claim(lease_s=world.pipeline.lease_s)
    original = world.backend.generate

    def generate(image, **kw):
        result = original(image, **kw)
        world.conversation._cancel_jobs(ALICE)  # /delete or cancel lands while three.ws was working
        return result

    world.pipeline.backend.generate = generate
    world.pipeline.run(job)
    assert world.threews.creations == {}


def test_an_instant_result_is_resumed_from_its_link(lane):
    lane.polls_before_done = 0
    handles = []
    c = client(lane)
    c.generate(reference_jpeg(), on_submit=handles.append, subject="x:1")
    assert handles[0]["creation_id"]
    posts = len([x for x in lane.calls if x[:2] == ("POST", "/api/forge")])
    out = c.generate(reference_jpeg(), resume={**handles[0], "glb_url": f"{lane.url}/files/x.glb"}, subject="x:1")
    assert out.glb[:4] == b"glTF"
    assert len([x for x in lane.calls if x[:2] == ("POST", "/api/forge")]) == posts


def test_forget_treats_a_missing_model_as_deleted(lane):
    c = client(lane)
    lane.polls_before_done = 0
    c.generate(reference_jpeg(), subject="x:5")
    (cid,) = lane.creations
    assert c.delete_creation("x:5", cid) is True
    assert c.delete_creation("x:5", cid) is False  # already gone: not an error


def test_a_model_in_pieces_is_removed_from_three_ws(make_world):
    from tests.test_e2e import _fragmented_glb

    world = make_world(FORGE_3D_BACKEND="threews")
    world.threews.glb = _fragmented_glb()
    alice = world.user()
    alice.send_photo(reference_jpeg())
    world.step()
    q = [r for r in alice.wait_for(lambda g: any(r.quick_reply for r in g)) if r.quick_reply][-1]
    alice.choose(q, "real")
    world.step()
    got = alice.wait_for(lambda g: any(copy.MESH_BROKEN in r.text for r in g))
    assert not any(copy.THREEWS_KEPT in r.text for r in got)  # no claim link for a model we didn't send
    assert world.threews.creations == {}
    assert world.store.usage(ALICE) == 0
