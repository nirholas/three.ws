"""worker_security's fetch: retries, limits and the User-Agent. No network."""

import asyncio

import httpx
import pytest

import worker_security as ws

URL = "https://img.example/a.png"


def status_error(code: int) -> httpx.HTTPStatusError:
    request = httpx.Request("GET", URL)
    return httpx.HTTPStatusError("x", request=request, response=httpx.Response(code, request=request))


@pytest.fixture
def attempts(monkeypatch):
    """Make the first attempts raise the given errors; returns the call count."""
    state = {"calls": 0, "errors": []}

    def once(_url, **_kwargs):
        state["calls"] += 1
        if state["errors"]:
            raise state["errors"].pop(0)
        return b"png"

    monkeypatch.setattr(ws, "_fetch_once", once)
    monkeypatch.setattr(ws.time, "sleep", lambda _s: None)
    return state


@pytest.mark.parametrize(
    "errors",
    [[httpx.RemoteProtocolError("dropped")] * 2, [status_error(429)], [status_error(503)]],
)
def test_passing_failures_are_retried(attempts, errors):
    attempts["errors"] = list(errors)
    assert ws.fetch_remote_bytes(URL) == b"png"
    assert attempts["calls"] == len(errors) + 1


def test_it_gives_up(attempts):
    attempts["errors"] = [httpx.ReadTimeout("slow")] * ws._FETCH_ATTEMPTS
    with pytest.raises(httpx.ReadTimeout):
        ws.fetch_remote_bytes(URL)
    assert attempts["calls"] == ws._FETCH_ATTEMPTS


@pytest.mark.parametrize("error", [status_error(404), ws.UnsafeUrlError("private"), ValueError("too large")])
def test_final_answers_are_not_retried(attempts, error):
    attempts["errors"] = [error]
    with pytest.raises(type(error)):
        ws.fetch_remote_bytes(URL)
    assert attempts["calls"] == 1


@pytest.mark.parametrize(
    "headers, expected", [(None, ws.DEFAULT_USER_AGENT), ({"user-agent": "custom/2"}, "custom/2")]
)
def test_the_user_agent(monkeypatch, headers, expected):
    seen = []

    def handler(request):
        seen.append(request.headers.get_list("user-agent"))
        return httpx.Response(200, stream=Body())

    client = httpx.Client
    monkeypatch.setattr(ws, "_resolve_safe_host", lambda _host: None)
    monkeypatch.setattr(ws.httpx, "Client", lambda **kw: client(transport=httpx.MockTransport(handler), **kw))
    ws.fetch_remote_bytes(URL, headers=headers)
    assert seen == [[expected]]


# source_image.py uses the async fetch and matte.py the other one.
@pytest.fixture(params=["sync", "async"])
def fetch(request, monkeypatch):
    def run(handler, url, **options):
        transport = httpx.MockTransport(handler)
        if request.param == "sync":
            client = httpx.Client
            with monkeypatch.context() as patch:
                patch.setattr(ws.httpx, "Client", lambda **kw: client(transport=transport, **kw))
                return ws.fetch_remote_bytes(url, **options)

        async def go():
            async with httpx.AsyncClient(transport=transport) as client:
                return await ws.fetch_remote_bytes_async(client, url, **options)

        return asyncio.run(go())

    return run


# Literal addresses, so nothing is looked up.
def test_a_redirect_to_a_private_address_is_refused(fetch):
    seen = []

    def handler(request):
        seen.append(request.url.host)
        return httpx.Response(302, headers={"location": "https://127.0.0.1/secret"})

    with pytest.raises(ws.UnsafeUrlError):
        fetch(handler, "https://1.1.1.1/a.png")
    assert seen == ["1.1.1.1"]


class Body(httpx.SyncByteStream, httpx.AsyncByteStream):
    """10 bytes with no declared length."""

    def __iter__(self):
        yield b"x" * 10

    async def __aiter__(self):
        yield b"x" * 10


def test_a_body_without_a_length_is_limited(fetch):
    def handler(_request):
        return httpx.Response(200, stream=Body())

    assert fetch(handler, "https://1.1.1.1/a.png", max_bytes=10) == b"x" * 10
    with pytest.raises(ValueError, match="exceeded 9 bytes"):
        fetch(handler, "https://1.1.1.1/a.png", max_bytes=9)
