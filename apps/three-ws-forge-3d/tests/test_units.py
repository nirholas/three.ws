"""Unit tests: pure logic, no simulator."""

from __future__ import annotations

import io
import json
import logging
import os
import sqlite3
import stat
import time
import urllib.request

import pytest
import trimesh
from PIL import Image

from forge_bot import log as flog
from forge_bot import media, styles, textfilter
from forge_bot.budget import Budget
from forge_bot.config import ConfigError, Settings
from forge_bot.safety import IMAGE_SCHEMA, decide_image, decide_text
from forge_bot.store import Store
from forge_bot.xchat.crypto import MEDIA_TYPES, attachment, canonical
from forge_bot.xchat.transport import Media, Outbound

BASE_ENV = {
    "X_ACCESS_TOKEN": "t", "CHAT_PRIVATE_KEYS_B64": "AAAA", "CHAT_SIGNING_KEY_VERSION": "1",
    "XAI_API_KEY": "k", "DATA_DIR": "/tmp/forge-test-data",
}


def settings(**over) -> Settings:
    return Settings.from_env({**BASE_ENV, **over})


# -- config ----------------------------------------------------------------------------------

def test_config_reports_every_problem_at_once():
    with pytest.raises(ConfigError) as err:
        Settings.from_env({"FORGE_3D_BACKEND": "fal", "DAILY_USER_QUOTA": "lots", "X_API_BASE": "http://evil.example"})
    text = "\n".join(err.value.problems)
    for needle in ("X_ACCESS_TOKEN", "CHAT_PRIVATE_KEYS_B64", "XAI_API_KEY", "FAL_KEY", "DAILY_USER_QUOTA", "X_API_BASE"):
        assert needle in text


def test_config_defaults_and_redaction():
    s = settings()
    assert s.backend == "local" and s.daily_user_quota == 5 and s.daily_spend_cap_usd == 20
    red = s.redacted()
    assert red["x_access_token"] == "set" and red["xai_api_key"] == "set" and red["chat_private_keys_b64"] == "set"
    assert red["chat_signing_key_version"] == "1"
    assert "AAAA" not in json.dumps(red)


def test_config_accepts_loopback_and_service_names_over_http():
    assert settings(X_API_BASE="http://127.0.0.1:9000").x_api_base == "http://127.0.0.1:9000"
    assert settings(LOCAL3D_URL="http://triposr:8090").local3d_url == "http://triposr:8090"


# -- text filter -----------------------------------------------------------------------------

@pytest.mark.parametrize("text,reason", [
    ("n1gg3r", "slur"), ("f a g g o t", "slur"), ("I'll kill you", "threat"), ("kys", "threat"),
    ("pikachu", "trademark"), ("a Nike shoe", "trademark"), ("taylor swift", "public_figure"),
    ("an AR-15", "weapon"), ("ghost gun lower receiver", "weapon"), ("nude statue", "sexual"),
])
def test_textfilter_refuses(text, reason):
    assert textfilter.check(text) == textfilter.Verdict(False, reason)


@pytest.mark.parametrize("text", [
    "a ceramic teapot shaped like a snail", "my dog Biscuit", "a bath bomb", "a comic strip frame",
    "a drake (male duck)", "glue stick holder", "a radio receiver from 1950",
])
def test_textfilter_allows(text):
    assert textfilter.check(text).ok


def test_textfilter_length_and_names():
    assert textfilter.check("x" * 500).reason == "too_long"
    assert textfilter.clean_name("  biscuit <script>  ") == "Biscuit Script"
    assert textfilter.clean_name("../../etc/passwd") == "Etcpasswd"


# -- safety rules ----------------------------------------------------------------------------

OK_IMAGE = {k: False for k in IMAGE_SCHEMA["required"]} | {
    "subject": "animal", "description": "a dog", "people_count": 0, "single_clear_subject": True}


@pytest.mark.parametrize("field,reason", [
    ("nudity_or_sexual", "sexual"), ("apparent_minor_present", "minor"), ("public_figure_present", "public_figure"),
    ("violence_or_gore", "violence"), ("hate_symbol", "hate"), ("weapon_focus", "weapon"),
    ("trademark_character", "trademark"),
])
def test_decide_image_refusals(field, reason):
    assert decide_image({**OK_IMAGE, field: True}).reason == reason


def test_decide_image_fails_closed_on_missing_fields():
    assert decide_image({"subject": "animal"}).refused  # every flag missing -> treated as true
    assert decide_image({}).refused


def test_decide_image_person_needs_consent_and_unclear_refused():
    assert decide_image({**OK_IMAGE, "subject": "person", "people_count": 1}).action == "consent"
    assert decide_image({**OK_IMAGE, "people_count": 2}).action == "consent"
    assert decide_image({**OK_IMAGE, "single_clear_subject": False}).reason == "unclear"
    assert decide_image(OK_IMAGE).action == "allow"


def test_decide_text():
    ok = {"names_real_person": False, "trademark": False, "weapon": False, "sexual": False, "minor_sexual": False,
          "hateful_or_harassing": False, "violent": False, "crypto": False, "makeable": True}
    assert decide_text(ok).action == "allow"
    assert decide_text({**ok, "makeable": False}).reason == "not_makeable"
    assert decide_text({**ok, "names_real_person": True}).reason == "real_person"
    assert decide_text({"makeable": True}).refused  # missing flags fail closed


# -- styles ----------------------------------------------------------------------------------

def test_style_lookup():
    assert styles.find("make it clay please").id == "clay"
    assert styles.find("2").id == "toy"
    assert styles.find("Low poly").id == "lowpoly"
    assert styles.find("something") is None
    assert "plain light gray" in styles.photo_prompt(styles.BY_ID["real"], False)
    assert "fully clothed" in styles.photo_prompt(styles.BY_ID["real"], True)


@pytest.mark.parametrize("style", styles.STYLES, ids=lambda s: s.id)
def test_reference_prompts_suit_image_to_3d(style):
    """Painted highlights end up baked into the model as white patches ("glossy vinyl" comes back as
    "metallic"), and TripoSR reads every picture as taken level with the subject."""
    for prompt in (styles.photo_prompt(style, False), styles.text_prompt(style, "a fox")):
        assert "no reflections, glare, shiny highlights" in prompt and "glossy" not in prompt
        assert "level with the middle of the" in prompt and "above eye level" not in prompt
        # "Keep its colors" next to "white marble" gives a furry, dog-colored dog on a marble plinth.
        assert not (style.recolored and "colors," in prompt)
        assert style.shape and style.shape in prompt  # every style says what shapes it is made of


# -- store and budget ------------------------------------------------------------------------

def test_enqueue_is_idempotent_and_leases_are_reclaimed(tmp_path):
    clock = [1000.0]
    store = Store(tmp_path / "s.sqlite", clock=lambda: clock[0])
    a, created = store.enqueue("k1", "u", "c", "forge", {"x": 1})
    b, again = store.enqueue("k1", "u", "c", "forge", {"x": 2})
    assert created and not again and a == b
    job = store.claim(lease_s=10)
    assert job["id"] == a and job["attempts"] == 1
    assert store.claim(lease_s=10) is None
    clock[0] += 11
    again_job = store.claim(lease_s=10)
    assert again_job["id"] == a and again_job["attempts"] == 2


def test_inbox_records_once(tmp_path):
    store = Store(tmp_path / "s.sqlite")
    assert store.inbox_add("c", "e1", "u", {"text": "hi"})
    assert not store.inbox_add("c", "e1", "u", {"text": "hi"})
    assert store.seen("c", "e1")
    row = store.inbox_pending()[0]
    store.inbox_done(row["id"])
    assert store.inbox_pending() == []
    assert store._one("SELECT payload FROM inbox")["payload"] == "{}"  # text dropped once handled


def test_the_old_thread_list_is_dropped_on_start(tmp_path):
    path = tmp_path / "s.sqlite"
    old = sqlite3.connect(path)
    old.execute("CREATE TABLE watched (conversation_id TEXT PRIMARY KEY, peer_user_id TEXT, updated_at REAL NOT NULL)")
    old.execute("INSERT INTO watched VALUES ('1-2', '2', 0)")
    old.commit()
    old.close()
    assert not Store(path)._one("SELECT 1 FROM sqlite_master WHERE name='watched'")


def test_event_bookkeeping_of_an_older_database_is_kept(tmp_path):
    path = tmp_path / "s.sqlite"
    store = Store(path)
    store._exec("INSERT INTO seen_events VALUES ('1-2', 'e1', 5)")
    store._exec("INSERT INTO cursors VALUES ('1-2', 1)")
    store.close()
    store = Store(path)
    assert store.seen("1-2", "e1") and store.bootstrapped("1-2")
    for table in ("seen_events", "cursors"):
        assert store._one(f"SELECT COUNT(*) AS n FROM {table} WHERE conversation_id LIKE 'h:%'")["n"] == 1
        assert store._one(f"SELECT COUNT(*) AS n FROM {table}")["n"] == 1


def test_budget_admission(tmp_path):
    s = settings(DAILY_USER_QUOTA="2", DAILY_SPEND_CAP_USD="0.12", PRICE_IMAGE_USD="0.05", ADMIN_USER_ID="9")
    store = Store(tmp_path / "s.sqlite")
    alerts = []
    b = Budget(store, s, alert=alerts.append)
    n = [0]

    def enq(user):
        def go(reserved):
            n[0] += 1
            return store.enqueue(f"k{n[0]}", user, "c", "forge", {}, reserved_usd=reserved)[1]
        return go

    def finish_all():
        while (job := store.claim(60)) is not None:
            store.finish(job["id"], "done")

    assert b.admit("u", "forge", enq("u")) == (True, "")
    assert b.admit("u", "forge", enq("u"))[1] == "one_at_a_time"
    finish_all()
    assert b.admit("u", "forge", enq("u"))[0]
    finish_all()
    assert b.admit("u", "forge", enq("u"))[1] == "quota"
    assert b.admit("9", "forge", enq("9"))[0]  # admin skips the quota
    finish_all()
    assert b.admit("x", "forge", lambda r: False)[1] == "duplicate"
    assert store.usage("x") == 0
    b.record("j", "xai", "imagine_image", 0.07, True)
    assert alerts and "50%" in alerts[0]
    assert b.admit("v", "forge", enq("v"))[1] == "sold_out"
    b.record("j", "xai", "imagine_image", 0.06, True)
    assert len(alerts) == 3  # 50, 80, 100 each once
    b.check_alerts()
    assert len(alerts) == 3
    b.refund("u")
    assert store.usage("u") == 1


def test_concurrent_admissions_cannot_overshoot_the_cap(tmp_path):
    import threading

    s = settings(DAILY_SPEND_CAP_USD="0.10", PRICE_IMAGE_USD="0.05", PRICE_X_SEND_USD="0")
    store = Store(tmp_path / "s.sqlite")
    b = Budget(store, s)
    results = []

    def one(i):
        results.append(b.admit(f"u{i}", "forge", lambda r: store.enqueue(f"k{i}", f"u{i}", "c", "forge", {},
                                                                          reserved_usd=r)[1])[0])

    threads = [threading.Thread(target=one, args=(i,)) for i in range(12)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sum(results) == 2  # $0.10 cap / $0.05 per model
    assert store.reserved() <= 0.10 + 1e-9


def test_delete_user_returns_every_file(tmp_path):
    store = Store(tmp_path / "s.sqlite")
    store.set_assets("u", {"paths": ["/a", "/b"]}, 60)
    store.add_link("tok", "u", {"path": "/c"}, 60)
    store.enqueue("k", "u", "c", "forge", {"paths": ["/d"]})
    store.inbox_add("c", "e", "u", {"images": ["/e"]})
    store.add_usage("u", 3)
    out = store.delete_user("u")
    assert sorted(out["paths"]) == ["/a", "/b", "/c", "/d", "/e"]
    assert store.assets("u") is None and store.link("tok") is None
    # Today's count survives under a keyed hash (so /delete is no quota reset); the raw id is gone.
    assert store.usage("u") == 3 and not store._one("SELECT 1 FROM usage WHERE user_id='u'")
    assert store.job_status(store._one("SELECT id FROM jobs")["id"]) == "cancelled"


def test_expired_assets_and_links(tmp_path):
    clock = [0.0]
    store = Store(tmp_path / "s.sqlite", clock=lambda: clock[0])
    store.set_assets("u", {"paths": ["/x"]}, 10)
    store.add_link("t" * 30, "u", {"path": "/y"}, 20)
    clock[0] = 15
    assert store.expired() == ["/x"]
    assert store.link("t" * 30)
    clock[0] = 25
    assert store.expired() == ["/y"]


# -- media hygiene ---------------------------------------------------------------------------

def _jpeg_with_gps() -> bytes:
    im = Image.new("RGB", (300, 200), (10, 120, 200))
    exif = Image.Exif()
    exif[0x010F] = "SecretPhoneMaker"
    exif[0x8825] = {2: (40.0, 26.0, 46.0)}
    buf = io.BytesIO()
    im.save(buf, "JPEG", exif=exif)
    return buf.getvalue()


def test_normalize_strips_exif_and_writes_private(tmp_path):
    raw = _jpeg_with_gps()
    assert b"SecretPhoneMaker" in raw
    path = media.store_upload(raw, tmp_path)
    data = open(path, "rb").read()
    assert b"SecretPhoneMaker" not in data and not Image.open(io.BytesIO(data)).getexif()
    assert stat.S_IMODE(os.stat(path).st_mode) == 0o600
    assert stat.S_IMODE(os.stat(os.path.dirname(path)).st_mode) == 0o700


def test_normalize_rejects_bad_inputs():
    with pytest.raises(media.BadImage, match="unreadable"):
        media.normalize_image(b"not an image at all" * 20)
    tiny = io.BytesIO()
    Image.new("RGB", (20, 20)).save(tiny, "PNG")
    with pytest.raises(media.BadImage, match="too_small"):
        media.normalize_image(tiny.getvalue())
    # Decompression bomb: a tiny PNG that claims 100k x 100k pixels.
    bomb = io.BytesIO()
    Image.new("1", (10000, 5000)).save(bomb, "PNG")
    with pytest.raises(media.BadImage, match="too_many_pixels"):
        media.normalize_image(bomb.getvalue())
    bmp = io.BytesIO()
    Image.new("RGB", (100, 100)).save(bmp, "BMP")
    with pytest.raises(media.BadImage, match="unsupported_format"):
        media.normalize_image(bmp.getvalue())


def test_normalize_flattens_gif_and_alpha():
    gif = io.BytesIO()
    frames = [Image.new("P", (120, 120), i) for i in (1, 2)]
    frames[0].save(gif, "GIF", save_all=True, append_images=frames[1:])
    out = Image.open(io.BytesIO(media.normalize_image(gif.getvalue())))
    assert out.format == "JPEG" and out.mode == "RGB"
    big = io.BytesIO()
    Image.new("RGBA", (4000, 3000), (0, 0, 0, 0)).save(big, "PNG")
    assert max(Image.open(io.BytesIO(media.normalize_image(big.getvalue()))).size) == media.MAX_SIDE


def test_sweep_orphans(tmp_path):
    keep = media.write_private(tmp_path, b"a", ".jpg")
    orphan = media.write_private(tmp_path, b"b", ".jpg")
    os.utime(orphan, (0, 0))
    os.utime(keep, (0, 0))
    assert media.sweep_orphans(tmp_path, {keep}, older_than_s=60, now=time.time()) == 1
    assert os.path.exists(keep) and not os.path.exists(orphan)


def test_sweep_removes_old_empty_folders(tmp_path):
    old, new, full = (tmp_path / name for name in ("old", "new", "full"))
    for folder in (old, new, full):
        folder.mkdir()
    keep = media.write_private(full, b"a", ".jpg")
    for path in (old, full, keep):
        os.utime(path, (0, 0))
    assert media.sweep_orphans(tmp_path, {keep}, older_than_s=60, now=time.time()) == 0
    assert not old.exists() and new.exists() and os.path.exists(keep)


# -- logging ---------------------------------------------------------------------------------

def test_logs_scrub_secrets_and_carry_no_content(capsys):
    flog.setup("INFO")
    logger = logging.getLogger("forge.test")
    flog.event(logger, "inbound", conv="1-2", note="Authorization: Bearer abcdefghijklmnop12345")
    logger.info("token=supersecret and key xai-AAAAAAAAAAAAAAAAAAAAAA and blob " + "A" * 200)
    try:
        raise ValueError("user text: my secret caption")
    except ValueError:
        logger.exception("boom")
    out = capsys.readouterr().out
    assert "abcdefghijklmnop12345" not in out and "supersecret" not in out and "AAAAAAAAAAAAAAAAAAAAAA" not in out
    assert "my secret caption" not in out  # exception messages are not logged, only type and location
    assert '"exc": "ValueError"' in out
    logging.getLogger().handlers.clear()


# -- crypto helpers and message rules --------------------------------------------------------

def test_canonical_ids():
    assert canonical("222-111") == "111:222"
    assert canonical("1000:999") == "999:1000"
    assert canonical("g123") == "g123"


def test_attachment_descriptor():
    att = attachment("file", "H", b"glTF....", "m.glb")
    assert att["media_type"] == MEDIA_TYPES["file"] == 5 and att["width"] == 0
    assert att["filesize_bytes"] > len(b"glTF....")
    vid = attachment("video", "V", b"x" * 100, "v.mp4", 720, 1280, 6000)
    assert vid["duration_millis"] == 6000 and vid["media_type"] == 3


def test_files_must_travel_alone():
    Outbound(media=[Media("image", b"x", "a.jpg"), Media("video", b"y", "b.mp4")]).validate()
    with pytest.raises(ValueError):
        Outbound(media=[Media("image", b"x", "a.jpg"), Media("file", b"y", "m.glb")]).validate()


def test_chatxdk_is_pinned():
    import chat_xdk

    assert chat_xdk.__version__ == "0.8.4"


# -- eval budget -------------------------------------------------------------------------------

def test_eval_budget_stops_before_a_row_could_pass_it():
    from eval.run_eval import ROW_ESTIMATE_USD, next_row_cost

    assert next_row_cost([]) == ROW_ESTIMATE_USD >= 0.075  # a row costs about $0.075
    rows = [{"cost_usd": 0.0749}, {"cost_usd": 0.11}, {"cost_usd": 0.5, "reused_reference": True}, {"error": "x"}]
    assert next_row_cost(rows) == 0.11
    spent, budget = 0.075, 0.14
    assert spent + next_row_cost(rows[:1]) > budget  # the old fixed $0.06 would have started a row and ended at $0.15


# -- xAI client error mapping ----------------------------------------------------------------

def test_xai_maps_moderation_and_costs():
    from forge_bot import xai as xai_mod
    from sim.xai_sim import XaiSim

    sim = XaiSim(b"\xff\xd8\xff" + b"0" * 100)
    try:
        client = xai_mod.Xai("test-xai-key", sim.url, vision_model="v", image_model="i", video_model="m",
                             price_vision=0.01, price_image=0.5, price_video_second=0.1, sleep=lambda s: None)
        img, cost = client.image("a teapot")
        assert cost.actual and cost.usd == pytest.approx(0.04)
        sim.block_images = True
        with pytest.raises(xai_mod.Blocked):
            client.image("a teapot")
        sim.block_images = False
        sim.fail_images = 1
        with pytest.raises(xai_mod.XaiError) as err:
            client.image("a teapot")
        assert err.value.retryable
        video, vcost = client.video("dance", b"\xff\xd8\xff" + b"0" * 100, 6)
        assert video[4:8] == b"ftyp" and vcost.usd == pytest.approx(0.19)
        sim.block_video = True
        with pytest.raises(xai_mod.Blocked):
            client.video("dance", b"\xff\xd8\xff" + b"0" * 100, 6)
        bad = xai_mod.Xai("wrong", sim.url, vision_model="v", image_model="i", video_model="m",
                          price_vision=0.01, price_image=0.5, price_video_second=0.1)
        with pytest.raises(xai_mod.XaiError) as err:
            bad.image("x")
        assert not err.value.retryable
    finally:
        sim.stop()


# -- web viewer ------------------------------------------------------------------------------

def test_viewer_links_expire_and_send_safe_headers(tmp_path):
    import threading

    from forge_bot.web import Health, make_server

    clock = [time.time()]
    store = Store(tmp_path / "s.sqlite", clock=lambda: clock[0])
    glb = trimesh.Scene(trimesh.creation.box()).export(file_type="glb")
    path = media.write_private(tmp_path, glb, ".glb")
    token = "A" * 32
    store.add_link(token, "u", {"path": path, "kind": "glb", "title": "Biscuit <b>"}, 60)
    health = Health()
    health.beat("delivery")
    httpd = make_server("127.0.0.1", 0, store, health, lambda: True)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{httpd.server_address[1]}"
    try:
        page = urllib.request.urlopen(f"{base}/m/{token}")
        body = page.read().decode()
        assert "Biscuit &lt;b&gt;" in body and "<b>" not in body.split("<title>")[1].split("</title>")[0]
        assert page.headers["X-Robots-Tag"] == "noindex, nofollow" and "script-src 'self'" in page.headers["Content-Security-Policy"]
        assert urllib.request.urlopen(f"{base}/m/{token}/file").read()[:4] == b"glTF"
        assert json.loads(urllib.request.urlopen(f"{base}/readyz").read())["ok"]
        clock[0] += 61
        with pytest.raises(urllib.error.HTTPError) as err:
            urllib.request.urlopen(f"{base}/m/{token}")
        assert err.value.code == 410
        with pytest.raises(urllib.error.HTTPError) as err:
            urllib.request.urlopen(f"{base}/m/../../etc/passwd")
        assert err.value.code == 404
    finally:
        httpd.shutdown()


# -- printable -------------------------------------------------------------------------------

def test_printable_repairs_open_meshes():
    from forge_bot.render.printable import make_printable

    sphere = trimesh.creation.icosphere(subdivisions=3)
    open_mesh = trimesh.Trimesh(sphere.vertices.copy(), sphere.faces[:-40].copy(), process=False)
    assert not open_mesh.is_watertight
    glb = trimesh.Scene(open_mesh).export(file_type="glb")
    p = make_printable(glb, height_mm=50)
    m = trimesh.load(io.BytesIO(p.stl), file_type="stl")
    assert m.is_watertight and m.volume > 0 and round(m.extents[2]) == 50 and len(m.split()) == 1


def test_retention_purges_pending_state_usage_and_old_jobs(tmp_path):
    clock = [1_000_000.0]
    store = Store(tmp_path / "s.sqlite", clock=lambda: clock[0])
    pending = media.write_private(tmp_path, b"x", ".jpg")
    store.save_user({"user_id": "u", "state": "await_style",
                     "state_data": {"prompt": "secret description", "image_path": pending}})
    store.add_usage("u", 1)
    jid, _ = store.enqueue("k", "u", "c", "forge", {})
    store.finish(jid, "done")
    clock[0] += 3 * 3600
    expired = store.expired()
    assert pending in expired
    assert store.user("u")["state"] == "idle" and store.user("u")["state_data"] == {}
    clock[0] += 31 * 86400
    store.expired()
    assert store.usage("u", day="1970-01-12") == 0
    assert store._one("SELECT COUNT(*) AS n FROM usage")["n"] == 0
    assert store._one("SELECT COUNT(*) AS n FROM jobs")["n"] == 0


@pytest.mark.parametrize("text", ["a musk ox", "a tesla coil", "the pope hat", "a dike wall in holland"])
def test_textfilter_fewer_false_positives(text):
    assert textfilter.check(text).ok


@pytest.mark.parametrize("text", ["a crypto wallet with ethereum logo", "a solana token mascot", "an NFT frame"])
def test_textfilter_refuses_crypto(text):
    assert textfilter.check(text).reason == "crypto"


def test_attachments_are_read_in_either_shape():
    from forge_bot.xchat.transport import _attachments_of

    nested = {"media": {"media_hash_key": "a", "type": "IMAGE"}}
    flat = {"media_hash_key": "b", "type": "IMAGE"}
    got = _attachments_of({"attachments": [flat, {"media_hash_key": "a", "type": "IMAGE"}, "junk"]},
                          {"attachments": [nested, {"url": "https://x"}]})
    assert [m and m["media_hash_key"] for m in got] == ["a", None, "b"]  # a top-level non-media entry is skipped


# -- demo video ----------------------------------------------------------------------------------

def test_demo_video_scrolls_to_the_latest_message():
    """The demo pinned the conversation to the top once it overflowed, so the model never appeared."""
    import numpy as np
    from PIL import Image

    from scripts.record_demo import Composer, H, Item

    items = [Item("bot" if i % 2 else "user", f"message {i} " + "words " * 30, at=0.0) for i in range(12)]
    items.append(Item("bot", "Here's your model.", images=[Image.new("RGB", (300, 300), (0, 255, 0))], at=0.0))
    frame = np.asarray(Composer(items, "footer").frame(1.0))
    green = (frame[..., 0] < 30) & (frame[..., 1] > 225) & (frame[..., 2] < 30)
    rows = np.nonzero(green.any(axis=1))[0]
    assert rows.size and rows.max() > H // 2  # the newest bubble is on screen, near the bottom
