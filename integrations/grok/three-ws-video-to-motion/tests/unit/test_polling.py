"""get_motion_job waits on the server, a finished job reads stage "done", and bad links fail at create time."""

import asyncio
import time

import httpx
import pytest
from mcp import Client

from v2m.service import ssrf
from v2m.service.app import MAX_WAITS_PER_IP, App

VIDEO = b"\x00\x00\x00\x18ftypmp42" + b"\0" * 200


def run(coro):
    return asyncio.run(coro)


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("V2M_DATA", str(tmp_path))
    monkeypatch.setenv("V2M_JOB_WAIT_S", "3")
    return App()


async def call(app, name, args):
    async with Client(app.mcp) as c:
        res = await c.call_tool(name, args)
    return res.structured_content, res


# ---------------------------------------------------------------- 1. one get_motion_job call waits
def test_get_motion_job_waits_and_answers_when_the_job_finishes(app):
    job, _ = app.store.create_job("capture", {}, "c", status="running")

    async def go():
        async def finish():
            await asyncio.sleep(1.2)
            app.store.set_status(job.id, "done", result={"files": [], "report": {}})
        t = asyncio.create_task(finish())
        t0 = time.monotonic()
        body, _ = await call(app, "get_motion_job", {"job_id": job.id})
        await t
        return body, time.monotonic() - t0

    body, took = run(go())
    assert body["status"] == "done"
    assert 1.0 <= took < 2.9  # returned as soon as it finished, not at the end of the 3 s wait


def test_get_motion_job_wait_times_out_with_no_pause_hint(app):
    job, _ = app.store.create_job("capture", {}, "c", status="queued")
    t0 = time.monotonic()
    body, res = run(call(app, "get_motion_job", {"job_id": job.id}))
    assert 2.8 <= time.monotonic() - t0 < 6
    assert body["status"] == "queued" and body["poll_after_s"] == 0
    assert "again now" in res.content[0].text


def test_get_motion_job_returns_early_on_a_status_change(app):
    job, _ = app.store.create_job("capture", {}, "c", status="queued")

    async def go():
        async def start():
            await asyncio.sleep(0.8)
            app.store.set_status(job.id, "running")
        t = asyncio.create_task(start())
        t0 = time.monotonic()
        body, _ = await call(app, "get_motion_job", {"job_id": job.id})
        await t
        return body, time.monotonic() - t0

    body, took = run(go())
    assert body["status"] == "running" and took < 2.5


def test_get_motion_job_wait_false_answers_at_once(app):
    job, _ = app.store.create_job("capture", {}, "c", status="running")
    t0 = time.monotonic()
    body, _ = run(call(app, "get_motion_job", {"job_id": job.id, "wait": False}))
    assert time.monotonic() - t0 < 1.5
    assert body["status"] == "running" and body["poll_after_s"] == 10


def test_held_calls_are_capped_per_network(app):
    job, _ = app.store.create_job("capture", {}, "c", status="running")
    app.waiting["unknown"] = MAX_WAITS_PER_IP  # as if that many calls from this network were already held
    t0 = time.monotonic()
    body, _ = run(call(app, "get_motion_job", {"job_id": job.id}))
    assert time.monotonic() - t0 < 1.5 and body["poll_after_s"] == 10


def test_wait_counter_is_released(app):
    job, _ = app.store.create_job("capture", {}, "c", status="queued")
    run(app.wait_change(job, 0.3, "1.2.3.4"))
    assert app.waiting == {}


def test_tool_text_says_one_call_waits(app):
    async def go():
        async with Client(app.mcp) as c:
            return {t.name: t for t in (await c.list_tools()).tools}
    tools = run(go())
    desc = tools["get_motion_job"].description
    assert "waits" in desc and "25 s" in desc and "again right away" in desc
    assert tools["get_motion_job"].input_schema["properties"]["wait"]["default"] is True
    assert "Poll get_motion_job every" not in app.mcp.instructions


# ---------------------------------------------------------------- 2. a finished job's stage is "done"
def test_done_job_stage_is_done(app):
    job, _ = app.store.create_job("capture", {}, "c", status="running")
    app.store.set_status(job.id, "running", stage="writing files", progress=0.95)  # the worker's last stage
    app.store.set_status(job.id, "done", result={"files": [], "report": {}})
    assert app.store.get(job.id).stage == "writing files"
    body, _ = run(call(app, "get_motion_job", {"job_id": job.id}))
    assert body["stage"] == "done" and body["progress"] == 1.0


# ---------------------------------------------------------------- 5. bad links fail at create time
def resolver(mapping):
    async def r(host, port):
        return mapping[host]
    return r


class Script(httpx.AsyncBaseTransport):
    def __init__(self, script):
        self.script = script
        self.seen = []

    async def handle_async_request(self, request):
        self.seen.append(dict(request.headers))
        status, headers, body = self.script[len(self.seen) - 1]
        return httpx.Response(status, headers=headers, stream=httpx.ByteStream(body))


OK = resolver({"ok.example": ["93.184.216.34"], "cdn.example": ["93.184.216.35"]})


def probe(url, script):
    t = Script(script)
    run(ssrf.probe(url, sniff=ssrf.sniff_video, max_bytes=10**6, resolver=OK, transport=t))
    return t


@pytest.mark.parametrize("url", ["https://www.youtube.com/watch?v=abc", "https://youtu.be/abc",
                                 "https://vimeo.com/12345", "https://m.youtube.com/shorts/x"])
def test_video_site_pages_refused_without_network(url):
    with pytest.raises(ssrf.FetchError) as e:
        run(ssrf.probe(url, sniff=ssrf.sniff_video, max_bytes=10**6, resolver=resolver({})))
    assert e.value.code == "unsupported_format"


def test_html_page_refused():
    with pytest.raises(ssrf.FetchError) as e:
        probe("https://ok.example/article", [(200, {"content-type": "text/html"}, b"<!doctype html><html><head>" + b"x" * 80)])
    assert e.value.code == "unsupported_format"


def test_direct_media_accepted_with_a_range_request():
    t = probe("https://ok.example/clip.mp4", [(206, {"content-type": "video/mp4", "content-range": "bytes 0-1023/5000"},
                                              VIDEO[:1024])])
    assert t.seen[0]["range"] == "bytes=0-1023"


def test_redirect_to_media_accepted():
    t = probe("https://ok.example/download?id=7", [(302, {"location": "https://cdn.example/v.webm"}, b""),
                                                    (200, {"content-type": "application/octet-stream"},
                                                     b"\x1a\x45\xdf\xa3" + b"\0" * 100)])
    assert len(t.seen) == 2


def test_dead_link_and_oversize_refused():
    with pytest.raises(ssrf.FetchError) as e:
        probe("https://ok.example/gone.mp4", [(404, {}, b"")])
    assert e.value.code == "upstream_refused"
    with pytest.raises(ssrf.FetchError) as e:
        probe("https://ok.example/huge.mp4", [(206, {"content-range": "bytes 0-1023/99999999"}, VIDEO)])
    assert e.value.code == "too_large"


@pytest.mark.parametrize("script", [[(503, {}, b"")], [(416, {}, b"")], [(429, {}, b"")]])
def test_uncertain_answers_pass(script):
    probe("https://ok.example/v.mp4", script)  # no error: the real download decides


def test_unreachable_host_passes():
    class Down(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request):
            raise httpx.ConnectError("down")
    run(ssrf.probe("https://ok.example/v.mp4", sniff=ssrf.sniff_video, max_bytes=10**6, resolver=OK, transport=Down()))


def test_create_refuses_a_web_page_and_makes_no_job(app):
    body, res = run(call(app, "create_motion_from_video", {"video_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}))
    assert res.is_error and body["error"] == "unsupported_format"
    assert "not a web page" in body["hint"]
    assert app.store.counts() == {}


def test_create_accepts_a_link_the_probe_lets_through(app, monkeypatch):
    seen = []

    async def fake_probe(url, **kw):
        seen.append(url)
    monkeypatch.setattr(ssrf, "probe", fake_probe)
    body, res = run(call(app, "create_motion_from_video", {"video_url": "https://ok.example/clip.mp4"}))
    assert not res.is_error and body["created"] is True and body["poll_after_s"] == 0
    assert seen == ["https://ok.example/clip.mp4"]
