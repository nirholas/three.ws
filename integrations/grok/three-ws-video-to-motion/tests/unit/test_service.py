"""SSRF guard, rate limits, signed URLs, the durable queue and retention."""

import asyncio
import os
import time

import httpx
import pytest

from v2m.service import ssrf
from v2m.service.config import ApiKey, Settings
from v2m.service.limits import JobLimiter, SlidingWindow, identify, sign, verify
from v2m.service.store import Store

VIDEO = b"\x00\x00\x00\x18ftypmp42" + b"\0" * 200


def run(coro):
    return asyncio.run(coro)


def resolver(mapping):
    async def r(host, port):
        v = mapping[host]
        return v() if callable(v) else v
    return r


# ---------------------------------------------------------------- SSRF: address checks
@pytest.mark.parametrize("ip", ["127.0.0.1", "10.1.2.3", "172.16.5.4", "192.168.1.1", "169.254.169.254", "100.64.0.1",
                                "0.0.0.0", "::1", "fe80::1", "fc00::1", "fd00:ec2::254", "::ffff:127.0.0.1",
                                "::ffff:169.254.169.254", "2002:7f00:1::", "64:ff9b::a9fe:a9fe", "224.0.0.1", "240.0.0.1",
                                "198.18.0.5", "192.0.2.10"])
def test_private_and_special_addresses_blocked(ip):
    assert not ssrf.is_public_ip(ip)


@pytest.mark.parametrize("ip", ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "151.101.1.69"])
def test_public_addresses_allowed(ip):
    assert ssrf.is_public_ip(ip)


@pytest.mark.parametrize("url,code", [
    ("http://example.com/a.mp4", "bad_url"),
    ("ftp://example.com/a.mp4", "bad_url"),
    ("https://user:pw@example.com/a.mp4", "bad_url"),
    ("https://example.com:8443/a.mp4", "bad_url"),
    ("https:///a.mp4", "bad_url"),
    ("file:///etc/passwd", "bad_url"),
    ("https://" + "a" * 3000 + ".com/x", "bad_url"),
])
def test_url_shape_rejected(url, code):
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.vet(url, resolver({"example.com": ["93.184.216.34"]})))
    assert e.value.code == code


def test_hostname_resolving_to_private_is_blocked():
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.vet("https://internal.example/a.mp4", resolver({"internal.example": ["10.0.0.5"]})))
    assert e.value.code == "blocked_address"


def test_mixed_public_and_private_answers_blocked():
    # an attacker-controlled name answering with a public AND a private address
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.vet("https://mixed.example/a.mp4", resolver({"mixed.example": ["93.184.216.34", "127.0.0.1"]})))
    assert e.value.code == "blocked_address"


class Recorder(httpx.AsyncBaseTransport):
    """Fake network: records where each request was sent and answers from a script."""

    def __init__(self, script):
        self.script = script
        self.seen = []

    async def handle_async_request(self, request):
        self.seen.append((request.url.host, request.headers.get("host"), request.extensions.get("sni_hostname")))
        status, headers, body = self.script[len(self.seen) - 1]
        # a streamed body, as from a real connection (aiter_raw cannot replay pre-loaded content)
        return httpx.Response(status, headers=headers, stream=httpx.ByteStream(body))


def test_dns_rebinding_cannot_redirect_the_connection(tmp_path):
    # First answer is public; any later lookup would say 127.0.0.1. The request must go to the vetted IP.
    answers = iter([["93.184.216.34"], ["127.0.0.1"], ["127.0.0.1"]])
    t = Recorder([(200, {"content-type": "video/mp4"}, VIDEO)])
    out = run(ssrf.fetch_to_file("https://rebind.example/v.mp4", str(tmp_path / "v"), max_bytes=10**6,
                                 sniff=ssrf.sniff_video, resolver=resolver({"rebind.example": lambda: next(answers)}), transport=t))
    assert out.bytes == len(VIDEO)
    assert t.seen == [("93.184.216.34", "rebind.example", "rebind.example")]


def test_redirect_to_private_address_is_refused(tmp_path):
    t = Recorder([(302, {"location": "https://evil.example/latest/meta-data"}, b"")])
    r = resolver({"ok.example": ["93.184.216.34"], "evil.example": ["169.254.169.254"]})
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.fetch_to_file("https://ok.example/v.mp4", str(tmp_path / "v"), max_bytes=10**6, sniff=ssrf.sniff_video,
                               resolver=r, transport=t))
    assert e.value.code == "blocked_address"
    assert not os.path.exists(tmp_path / "v")


def test_redirect_cap(tmp_path):
    t = Recorder([(302, {"location": f"https://ok.example/{i}"}, b"") for i in range(10)])
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.fetch_to_file("https://ok.example/v.mp4", str(tmp_path / "v"), max_bytes=10**6, sniff=ssrf.sniff_video,
                               resolver=resolver({"ok.example": ["93.184.216.34"]}), transport=t, max_redirects=3))
    assert e.value.code == "too_many_redirects"
    assert len(t.seen) == 4


def test_size_cap_while_streaming(tmp_path):
    big = VIDEO + b"x" * 5000
    t = Recorder([(200, {}, big)])  # no content-length advertised by the fake
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.fetch_to_file("https://ok.example/v.mp4", str(tmp_path / "v"), max_bytes=1000, sniff=ssrf.sniff_video,
                               resolver=resolver({"ok.example": ["93.184.216.34"]}), transport=t))
    assert e.value.code == "too_large"
    assert not os.path.exists(tmp_path / "v") and not os.path.exists(str(tmp_path / "v") + ".part")


def test_non_video_content_refused(tmp_path):
    t = Recorder([(200, {"content-type": "text/html"}, b"<!doctype html><html>" + b"x" * 100)])
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.fetch_to_file("https://ok.example/page", str(tmp_path / "v"), max_bytes=10**6, sniff=ssrf.sniff_video,
                               resolver=resolver({"ok.example": ["93.184.216.34"]}), transport=t))
    assert e.value.code == "unsupported_format"


def test_upstream_errors_classified(tmp_path):
    r = resolver({"ok.example": ["93.184.216.34"]})
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.fetch_to_file("https://ok.example/v", str(tmp_path / "v"), max_bytes=10**6, sniff=ssrf.sniff_video,
                               resolver=r, transport=Recorder([(503, {}, b"")])))
    assert e.value.retryable
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.fetch_to_file("https://ok.example/v", str(tmp_path / "v"), max_bytes=10**6, sniff=ssrf.sniff_video,
                               resolver=r, transport=Recorder([(404, {}, b"")])))
    assert not e.value.retryable


# ---------------------------------------------------------------- rate limits
def settings(tmp_path, **kw):
    os.environ["V2M_DATA"] = str(tmp_path)
    s = Settings.from_env()
    for k, v in kw.items():
        setattr(s, k, v)
    return s


def test_sliding_window():
    w = SlidingWindow()
    assert all(w.check("a", 3, 60, now=100 + i)[0] for i in range(3))
    ok, retry = w.check("a", 3, 60, now=110)
    assert not ok and 49 <= retry <= 51
    assert w.check("a", 3, 60, now=161)[0]  # first hit aged out


def test_limits_keyed_on_session_not_ip(tmp_path):
    s = settings(tmp_path, free_jobs_per_hour=2, ip_jobs_per_hour=100)
    lim = JobLimiter(s)
    a = identify({"Mcp-Session-Id": "session-aaaaaaaa"}, "203.0.113.9", s)
    b = identify({"Mcp-Session-Id": "session-bbbbbbbb"}, "203.0.113.9", s)  # same shared IP, another agent
    assert lim.allow(a, now=0)[0] and lim.allow(a, now=1)[0]
    ok, retry, scope = lim.allow(a, now=2)
    assert not ok and scope == "session"
    assert lim.allow(b, now=3)[0]  # a different session on the same IP is not punished


def test_ip_backstop_and_api_keys(tmp_path):
    import hashlib
    key = ApiKey("k1", hashlib.sha256(b"secret-key").hexdigest(), jobs_per_hour=5)
    s = settings(tmp_path, free_jobs_per_hour=100, ip_jobs_per_hour=3, api_keys=[key])
    lim = JobLimiter(s)
    for i in range(3):
        assert lim.allow(identify({"Mcp-Session-Id": f"sess-{i:08d}"}, "198.51.100.7", s), now=i)[0]
    ok, _, scope = lim.allow(identify({"Mcp-Session-Id": "sess-99999999"}, "198.51.100.7", s), now=5)
    assert not ok and scope == "ipall"
    keyed = identify({"Authorization": "Bearer secret-key"}, "198.51.100.7", s)
    assert keyed.kind == "key"
    assert lim.allow(keyed, now=6)[0]  # keys are not bound by the free IP backstop
    assert identify({"X-API-Key": "wrong"}, "1.2.3.4", s) is None


def test_signed_urls():
    secret = b"s3cret"
    sig = sign(secret, "/v1/files/job_x/a.glb", 2000)
    assert verify(secret, "/v1/files/job_x/a.glb", "2000", sig, now=1000)
    assert not verify(secret, "/v1/files/job_x/a.glb", "2000", sig, now=3000)  # expired
    assert not verify(secret, "/v1/files/job_y/a.glb", "2000", sig, now=1000)  # other path
    assert not verify(secret, "/v1/files/job_x/a.glb", "2001", sig, now=1000)  # tampered expiry
    assert not verify(b"other", "/v1/files/job_x/a.glb", "2000", sig, now=1000)


# ---------------------------------------------------------------- queue
def test_claim_lease_and_recovery(tmp_path):
    st = Store(str(tmp_path), 3600)
    job, _ = st.create_job("capture", {}, "c1")
    got = st.claim("w1", lease_s=0.01)
    assert got.id == job.id and got.status == "running" and got.attempts == 1
    assert st.claim("w2", 60) is None  # nothing else queued
    time.sleep(0.05)
    assert st.recover_expired_leases() == 1
    j = st.get(job.id)
    assert j.status == "queued" and j.next_attempt_at > time.time() + 5  # backoff
    assert st.claim("w2", 60) is None  # not before the backoff


def test_retries_exhaust_to_failed(tmp_path):
    st = Store(str(tmp_path), 3600)
    job, _ = st.create_job("capture", {}, "c1", max_attempts=2)
    for _ in range(2):
        st.set_status(job.id, "queued", next_attempt_at=0)
        j = st.claim("w", 60)
        st.retry_later(j, "internal", "boom")
    assert st.get(job.id).status == "failed"


def test_priority_and_fifo(tmp_path):
    st = Store(str(tmp_path), 3600)
    a, _ = st.create_job("capture", {}, "c")
    b, _ = st.create_job("capture", {}, "c")
    c, _ = st.create_job("loop", {}, "c", priority=5)
    assert [st.claim("w", 60).id for _ in range(3)] == [c.id, a.id, b.id]


def test_idempotency_per_client(tmp_path):
    st = Store(str(tmp_path), 3600)
    j1, c1 = st.create_job("capture", {"x": 1}, "client-a", idem_key="k")
    j2, c2 = st.create_job("capture", {"x": 2}, "client-a", idem_key="k")
    j3, c3 = st.create_job("capture", {"x": 3}, "client-b", idem_key="k")
    assert c1 and not c2 and c3 and j1.id == j2.id != j3.id


def test_url_forgotten_when_job_ends_without_result(tmp_path):
    st = Store(str(tmp_path), 3600)
    a, _ = st.create_job("capture", {"url": "https://x.example/v.mp4", "fps": 30}, "c", status="fetch_pending")
    st.set_status(a.id, "failed", error_code="upstream_refused", error_message="404")
    assert st.get(a.id).params == {"fps": 30}
    b, _ = st.create_job("capture", {"url": "https://x.example/v.mp4"}, "c", status="fetch_pending")
    st.request_cancel(b.id)
    assert "url" not in st.get(b.id).params


def test_cancel_queued_and_running(tmp_path):
    st = Store(str(tmp_path), 3600)
    q, _ = st.create_job("capture", {}, "c")
    open(st.inbox_path(q.id, "video"), "wb").write(b"x")
    assert st.request_cancel(q.id).status == "cancelled"
    assert not os.path.exists(st.inbox_path(q.id, "video"))  # input deleted at once
    r, _ = st.create_job("capture", {}, "c")
    st.claim("w", 60)
    st.request_cancel(r.id)
    assert st.heartbeat(r.id, "w", 60) is False  # the worker learns about it on its next heartbeat


def test_retention_sweep(tmp_path):
    st = Store(str(tmp_path), 0.05)
    job, _ = st.create_job("capture", {}, "c")
    os.makedirs(st.job_dir(job.id))
    open(os.path.join(st.job_dir(job.id), "character.glb"), "wb").write(b"glTF")
    open(st.inbox_path("job_orphan000000000000000", "video"), "wb").write(b"x")
    time.sleep(0.1)
    removed = st.sweep()
    assert removed["jobs"] == 1 and removed["orphans"] >= 1
    assert st.get(job.id) is None and not os.path.exists(st.job_dir(job.id))
    assert os.listdir(os.path.join(str(tmp_path), "inbox")) == []


def test_ids_are_unguessable_and_paths_safe(tmp_path):
    st = Store(str(tmp_path), 3600)
    ids = {st.create_job("capture", {}, "c")[0].id for _ in range(50)}
    assert len(ids) == 50 and all(len(i) >= 24 for i in ids)
    for bad in ("../etc", "job_..", "job_a/b", "job_a\\b"):
        with pytest.raises(ValueError):
            st.job_dir(bad)
    with pytest.raises(ValueError):
        st.upload_path("upl_../../x")


# ---------------------------------------------------------------- review fixes (see docs/BUILD-NOTES.md "Reviews")
class StallingBody(httpx.AsyncBaseTransport):
    """Answers 200 with a video header, then the connection breaks mid-body."""

    async def handle_async_request(self, request):
        class Body(httpx.AsyncByteStream):
            async def __aiter__(self):
                yield VIDEO
                raise httpx.ReadTimeout("stalled")

        return httpx.Response(200, stream=Body())


def test_body_read_errors_become_fetch_errors(tmp_path):
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.fetch_to_file("https://ok.example/v.mp4", str(tmp_path / "v"), max_bytes=10**6, sniff=ssrf.sniff_video,
                               resolver=resolver({"ok.example": ["93.184.216.34"]}), transport=StallingBody()))
    assert e.value.code == "timeout" and not e.value.retryable  # a stalling server is not given three tries
    assert not os.path.exists(str(tmp_path / "v") + ".part")


def test_overlong_idna_label_is_bad_url():
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.vet("https://" + "a" * 64 + ".com/x.mp4", ssrf.system_resolver))
    assert e.value.code == "bad_url"


def test_cancel_during_download_never_queues(tmp_path):
    st = Store(str(tmp_path), 3600)
    job, _ = st.create_job("capture", {"url": "https://x.example/v.mp4"}, "c", status="fetch_pending")
    st.claim("f", 60, ("fetch_pending",))
    st.request_cancel(job.id)  # arrives while the bytes are still coming in
    assert st.finish_fetch(job.id, {}) is False
    j = st.get(job.id)
    assert j.status == "cancelled" and "url" not in j.params
    assert st.active_count() == 0


def test_queued_with_cancel_flag_is_cleaned_up(tmp_path):
    st = Store(str(tmp_path), 3600)
    job, _ = st.create_job("capture", {}, "c")
    with st._tx() as c:
        c.execute("UPDATE jobs SET cancel_requested=1 WHERE id=?", (job.id,))
    st.recover_expired_leases()
    assert st.get(job.id).status == "cancelled"


def test_lease_recovery_is_taken_once(tmp_path):
    st = Store(str(tmp_path), 3600)
    job, _ = st.create_job("capture", {}, "c")
    st.claim("w", lease_s=0.01)
    time.sleep(0.05)
    assert st.recover_expired_leases() == 1
    assert st.recover_expired_leases() == 0  # a second janitor does not count it again
    assert st.get(job.id).attempts == 1


def test_derived_job_expires_with_its_source(tmp_path):
    st = Store(str(tmp_path), 3600)
    src, _ = st.create_job("capture", {}, "c")
    loop, _ = st.create_job("loop", {}, "c", expires_at=src.expires_at - 1800)
    assert loop.expires_at == pytest.approx(src.expires_at - 1800)
    longer, _ = st.create_job("loop", {}, "c", expires_at=src.expires_at + 10**6)
    assert longer.expires_at <= time.time() + 3600 + 1  # can only shorten retention


def test_upload_one_put_and_partial_files_swept(tmp_path):
    st = Store(str(tmp_path), 3600)
    uid = st.create_upload("c", "video", ttl_s=0.05)
    assert st.begin_upload(uid) is True
    assert st.begin_upload(uid) is False  # a second, interleaved PUT is refused
    open(st.upload_path(uid) + ".part", "wb").write(b"half a video")
    open(os.path.join(str(tmp_path), "uploads", "upl_strayfile0000000000"), "wb").write(b"x")
    time.sleep(0.1)
    st.sweep()
    # a PUT still streaming when the window closes keeps its grace period; the stray file goes
    assert os.listdir(os.path.join(str(tmp_path), "uploads")) == [os.path.basename(st.upload_path(uid)) + ".part"]
    st.mark_upload(uid, "failed")  # the PUT broke off
    st.sweep()
    assert os.listdir(os.path.join(str(tmp_path), "uploads")) == []


def test_finished_upload_gets_a_fresh_window(tmp_path):
    st = Store(str(tmp_path), 3600)
    uid = st.create_upload("c", "video", ttl_s=0.05)
    st.begin_upload(uid)
    time.sleep(0.1)  # the PUT took longer than the upload window
    assert st.mark_upload(uid, "complete", 100, use_within_s=900)
    assert st.consume_upload(uid, "c")


def test_upload_urls_rate_limited(tmp_path):
    s = settings(tmp_path, uploads_per_hour=2)
    lim = JobLimiter(s)
    c = identify({"mcp-session-id": "sess-123456"}, "9.9.9.9", s)
    assert lim.allow_upload(c, now=0)[0] and lim.allow_upload(c, now=1)[0]
    assert not lim.allow_upload(c, now=2)[0]


def test_rate_limit_memory_forgets_after_an_hour():
    w = SlidingWindow()
    w.check("ip:1.2.3.4", 5, 3600, now=0)
    w.check("ip:5.6.7.8", 5, 3600, now=3000)
    w.check("other", 5, 3600, now=3700)  # pruning runs; the first key's last hit is over an hour old
    assert "ip:1.2.3.4" not in w._hits and "ip:5.6.7.8" in w._hits


def test_signing_secret_never_short(tmp_path, monkeypatch):
    from v2m.service.config import _load_secret

    monkeypatch.delenv("V2M_SECRET", raising=False)
    monkeypatch.delenv("V2M_SECRET_FILE", raising=False)
    a = _load_secret(str(tmp_path))
    assert len(a) == 64 and _load_secret(str(tmp_path)) == a
    open(tmp_path / "short.key", "w").write("abc")
    monkeypatch.setenv("V2M_SECRET_FILE", str(tmp_path / "short.key"))
    with pytest.raises(RuntimeError):
        _load_secret(str(tmp_path))


def test_capture_rate_scales_with_clip_length(tmp_path):
    st = Store(str(tmp_path), 3600)
    assert st.capture_rate(5.0) == 5.0
    for dur, took in ((4.0, 20.0), (10.0, 50.0)):
        j, _ = st.create_job("capture", {}, "c")
        st.claim("w", 60)
        st.set_status(j.id, "done", result={"duration_s": dur}, started_at=100.0, finished_at=100.0 + took)
    assert st.capture_rate(1.0) == pytest.approx(5.0)


def test_compressed_bodies_are_refused_not_inflated(tmp_path):
    import gzip

    bomb = gzip.compress(gzip.compress(VIDEO + b"\0" * 10**6))
    t = Recorder([(200, {"content-encoding": "gzip, gzip"}, bomb)])
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.fetch_to_file("https://ok.example/v.mp4", str(tmp_path / "v"), max_bytes=10**7, sniff=ssrf.sniff_video,
                               resolver=resolver({"ok.example": ["93.184.216.34"]}), transport=t))
    assert e.value.code == "unsupported_format"


def test_ipv6_clients_grouped_by_64():
    from v2m.service.app import _ip_bucket

    assert _ip_bucket("2001:db8:1:2:aaaa::1") == _ip_bucket("2001:db8:1:2:bbbb::9") == "2001:db8:1:2::/64"
    assert _ip_bucket("203.0.113.7") == "203.0.113.7"
    assert _ip_bucket("not-an-ip") == "not-an-ip"


def test_delete_cascades_to_derived_jobs(tmp_path):
    st = Store(str(tmp_path), 3600)
    src, _ = st.create_job("capture", {}, "c")
    loop, _ = st.create_job("loop", {"motion_id": src.id}, "someone-else")
    ret, _ = st.create_job("retarget", {"motion_id": loop.id}, "c")
    other, _ = st.create_job("loop", {"motion_id": "sample_igbo_dance"}, "c")
    for j in (src, loop, ret):
        os.makedirs(st.job_dir(j.id))
        open(os.path.join(st.job_dir(j.id), "preview.webm"), "wb").write(b"\x1a\x45\xdf\xa3")
    assert set(st.delete_job(src.id)) == {src.id, loop.id, ret.id}
    assert all(st.get(j.id) is None and not os.path.exists(st.job_dir(j.id)) for j in (src, loop, ret))
    assert st.get(other.id) is not None


def test_new_mcp_sessions_limited_per_ip(tmp_path, monkeypatch):
    from starlette.responses import PlainTextResponse
    from starlette.testclient import TestClient

    from v2m.service.app import App, SessionGate

    monkeypatch.setenv("V2M_DATA", str(tmp_path))
    monkeypatch.setenv("V2M_SESSIONS_PER_IP_PER_MIN", "3")
    app = App()
    client = TestClient(SessionGate(PlainTextResponse("ok"), app))
    init = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}
    codes = [client.post("/mcp", json=init).status_code for _ in range(5)]
    assert codes == [200, 200, 200, 429, 429]
    # requests inside an existing session are not counted
    assert client.post("/mcp", json=init, headers={"Mcp-Session-Id": "abcdef123456"}).status_code == 200


def _echo_app():
    from starlette.requests import Request
    from starlette.responses import Response

    async def app(scope, receive, send):
        body = await Request(scope, receive).body()
        await Response(body, media_type="application/json")(scope, receive, send)

    return app


def test_only_initialize_counts_as_a_new_session(tmp_path, monkeypatch):
    """A session-less request that is not initialize opens no session (the MCP app refuses it for free), so it must
    not use up the budget: 184 refusals were seen live on 2026-12-19 while at most 12 sessions a minute were made."""
    from starlette.testclient import TestClient

    from v2m.service.app import App, SessionGate

    monkeypatch.setenv("V2M_DATA", str(tmp_path))
    monkeypatch.setenv("V2M_SESSIONS_PER_IP_PER_MIN", "2")
    client = TestClient(SessionGate(_echo_app(), App()))
    stray = {"jsonrpc": "2.0", "id": 7, "method": "tools/list"}
    for _ in range(10):
        r = client.post("/mcp", json=stray)
        assert r.status_code == 200 and r.json() == stray  # passed through, body intact
    init = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}
    assert [client.post("/mcp", json=init).status_code for _ in range(3)] == [200, 200, 429]
    # a batch that carries an initialize counts too; garbage is passed through for the app to refuse
    assert client.post("/mcp", json=[init]).status_code == 429
    assert client.post("/mcp", content=b"not json", headers={"content-type": "application/json"}).status_code == 200


def test_new_session_refusal_is_logged_without_the_ip(tmp_path, monkeypatch, caplog):
    import logging

    from starlette.testclient import TestClient

    from v2m.service.app import App, SessionGate

    monkeypatch.setenv("V2M_DATA", str(tmp_path))
    monkeypatch.setenv("V2M_SESSIONS_PER_IP_PER_MIN", "1")
    client = TestClient(SessionGate(_echo_app(), App()))
    init = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"clientInfo": {"name": "probe-client", "version": "9"}}}
    with caplog.at_level(logging.WARNING, logger="v2m.service"):
        client.post("/mcp", json=init, headers={"user-agent": "ExampleBot/1.0"})
        assert client.post("/mcp", json=init, headers={"user-agent": "ExampleBot/1.0"}).status_code == 429
    line = " ".join(r.getMessage() for r in caplog.records)
    assert "new_session_refused" in line and "ExampleBot/1.0" in line and "probe-client" in line
    assert "testclient" not in line  # the client address is never logged


def test_active_jobs_capped_per_client(tmp_path):
    st = Store(str(tmp_path), 3600)
    for _ in range(3):
        st.create_job("capture", {}, "session:aaa")
    st.create_job("capture", {}, "session:bbb", status="done")
    assert st.active_for_client("session:aaa") == 3 and st.active_for_client("session:bbb") == 0
