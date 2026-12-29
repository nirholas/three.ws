"""The shared download code against a real local server, and its address rules."""

import asyncio
import gzip
import ipaddress
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest

import worker_security as ws


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_args):
        pass

    def do_GET(self):
        self.server.seen.append((self.path, self.headers.get("accept-encoding")))
        if self.path == "/ok":
            self._reply(b"picture")
        elif self.path == "/gzip":
            self._reply(gzip.compress(b"0" * 5_000_000), ("Content-Encoding", "gzip"))
        elif self.path == "/big":
            self._reply(b"0" * 200_000)
        elif self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", "/ok")
            self.send_header("Content-Length", "0")
            self.end_headers()
        elif self.path == "/drip":
            self.send_response(200)
            self.send_header("Content-Length", "1000")
            self.end_headers()
            try:
                for _ in range(1000):
                    self.wfile.write(b"x")
                    time.sleep(0.05)
            except OSError:
                pass

    def _reply(self, body, *headers):
        self.send_response(200)
        for name, value in headers:
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except OSError:
            pass


@pytest.fixture
def server(monkeypatch):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    srv.daemon_threads = True
    srv.seen = []
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    monkeypatch.setattr(ws, "_resolve_safe_host", lambda _host: None)
    yield srv
    srv.shutdown()
    srv.server_close()


@pytest.fixture(params=["sync", "async"])
def fetch(request, server):
    def run(path, **options):
        url = f"http://127.0.0.1:{server.server_port}{path}"
        options = {"allow_http": True, **options}
        if request.param == "sync":
            return ws.fetch_remote_bytes(url, **options)

        async def go():
            async with httpx.AsyncClient(follow_redirects=False) as client:
                return await ws.fetch_remote_bytes_async(client, url, **options)

        return asyncio.run(go())

    return run


def test_a_reply_and_a_redirect_are_read(fetch):
    assert fetch("/ok") == b"picture"
    assert fetch("/redirect") == b"picture"


def test_it_asks_for_an_uncompressed_reply(fetch, server):
    fetch("/ok", headers={"accept-encoding": "gzip"})
    assert server.seen == [("/ok", "identity")]


def test_a_compressed_reply_is_refused(fetch):
    with pytest.raises(ValueError, match="compressed"):
        fetch("/gzip")


def test_an_oversize_reply_is_refused(fetch):
    with pytest.raises(ValueError, match="too large"):
        fetch("/big", max_bytes=1000)


def test_a_server_that_sends_a_byte_at_a_time_is_cut_off_and_not_retried(fetch, server):
    start = time.monotonic()
    with pytest.raises(httpx.ReadTimeout):
        fetch("/drip", total_timeout=0.4)
    assert time.monotonic() - start < 3
    assert len(server.seen) == 1


@pytest.mark.parametrize("address", [
    "127.0.0.1", "10.0.0.1", "169.254.169.254", "100.64.0.1", "168.63.129.16", "0.0.0.0",
    "::1", "fc00::1", "fe80::1", "fec0::1", "::ffff:10.0.0.1", "2002:a00:1::", "64:ff9b::a9fe:a9fe",
])
def test_internal_addresses_are_blocked(address):
    assert ws._is_blocked_ip(ipaddress.ip_address(address))


@pytest.mark.parametrize("address", ["1.1.1.1", "2606:4700:4700::1111", "::ffff:1.1.1.1", "64:ff9b::101:101"])
def test_public_addresses_are_allowed(address):
    assert not ws._is_blocked_ip(ipaddress.ip_address(address))


@pytest.mark.parametrize("url", ["https://example.com:99999/a", "https://example.com:x/a", "https://[::1/a"])
def test_a_malformed_url_is_refused_before_a_lookup(monkeypatch, url):
    monkeypatch.setattr(ws, "_resolve_safe_host", lambda _host: pytest.fail("looked up"))
    with pytest.raises(ws.UnsafeUrlError, match="malformed"):
        ws.assert_safe_url(url)


def test_a_long_host_name_is_not_repeated_in_full():
    with pytest.raises(ws.UnsafeUrlError) as error:
        ws.assert_safe_url("https://" + "a" * 5000 + ".example/")
    assert len(str(error.value)) < 200


def test_every_worker_has_the_same_copy():
    here = Path(ws.__file__).resolve()
    for other in here.parent.parent.glob("*/worker_security.py"):
        assert other.read_bytes() == here.read_bytes(), other.parent.name
