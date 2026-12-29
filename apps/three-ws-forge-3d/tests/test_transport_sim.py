"""Transport against the simulator: real chatxdk on both ends, real HTTP."""

from __future__ import annotations

import io
import time

import pytest
from PIL import Image

from forge_bot.http import HttpError
from forge_bot.store import Store
from forge_bot.xchat.api import RateLimited, SendProblem, XApi
from forge_bot.xchat.crypto import Crypto
from forge_bot.xchat.transport import Media, Outbound, Transport
from sim.peer import SimUser, make_identity
from sim.server import SimServer

BOT = "1000000001"
ALICE = "2000000002"


def png(w=200, h=160, color=(200, 80, 40)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), color).save(buf, "PNG")
    return buf.getvalue()


@pytest.fixture()
def world(tmp_path):
    sim = SimServer().start()
    bot_id = make_identity(sim, BOT, "forgebot", token="bot-token")
    sim.state.tokens["app-bearer"] = "app"
    alice_id = make_identity(sim, ALICE, "alice")
    api = XApi(sim.url, "bot-token", "app-bearer")
    crypto = Crypto.from_blob(bot_id.blob_b64, BOT, "1")
    store = Store(tmp_path / "bot.sqlite")
    transport = Transport(api, crypto, store, BOT, tmp_path / "tmp", sleep=lambda s: None)
    alice = SimUser(sim, alice_id, BOT, tmp_path)
    yield sim, transport, store, alice
    sim.stop()


def test_encrypted_photo_roundtrip_and_media_reply(world):
    sim, transport, store, alice = world
    alice.send_photo(png(), caption="make my teapot")
    transport.sweep()
    rows = store.inbox_pending()
    assert len(rows) == 1
    payload = rows[0]["payload"]
    assert payload["text"] == "make my teapot"
    assert len(payload["images"]) == 1
    # The stored photo is a re-encoded JPEG (EXIF dropped), mode 600.
    import os
    import stat

    assert stat.S_IMODE(os.stat(payload["images"][0]).st_mode) == 0o600
    assert Image.open(payload["images"][0]).format == "JPEG"

    conv = rows[0]["conversation_id"]
    video = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 5000
    transport.send(conv, Outbound(
        text="here's your model",
        media=[Media("image", png(64, 64), "model.png", 64, 64), Media("video", video, "spin.mp4", 720, 1280, 6000)],
        quick_reply={"request": {"options": {"id": "next1", "options": [{"id": "print", "label": "Print"}]}}},
        ctas=[{"label": "View in 3D", "url": "https://example.org/m/x"}],
    ))
    transport.send(conv, Outbound(text="", media=[Media("file", b"glTF" + b"\x02\x00\x00\x00" * 10, "model.glb")]))
    got = alice.wait_for(lambda g: len(g) >= 2, timeout=10)
    first, second = got[0], got[1]
    assert first.text == "here's your model"
    assert [m["kind"] for m in first.media] == ["image", "video"]
    assert first.media[1]["data"] == video
    assert first.media[1]["duration_ms"] == 6000
    assert first.quick_reply["request"]["options"]["options"][0]["id"] == "print"
    assert first.ctas[0]["url"] == "https://example.org/m/x"
    assert second.media[0]["filename"] == "model.glb" and second.media[0]["kind"] == "file"


def test_duplicate_and_replayed_events_are_recorded_once(world):
    sim, transport, store, alice = world
    alice.send_photo(png())
    transport.sweep()
    transport._updated.clear()  # force a re-poll of the same thread
    transport.sweep()
    transport.poll(alice.conv)
    assert len(store.inbox_pending()) == 1


def test_message_request_accept_then_encrypted_reply(world):
    sim, transport, store, alice = world
    alice.send_request_text("hi! can you make 3D models?")
    # Requests are not in the primary inbox: only the activity stream finds them.
    transport.sweep()
    assert store.inbox_pending() == []
    transport.note_activity(_stream_doc(sim, ALICE))
    transport.tick(sweep_every=999)
    rows = store.inbox_pending()
    assert len(rows) == 1 and rows[0]["payload"]["request"] is True
    assert rows[0]["payload"]["text"] == "hi! can you make 3D models?"
    transport.accept_request(rows[0]["conversation_id"])
    transport.send(rows[0]["conversation_id"], Outbound(text="welcome"))
    got = alice.wait_for(lambda g: len(g) >= 1, timeout=10)
    assert got[0].text == "welcome"
    # Now encrypted: a photo works.
    alice.send_photo(png())
    transport.sweep()
    assert any(r["payload"]["images"] for r in store.inbox_pending())


def test_stale_key_send_recovers(world):
    sim, transport, store, alice = world
    alice.send_photo(png())
    transport.sweep()
    conv = store.inbox_pending()[0]["conversation_id"]
    # Alice rotates the conversation key; the bot's cached key is now stale.
    prep = alice.crypto.prepare_key_change(alice.conv)
    alice.api.add_conversation_keys(prep["rest_conversation_id"], prep["request_body"])
    transport.send(conv, Outbound(text="after rotation"))
    got = alice.wait_for(lambda g: any(r.text == "after rotation" for r in g), timeout=10)
    assert got


def test_a_first_key_upload_that_fails_is_tried_again(world):
    sim, transport, store, alice = world
    alice.send_request_text("hi!")
    transport.note_activity(_stream_doc(sim, ALICE))
    transport.tick(sweep_every=999)
    conv = store.inbox_pending()[0]["conversation_id"]
    transport.accept_request(conv)
    sim.state.fail_next("POST", r"/keys$", 503)
    with pytest.raises(HttpError):
        transport.send(conv, Outbound(text="one"))
    assert not transport.crypto.has_key(conv)
    transport.send(conv, Outbound(text="two"))
    assert alice.wait_for(lambda g: any(r.text == "two" for r in g), timeout=10)


def test_a_rotated_key_whose_upload_fails_is_not_used(world):
    sim, transport, store, alice = world
    alice.send_photo(png())
    transport.sweep()
    conv = store.inbox_pending()[0]["conversation_id"]
    before = transport.crypto.conversation_keys(conv)
    transport.api.send_message = lambda *_a: (_ for _ in ()).throw(SendProblem("recipient_key_changed", "send"))
    sim.state.fail_next("POST", r"/keys$", 503)
    with pytest.raises(HttpError):
        transport.send(conv, Outbound(text="one"))
    assert transport.crypto.conversation_keys(conv) == before


def test_rate_limit_is_surfaced_with_retry_after(world):
    sim, transport, store, alice = world
    sim.state.fail_next("GET", r"^/2/chat/conversations$", 429, headers={"retry-after": "7"})
    with pytest.raises(RateLimited) as err:
        transport.sweep()
    assert err.value.retry_after == 7
    sim.state.fail_next("GET", r"^/2/chat/conversations$", 429, headers={"retry-after": "7"})
    transport.tick(sweep_every=5)  # 429 again: tick cools down instead of raising
    before = len([c for c in sim.state.calls if c[1] == "/2/chat/conversations"])
    transport._next_sweep = 0
    transport.tick(sweep_every=5)  # still cooling: no call made
    after = len([c for c in sim.state.calls if c[1] == "/2/chat/conversations"])
    assert before == after == 2


def test_activity_stream_delivers_live_events(world):
    sim, transport, store, alice = world
    api = transport.api
    api.subscribe(BOT)
    seen = []
    stop = {"v": False}
    import threading

    def consume():
        for doc in api.activity_stream(stop=lambda: stop["v"]):
            seen.append(doc)
            transport.note_activity(doc)
            if len(seen) >= 1:
                stop["v"] = True
                return

    t = threading.Thread(target=consume, daemon=True)
    t.start()
    time.sleep(0.3)
    alice.send_photo(png())
    t.join(timeout=10)
    assert seen and seen[0]["data"]["event_type"] == "chat.received"
    transport.tick(sweep_every=999)
    assert len(store.inbox_pending()) == 1


def _stream_doc(sim, sender):
    conv = sim.state.conversation(sender, BOT)
    ev = conv.events[-1]
    return {"data": {"event_type": "chat.received", "event_uuid": "u1", "payload": {
        "id": ev.sequence_id, "sender_id": sender, "conversation_id": conv.id.replace(":", "-"),
        "created_at_msec": str(ev.created_at_msec), "encoded_event": ev.encoded, "is_message_request": True}}}


def test_sweep_skips_threads_the_stream_just_reported(world):
    sim, transport, store, alice = world
    transport.stream_enabled = True
    alice.send_photo(png())
    conv = sim.state.conversation(ALICE, BOT)
    ev = conv.events[-1]
    transport.note_activity({"data": {"event_type": "chat.received", "event_uuid": "s1", "payload": {
        "id": ev.sequence_id, "sender_id": ALICE, "conversation_id": conv.id.replace(":", "-"),
        "encoded_event": ev.encoded}}})
    transport.tick(sweep_every=0)  # stream item: first sight -> one bootstrap poll
    polls = [c for c in sim.state.calls if c[1].endswith("/events")]
    transport._next_sweep = 0
    transport.tick(sweep_every=0)  # sweep: the thread changed, but the stream covered it
    assert [c for c in sim.state.calls if c[1].endswith("/events")] == polls
    assert len(store.inbox_pending()) == 1


def test_malformed_attachment_size_does_not_block_the_thread(world):
    sim, transport, store, alice = world
    alice.send_photo(png())
    transport.sweep()
    conv = store.inbox_pending()[0]["conversation_id"]
    # A custom client sends an attachment whose size is not a number.
    ev = {"type": "Message", "sender_id": ALICE, "content": {"text": "x", "attachments": [
        {"media": {"type": "IMAGE", "media_hash_key": "h", "filesize_bytes": "abc"}}]}}
    assert transport._record(conv, "evt-bad", ALICE, ev, "", False)
    bad = [r for r in store.inbox_pending() if r["event_id"] == "evt-bad"][0]
    assert bad["payload"]["unsupported"] == ["unreadable"]
