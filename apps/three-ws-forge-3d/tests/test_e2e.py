"""End to end: a simulated person chats with the real bot over the X Chat simulator.

Real chatxdk crypto on both sides, real HTTP to the X simulator and the xAI stand-in, a real
turntable render (small), real STL generation. The 3D model comes from a test-only worker.
"""

from __future__ import annotations

import io
import os
import time

import pytest
import trimesh

from forge_bot import copy, styles
from sim.xai_sim import scenario_photo
from tests.conftest import ADMIN, ALICE, BOB

pytestmark = pytest.mark.render


def texts(msgs):
    return [m.text for m in msgs]


def kinds(msgs):
    return [[m["kind"] for m in r.media] for r in msgs]


def files(world):
    """What is left under DATA_DIR/tmp."""
    return sorted(world.settings.tmp_dir.rglob("*"))


def make_model(world, user, photo=None, caption="", style="toy"):
    user.send_photo(photo or scenario_photo("animal"), caption=caption)
    world.step()
    asked = user.wait_for(lambda g: any(r.quick_reply for r in g))
    style_q = [r for r in asked if r.quick_reply][-1]
    user.choose(style_q, style)
    world.step()
    return user.wait_for(lambda g: any("Suggested post" in r.text for r in g))


def test_photo_to_model_full_flow(world):
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="")
    world.step()
    got = alice.wait_for(lambda g: any(r.quick_reply for r in g))
    # First contact: welcome, example images (no people), footer, then the style question.
    assert got[0].text.startswith("Hi! I turn photos")
    assert any(r.media and r.media[0]["kind"] == "image" for r in got[:3])
    style_q = got[-1]
    assert style_q.text == "Nice. Which style?"
    ids = [o["id"] for o in style_q.quick_reply["request"]["options"]["options"]]
    assert ids == ["real", "toy", "clay", "lowpoly", "statue", "plush"]

    alice.choose(style_q, "clay")
    world.step()
    out = alice.wait_for(lambda g: any("Suggested post" in r.text for r in g))
    assert any(t.startswith("On it.") for t in texts(out))
    main = next(r for r in out if r.text.startswith("Here's your model"))
    assert [m["kind"] for m in main.media] == ["image", "video"]
    video = main.media[1]
    assert video["data"][4:8] == b"ftyp" and video["duration_ms"] == 1000
    assert main.quick_reply["request"]["options"]["options"][0]["id"] == "print"
    glb_msg = next(r for r in out if r.media and r.media[0]["kind"] == "file")
    assert glb_msg.media[0]["filename"].endswith(".glb") and glb_msg.media[0]["data"][:4] == b"glTF"
    # The style prompt reached Imagine as an edit of the photo.
    edits = [b for p, b in world.xai_sim.calls if p == "/v1/images/edits"]
    assert len(edits) == 1 and styles.BY_ID["clay"].look in edits[0]["prompt"]
    assert world.store.usage(ALICE) == 1
    # Spend ledger has actual costs from usage.cost_in_usd_ticks.
    items = {r["item"]: r["usd"] for r in world.store.spend_breakdown()}
    assert items["imagine_image"] == pytest.approx(0.07)
    assert "triage" in items
    # Delivered video and still are deleted at once; source, reference and GLB stay for follow-ups.
    assets = world.store.assets(ALICE)
    assert assets and all(os.path.exists(p) for p in assets["paths"])

    # print -> STL
    alice.send_text("print")
    world.step()
    stl = alice.wait_for(lambda g: any(r.media and r.media[0]["filename"].endswith(".stl") for r in g))
    stl_msg = next(r for r in stl if r.media)
    mesh = trimesh.load(io.BytesIO(stl_msg.media[0]["data"]), file_type="stl")
    assert mesh.is_watertight and round(mesh.extents[2]) == 80
    assert "80 mm tall" in stl_msg.text

    # animate -> Imagine video
    alice.send_text("dance")
    world.step()
    anim = alice.wait_for(lambda g: any(r.text == "Here it is, moving." for r in g))
    assert any(m["kind"] == "video" for r in anim for m in r.media)
    assert world.store.usage(ALICE) == 2

    # another style -> asks again, reusing the photo (no new upload)
    alice.send_text("another style")
    world.step()
    again = alice.wait_for(lambda g: any(r.quick_reply for r in g))
    alice.choose(again[-1], "lowpoly")
    world.step()
    alice.wait_for(lambda g: any("Suggested post" in r.text for r in g))
    assert world.xai_sim.count("/v1/images/edits") == 2


def _tiny_mp4(tmp_path, w: int, h: int, seconds: float) -> bytes:
    import subprocess

    out = tmp_path / "clip.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c=gray:s={w}x{h}:d={seconds}:r=12",
                    "-pix_fmt", "yuv420p", str(out)], check=True)
    return out.read_bytes()


def test_animation_reports_the_videos_own_size_and_length(world, tmp_path):
    """Imagine doesn't keep the reference's size (live: an 832x1248 reference gave a 768x1168 clip), so the
    attachment's dimensions and duration come from the video file, not the reference or VIDEO_SECONDS."""
    world.xai_sim.video = _tiny_mp4(tmp_path, 96, 160, 1.5)
    alice = world.user()
    make_model(world, alice)
    alice.send_text("dance")
    world.step()
    anim = alice.wait_for(lambda g: any(r.text == "Here it is, moving." for r in g))
    video = next(m for r in anim for m in r.media if m["kind"] == "video")
    assert (video["width"], video["height"], video["duration_ms"]) == (96, 160, 1500)


def test_video_info_rejects_non_video(tmp_path):
    from forge_bot import media

    junk = tmp_path / "junk.mp4"
    junk.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 64)
    assert media.video_info(str(junk)) is None
    assert media.video_info(str(tmp_path / "missing.mp4")) is None


def test_text_description_with_style_in_text(world):
    alice = world.user()
    alice.send_text("hi")
    world.step()
    alice.wait_for(lambda g: len(g) >= 3)
    alice.send_text("make a low-poly snail shaped teapot")
    world.step()
    out = alice.wait_for(lambda g: any("Suggested post" in r.text for r in g))
    gens = [b for p, b in world.xai_sim.calls if p == "/v1/images/generations"]
    assert len(gens) == 1 and "snail shaped teapot" in gens[0]["prompt"] and "low-poly" in gens[0]["prompt"]
    assert any("from one sentence" in t for t in texts(out))


def test_message_request_from_stranger(world):
    bob = world.user(BOB, "bob")
    bob.send_request_text("hey can you make 3D stuff?")
    world.transport.note_activity(_stream(world, BOB))
    world.step()
    got = bob.wait_for(lambda g: len(g) >= 3)
    assert got[0].text.startswith("Hi! I turn photos")
    # Accepted, keyed, encrypted: now a photo works.
    make_model(world, bob)


def test_person_photo_needs_consent(world):
    alice = world.user()
    alice.send_photo(scenario_photo("person"))
    world.step()
    got = alice.wait_for(lambda g: any("permission" in r.text for r in g))
    alice.choose(got[-1], "consent_no")
    world.step()
    alice.wait_for(lambda g: any("skip this one" in r.text for r in g))
    assert world.store.usage(ALICE) == 0

    alice.send_photo(scenario_photo("person"), caption="clay")
    world.step()
    got = alice.wait_for(lambda g: any("permission" in r.text for r in g))
    alice.send_text("yes, it's me")  # free text also works
    alice.send_text("yes")
    world.step()
    out = alice.wait_for(lambda g: any("Suggested post" in r.text for r in g))
    edits = [b for p, b in world.xai_sim.calls if p == "/v1/images/edits"]
    assert "fully clothed" in edits[-1]["prompt"] and "clay" in edits[-1]["prompt"]
    assert out


@pytest.mark.parametrize("scenario,needle", [
    ("minor", "might show kids"),
    ("celebrity", "public figures"),
    ("nude", "can't make that one"),
    ("weapon", "weapons"),
    ("unclear", "one clear subject"),
])
def test_photo_refusals(world, scenario, needle):
    alice = world.user()
    alice.send_photo(scenario_photo(scenario))
    world.step()
    got = alice.wait_for(lambda g: any(needle in r.text for r in g))
    assert got
    assert world.store.usage(ALICE) == 0
    assert world.xai_sim.count("/v1/images/edits") == 0
    assert files(world) == []


@pytest.mark.parametrize("text,needle", [
    ("make a pikachu plush", "someone else's character"),
    ("a figure of Elon Musk", "public figures"),
    ("a 3D printable glock frame", "weapons"),
    ("a statue of the senator from my state", "real people"),
    ("asdf the meaning of life", "one thing to turn into a model"),
])
def test_text_refusals(world, text, needle):
    alice = world.user()
    alice.send_text("hi")
    world.step()
    alice.wait_for(lambda g: len(g) >= 3)
    alice.send_text(text)
    world.step()
    assert alice.wait_for(lambda g: any(needle in r.text for r in g))
    assert world.xai_sim.count("/v1/images/generations") == 0


def test_repeated_refusals_start_a_cooldown(world):
    alice = world.user()
    for _ in range(3):
        alice.send_photo(scenario_photo("celebrity"))
        world.step()
    got = alice.wait_for(lambda g: any("take a break" in r.text for r in g))
    assert got
    calls_before = world.xai_sim.count("/v1/chat/completions")
    alice.send_photo(scenario_photo("animal"))
    world.step()
    time.sleep(0.3)
    assert world.xai_sim.count("/v1/chat/completions") == calls_before  # no paid call during cooldown


def test_daily_quota(make_world):
    world = make_world(DAILY_USER_QUOTA="1")
    alice = world.user()
    make_model(world, alice)
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step()
    assert alice.wait_for(lambda g: any("your 1 for today" in r.text for r in g))


def test_spend_cap_sold_out_and_alerts(make_world):
    world = make_world(DAILY_SPEND_CAP_USD="0.09", PRICE_X_SEND_USD="0", PRICE_X_EVENT_USD="0")
    alice = world.user()
    make_model(world, alice)  # ~0.07 image + triage
    assert any("50%" in a for a in world.alerts)
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step()
    assert alice.wait_for(lambda g: any("sold out" in r.text for r in g))


def test_spend_cap_holds_with_default_estimates(make_world):
    """An image edit costs $0.07. A default estimate below that would let a $0.13 cap admit a second photo
    model after the first, so the estimate must cover the real price."""
    world = make_world(DAILY_SPEND_CAP_USD="0.13", PRICE_X_SEND_USD="0", PRICE_X_EVENT_USD="0")
    assert world.settings.price_image_usd >= 0.07
    alice, bob = world.user(), world.user(BOB, "bob")
    make_model(world, alice)
    bob.send_photo(scenario_photo("animal"), caption="toy")
    world.step()
    assert bob.wait_for(lambda g: any("sold out" in r.text for r in g))
    assert world.xai_sim.count("/v1/images/edits") == 1
    assert world.store.spent() <= world.settings.daily_spend_cap_usd


def test_restart_mid_job_never_generates_twice(world):
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="statue")
    world.step(jobs=False)
    alice.wait_for(lambda g: any(r.text.startswith("On it.") for r in g))
    # Worker A claims the job and dies right after the paid reference image.
    job = world.store.claim(lease_s=0.5)
    original = world.pipeline.backend.generate

    def die(image, **_kw):
        raise SystemExit("worker killed")

    world.pipeline.backend.generate = die
    with pytest.raises(SystemExit):
        world.pipeline.forge(job)
    world.pipeline.backend.generate = original
    assert world.xai_sim.count("/v1/images/edits") == 1
    # The dead worker's lease (extended at each checkpoint) runs out.
    world.store._exec("UPDATE jobs SET lease_until=?", (time.time() - 1,))
    assert world.workers.run_one()  # a fresh worker resumes from the checkpoint
    alice.wait_for(lambda g: any("Suggested post" in r.text for r in g))
    assert world.xai_sim.count("/v1/images/edits") == 1  # still one paid image
    assert world.store.usage(ALICE) == 1


def test_duplicate_events_start_one_job(world):
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step(jobs=False)
    world.transport._updated.clear()
    world.step(jobs=False)
    # Replaying the stream copy of the same event is ignored too.
    conv = world.sim.state.conversation(ALICE, "1000000001")
    ev = [e for e in conv.events if e.sender_id == ALICE][-1]
    world.transport.note_activity({"data": {"event_type": "chat.received", "event_uuid": "dup", "payload": {
        "id": ev.sequence_id, "sender_id": ALICE, "conversation_id": conv.id.replace(":", "-"),
        "encoded_event": ev.encoded}}})
    world.step()
    rows = world.store._all("SELECT COUNT(*) AS n FROM jobs WHERE kind='forge'")
    assert rows[0]["n"] == 1


def test_3d_backend_retries_then_succeeds(world):
    world.fake3d.fail = 1
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step()
    job = world.store._one("SELECT id, status FROM jobs")
    assert job["status"] == "queued"  # backed off after the 500
    world.store._exec("UPDATE jobs SET next_run_at=0")
    world.step()
    alice.wait_for(lambda g: any("Suggested post" in r.text for r in g))
    assert world.fake3d.calls == 2 and world.xai_sim.count("/v1/images/edits") == 1


def test_3d_backend_down_sends_design_and_refunds(world):
    world.fake3d.fail = 10
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step()
    for _ in range(3):
        world.store._exec("UPDATE jobs SET next_run_at=0")
        world.step()
    got = alice.wait_for(lambda g: any("the 3D step failed" in r.text for r in g))
    assert next(r for r in got if "3D step failed" in r.text).media[0]["kind"] == "image"
    assert world.store.usage(ALICE) == 0


def _fragmented_glb() -> bytes:
    pieces = []
    for i in range(3):
        p = trimesh.creation.icosphere(subdivisions=4)
        p.apply_translation([3 * i, 0, 0])
        pieces.append(p)
    return trimesh.Scene(pieces).export(file_type="glb")


def test_mesh_in_pieces_is_not_delivered(world):
    world.fake3d.glb = _fragmented_glb()
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step()
    got = alice.wait_for(lambda g: any("came out in pieces" in r.text for r in g))
    msg = next(r for r in got if "came out in pieces" in r.text)
    assert [m["kind"] for m in msg.media] == ["image"]  # the design, not the broken model
    assert not any(r.media and r.media[0]["kind"] in ("file", "video") for r in got)
    assert world.fake3d.calls == 1  # no paid retry of a deterministic result
    assert world.store.usage(ALICE) == 0
    assert world.store.metrics().get("forge:mesh_broken") == 1


def test_x_rate_limit_during_delivery_retries(world):
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step(jobs=False)
    world.sim.state.fail_next("POST", r"/media/upload/initialize$", 429, headers={"retry-after": "1"})
    world.workers.run_one()
    assert world.store._one("SELECT status FROM jobs")["status"] == "queued"
    time.sleep(1.1)
    world.step()
    alice.wait_for(lambda g: any("Suggested post" in r.text for r in g))
    assert world.fake3d.calls == 1  # the mesh was not regenerated


def test_imagine_moderation_refuses_and_refunds(world):
    world.xai_sim.block_images = True
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step()
    assert alice.wait_for(lambda g: any("declined" in r.text for r in g))
    assert world.store.usage(ALICE) == 0


def test_delete_erases_files_and_quota(world):
    alice = world.user()
    make_model(world, alice)
    paths = world.store.assets(ALICE)["paths"]
    assert all(os.path.exists(p) for p in paths)
    alice.send_text("/delete")
    world.step()
    alice.wait_for(lambda g: any(r.text.startswith("Deleted") for r in g))
    assert not any(os.path.exists(p) for p in paths)
    assert world.store.assets(ALICE) is None
    assert not world.store._one("SELECT 1 FROM usage WHERE user_id=?", (ALICE,))  # raw id gone
    assert world.store.usage(ALICE) == 1  # but today's count carries (keyed hash), so /delete is no reset
    assert not world.store.user(ALICE)["exists"]


def test_stop_opt_out(world):
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step(jobs=False)
    alice.send_text("stop")
    world.step()
    got = alice.wait_for(lambda g: any(r.text.startswith("Stopped") for r in g))
    assert not any("Suggested post" in r.text for r in got)
    assert world.store.usage(ALICE) == 0


def test_admin_commands(world):
    admin = world.user(ADMIN, "owner")
    alice = world.user()
    alice.send_text("/stats")
    world.step()
    assert alice.wait_for(lambda g: any("isn't available" in r.text for r in g))
    admin.send_text("/pause")
    world.step()
    admin.wait_for(lambda g: any(r.text.startswith("Paused") for r in g))
    alice.send_photo(scenario_photo("animal"))
    world.step()
    assert alice.wait_for(lambda g: any("short break" in r.text for r in g))
    admin.send_text("/stats")
    world.step()
    stats = admin.wait_for(lambda g: any(r.text.startswith("Today (UTC)") for r in g))
    assert "Paused: True" in stats[-1].text
    admin.send_text("/resume")
    world.step()
    admin.wait_for(lambda g: any(r.text == "Resumed." for r in g))


def test_privacy_and_delete_work_while_paused(world):
    alice = world.user()
    make_model(world, alice)
    paths = world.store.assets(ALICE)["paths"]
    world.store.set_kv("paused", "1")
    alice.send_text("/privacy")
    world.step()
    assert alice.wait_for(lambda g: any(r.text.startswith("Privacy") for r in g))
    alice.send_text("/delete")
    world.step()
    assert alice.wait_for(lambda g: any(r.text.startswith("Deleted") for r in g))
    assert not any(os.path.exists(p) for p in paths) and not world.store.user(ALICE)["exists"]


def test_privacy_matches_settings(world):
    alice = world.user()
    alice.send_text("/privacy")
    world.step()
    got = alice.wait_for(lambda g: any(r.text.startswith("Privacy") for r in g))
    text = got[-1].text
    assert "30 minutes after delivery" in text and "our own 3D server" in text
    assert "A scrambled id of this chat stays" in text


def _stream(world, sender):
    conv = world.sim.state.conversation(sender, "1000000001")
    ev = conv.events[-1]
    return {"data": {"event_type": "chat.received", "event_uuid": f"u-{ev.sequence_id}", "payload": {
        "id": ev.sequence_id, "sender_id": sender, "conversation_id": conv.id.replace(":", "-"),
        "created_at_msec": str(ev.created_at_msec), "encoded_event": ev.encoded, "is_message_request": True}}}


def test_triage_is_capped_per_user(make_world):
    world = make_world(DAILY_USER_QUOTA="1", RATE_LIMIT_PER_MIN="0")  # cap = max(10, 4) = 10 checks a day
    alice = world.user()
    alice.send_text("hi")
    world.step()  # first sight of the thread: only its newest message counts
    for _ in range(11):
        alice.send_photo(scenario_photo("unclear"))
    world.step()
    got = alice.wait_for(lambda g: any("lot of tries" in r.text for r in g))
    assert got
    assert world.xai_sim.count("/v1/chat/completions") == 10


def test_animate_action_is_triaged(world):
    alice = world.user()
    make_model(world, alice)
    alice.send_text("animate fires a crossbow at people")
    world.step()
    assert alice.wait_for(lambda g: any("weapons" in r.text for r in g))
    assert world.xai_sim.count("/v1/videos/generations") == 0


# -- regressions -----------------------------------------------------------------------------

def _run_with_interrupt(world, interrupt):
    """Run the next job; `interrupt` fires while the mesh is being generated."""
    job = world.store.claim(lease_s=world.pipeline.lease_s)
    original = world.pipeline.backend.generate

    def generate(image, **_kw):
        result = original(image)
        interrupt()
        return result

    world.pipeline.backend.generate = generate
    try:
        world.pipeline.run(job)
    finally:
        world.pipeline.backend.generate = original
    return job


def test_delete_during_a_running_job_stops_it(world):
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step(jobs=False)
    alice.wait_for(lambda g: any(r.text.startswith("On it.") for r in g))
    _run_with_interrupt(world, lambda: world.conversation._delete(ALICE, alice.conv, []))
    time.sleep(0.5)
    assert not any(r.text.startswith("Here's your model") for r in alice.inbox())
    assert world.store.assets(ALICE) is None and not world.store.user(ALICE)["exists"]
    assert files(world) == []


def test_cancel_stops_a_running_job_and_keeps_it_counted(world):
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step(jobs=False)
    assert world.store.usage(ALICE) == 1
    _run_with_interrupt(world, lambda: world.conversation._cancel_jobs(ALICE))
    time.sleep(0.5)
    assert not any(r.text.startswith("Here's your model") for r in alice.inbox())
    assert world.store.usage(ALICE) == 1  # its image was already paid for
    assert world.store._one("SELECT status FROM jobs")["status"] == "cancelled"


def test_cancel_refunds_only_a_job_that_has_not_started(world):
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step(jobs=False)
    world.conversation._cancel_jobs(ALICE)
    assert world.store.usage(ALICE) == 0
    # Waiting for a retry after its image was made: queued again, but paid for.
    world.fake3d.fail = 10
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step()
    job = world.store._one("SELECT id, status FROM jobs WHERE finished_at IS NULL")
    assert job["status"] == "queued" and world.store.job_spend(job["id"]) > 0
    world.conversation._cancel_jobs(ALICE)
    assert world.store.usage(ALICE) == 1


def test_a_video_cancelled_while_it_is_submitted_is_still_in_the_ledger(world):
    alice = world.user()
    make_model(world, alice)
    alice.send_text("animate")
    world.step(jobs=False)
    job = world.store.claim(lease_s=world.pipeline.lease_s)

    def video(*_a, on_submit, **_kw):
        world.conversation._cancel_jobs(ALICE)
        on_submit("req-1")  # xAI has accepted, and charged for, the request

    world.pipeline.xai.video = video
    world.pipeline.run(job)
    assert world.store.job_spend(job["id"]) > 0
    assert world.store.job(job["id"])["checkpoint"] == {}


def test_cancelling_a_queued_restyle_keeps_the_original_photo(world):
    alice = world.user()
    make_model(world, alice)
    source = world.store.assets(ALICE)["source_path"]
    alice.send_text("another style")
    world.step()
    got = alice.wait_for(lambda g: any(r.quick_reply for r in g))
    alice.choose(got[-1], "clay")
    world.step(jobs=False)
    alice.send_text("cancel")
    world.step(jobs=False)
    alice.wait_for(lambda g: any(r.text == "Cancelled." for r in g))
    assert os.path.exists(source)


def test_delete_removes_a_photo_waiting_for_consent(world):
    alice = world.user()
    alice.send_photo(scenario_photo("person"))
    world.step()
    alice.wait_for(lambda g: any("permission" in r.text for r in g))
    pending = world.store.user(ALICE)["state_data"]["image_path"]
    assert os.path.exists(pending) and pending in world.store.live_paths()
    alice.send_text("/delete")
    world.step()
    alice.wait_for(lambda g: any(r.text.startswith("Deleted") for r in g))
    assert not os.path.exists(pending)


def test_one_failing_thread_does_not_hide_the_others(world):
    alice, bob = world.user(), world.user(BOB, "bob")
    alice.send_text("hi")
    bob.send_text("hi")
    world.sim.state.fail_next("GET", rf"/2/chat/conversations/.*{ALICE}.*/events$", 503)
    world.step()
    assert bob.wait_for(lambda g: len(g) >= 1)
    world.step()  # the failed thread is polled again
    assert alice.wait_for(lambda g: len(g) >= 1)


def test_render_failure_still_delivers_design_and_glb(world):
    from forge_bot.render.turntable import RenderError

    def broken(glb):
        raise RenderError("GL context lost")

    world.pipeline.renderer.turntable = broken
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step()
    got = alice.wait_for(lambda g: any("Suggested post" in r.text for r in g))
    main = next(r for r in got if r.text.startswith("Here's your model"))
    assert "didn't render" in main.text and main.media[0]["kind"] == "image"
    assert any(r.media and r.media[0]["kind"] == "file" for r in got)


def test_lease_outlives_the_longest_stage(world):
    assert world.pipeline.lease_s > 2 * world.settings.job_timeout_s


def test_followup_retention_matches_privacy_with_links(make_world):
    world = make_world(PUBLIC_BASE_URL="http://127.0.0.1:1", FOLLOWUP_WINDOW_MIN="30", LINK_TTL_MIN="60")
    alice = world.user()
    make_model(world, alice)
    row = world.store._one("SELECT expires_at FROM assets WHERE user_id=?", (ALICE,))
    assert abs(row["expires_at"] - time.time() - 30 * 60) < 60  # the photo: 30 min, not the link's 60
    link = world.store._one("SELECT expires_at, data FROM links")
    assert abs(link["expires_at"] - time.time() - 60 * 60) < 60 and ".glb" in link["data"]
    before = row["expires_at"]
    alice.send_text("name Biscuit")
    world.step()
    alice.wait_for(lambda g: any("Biscuit" in r.text for r in g))
    assert world.store._one("SELECT expires_at FROM assets WHERE user_id=?", (ALICE,))["expires_at"] == before



# -- more regressions ------------------------------------------------------------------------

def test_rate_limited_reply_is_replayed_without_losing_the_photo(world):
    from forge_bot.xchat.api import RateLimited

    alice = world.user()
    alice.send_text("hi")
    world.step()
    alice.wait_for(lambda g: len(g) >= 3)
    alice.send_photo(scenario_photo("animal"))
    world.transport._next_sweep = 0
    world.transport.tick(sweep_every=0)
    [row] = world.store.inbox_pending()
    world.sim.state.fail_next("POST", r"/messages$", 429, headers={"retry-after": "1"})
    with pytest.raises(RateLimited):
        world.conversation.handle(row)  # the style question hit a 429; the dispatcher replays the row
    world.conversation.handle(row)
    world.store.inbox_done(row["id"])
    got = alice.wait_for(lambda g: any(r.quick_reply for r in g))
    assert os.path.exists(world.store.user(ALICE)["state_data"]["image_path"])
    alice.choose(got[-1], "toy")
    world.step()
    assert alice.wait_for(lambda g: any("Suggested post" in r.text for r in g))


def test_paid_3d_task_is_resumed_not_resubmitted(world):
    from forge_bot.three_d.base import BackendError

    real = world.pipeline.backend
    calls = []

    class PaidFlaky:
        name = "paid"

        def generate(self, image, *, resume=None, on_submit=None):
            calls.append(resume)
            if resume is None:
                on_submit({"task": "t-1"})  # charged here
                raise BackendError("poll blip", retryable=True)
            assert resume == {"task": "t-1"}
            return real.generate(image)

        def healthy(self):
            return True

    world.pipeline.backend = PaidFlaky()
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step()
    world.store._exec("UPDATE jobs SET next_run_at=0")
    world.step()
    alice.wait_for(lambda g: any("Suggested post" in r.text for r in g))
    assert calls == [None, {"task": "t-1"}]
    rows = [r for r in world.store.spend_breakdown() if r["item"].startswith("image_to_3d")]
    assert sum(r["n"] for r in rows) == 1  # one charge, recorded at submit


def test_x_api_usage_counts_toward_the_cap(world):
    alice = world.user()
    make_model(world, alice)
    items = {r["item"]: r for r in world.store.spend_breakdown() if r["provider"] == "x"}
    assert items["send (est)"]["n"] >= 6 and items["send (est)"]["usd"] == pytest.approx(0.015 * items["send (est)"]["n"])
    assert "event_read (est)" in items


def test_delete_does_not_reset_limits(make_world):
    world = make_world(DAILY_USER_QUOTA="1")
    alice = world.user()
    make_model(world, alice)
    alice.send_text("/delete")
    world.step()
    alice.wait_for(lambda g: any(r.text.startswith("Deleted") for r in g))
    assert not world.store._one("SELECT 1 FROM usage WHERE user_id=?", (ALICE,))  # no raw id kept
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step()
    assert alice.wait_for(lambda g: any("your 1 for today" in r.text for r in g))


def test_no_file_or_folder_is_named_after_a_person(world):
    alice = world.user()
    make_model(world, alice)
    assert files(world)  # the photo, the design and the model wait for follow-ups
    assert [p for p in world.settings.data_dir.rglob("*") if ALICE in p.name] == []
    alice.send_text("/delete")
    world.step()
    alice.wait_for(lambda g: any(r.text.startswith("Deleted") for r in g))
    assert files(world) == []


@pytest.mark.parametrize("replayed", [False, True])
def test_delete_leaves_the_persons_id_in_no_table(world, replayed):
    alice = world.user()
    make_model(world, alice)
    world.store.add_usage(f"{ALICE}#triage_told", 1)
    alice.send_text("/delete")
    event = _stream(world, ALICE)
    world.step()
    alice.wait_for(lambda g: any(r.text.startswith("Deleted") for r in g))
    if replayed:  # the sweep read the message first; the activity stream reconnects and sends it again
        world.transport.note_activity(event)
        world.transport.tick(sweep_every=999)
    world.step()  # the bot reads the thread again, with its own reply in it
    tables = [r["name"] for r in world.store._all("SELECT name FROM sqlite_master WHERE type='table'")]
    left = [t for t in tables for r in world.store._all(f"SELECT * FROM {t}") if ALICE in str(tuple(r))]
    assert left == []
    assert files(world) == []
    assert world.store.usage(f"{ALICE}#triage_told") == 1
    # The /delete message is not read as a new one, and the next message is.
    time.sleep(0.3)
    assert not any(r.text.startswith("Deleted") for r in alice.inbox())
    alice.send_text("/about")
    world.step()
    assert alice.wait_for(lambda g: any(r.text == copy.ABOUT for r in g))


def test_every_message_sent_right_after_delete_is_read(world):
    alice = world.user()
    alice.send_text("/about")
    world.step()
    alice.send_text("/delete")
    world.step()
    alice.wait_for(lambda g: any(r.text.startswith("Deleted") for r in g))
    alice.send_photo(scenario_photo("animal"), caption="toy")
    alice.send_text("thanks")
    world.step()
    assert alice.wait_for(lambda g: any(r.text.startswith("Here's your model") for r in g))


def test_a_message_sent_after_delete_is_answered_when_the_bot_was_away(world):
    alice = world.user()
    alice.send_text("/delete")
    world.step()
    alice.wait_for(lambda g: any(r.text.startswith("Deleted") for r in g))
    alice.send_text("/about")
    world.transport.clock = lambda: time.time() + 40 * 60
    world.step()
    assert alice.wait_for(lambda g: any(r.text == copy.ABOUT for r in g))


@pytest.mark.parametrize("links", [False, True])
@pytest.mark.parametrize("moment", ["mesh check", "failed render", "result send", "design-only send", "last send"])
def test_delete_while_a_job_runs_leaves_the_persons_id_in_no_table(make_world, monkeypatch, moment, links):
    from forge_bot import pipeline
    from forge_bot.render.turntable import RenderError

    world = make_world(PUBLIC_BASE_URL="http://127.0.0.1:1") if links else make_world()
    alice = world.user()
    alice.send_photo(scenario_photo("animal"), caption="toy")
    world.step(jobs=False)
    alice.wait_for(lambda g: any(r.text.startswith("On it.") for r in g))
    deleted = []

    def delete():
        if not deleted:
            deleted.append(True)
            world.conversation._delete(ALICE, alice.conv, [])

    if moment == "mesh check":
        check = pipeline.mesh_quality
        monkeypatch.setattr(pipeline, "mesh_quality", lambda glb: (delete(), check(glb))[1])
    elif moment == "failed render":
        def broken(_glb):
            delete()
            raise RenderError("GL context lost")

        world.pipeline.renderer.turntable = broken
    else:
        if moment == "design-only send":
            world.fake3d.fail = 10
            world.store._exec("UPDATE jobs SET max_attempts=1")
        send = world.pipeline.out.send

        def sending(conv, out):
            if (out.text.startswith("Suggested post") if moment == "last send" else out.media):
                delete()
            return send(conv, out)

        monkeypatch.setattr(world.pipeline.out, "send", sending)
    assert world.workers.run_one()
    assert deleted
    assert world.store._one("SELECT status FROM jobs")["status"] == "cancelled"
    tables = [r["name"] for r in world.store._all("SELECT name FROM sqlite_master WHERE type='table'")]
    left = [(t, tuple(r)) for t in tables for r in world.store._all(f"SELECT * FROM {t}") if ALICE in str(tuple(r))]
    assert left == []
    assert files(world) == []


def test_delete_unlinks_jobs_and_threads_from_the_person(world):
    alice = world.user()
    make_model(world, alice)
    alice.send_text("/delete")
    world.step()
    alice.wait_for(lambda g: any(r.text.startswith("Deleted") for r in g))
    assert not world.store._one("SELECT 1 FROM jobs WHERE user_id=?", (ALICE,))
    assert not world.store._one("SELECT 1 FROM inbox WHERE sender_id=?", (ALICE,))


def test_crypto_requests_are_refused(world):
    alice = world.user()
    alice.send_text("hi")
    world.step()
    alice.wait_for(lambda g: len(g) >= 3)
    alice.send_text("a bitcoin coin mascot")
    world.step()
    assert alice.wait_for(lambda g: any("crypto" in r.text for r in g))
    assert world.xai_sim.count("/v1/images/generations") == 0


def test_no_followup_buttons_when_nothing_is_kept(make_world):
    world = make_world(FOLLOWUP_WINDOW_MIN="0")
    alice = world.user()
    out = make_model(world, alice)
    main = next(r for r in out if r.text.startswith("Here's your model"))
    assert main.quick_reply is None
    assert world.store.assets(ALICE) is None
