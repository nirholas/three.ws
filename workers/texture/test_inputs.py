"""Limits on what callers send."""

import asyncio
import base64
import gzip
import io
import time

import httpx
import numpy as np
import pytest
from PIL import Image

import inputs
from inputs import InputError
from worker_security import UnsafeUrlError


def image_file(fmt, size=(8, 8), **save):
    buf = io.BytesIO()
    Image.new("L", size).save(buf, format=fmt, **save)
    return buf.getvalue()


def test_common_formats_open():
    for fmt in ("PNG", "JPEG", "WEBP"):
        assert inputs.open_image(image_file(fmt)).size == (8, 8)


@pytest.mark.parametrize("data", [image_file("GIF"), image_file("TIFF"), b"", b"text", image_file("PNG")[:-30]])
def test_other_and_damaged_files_are_refused(data):
    with pytest.raises(InputError, match="readable"):
        inputs.open_image(data)


@pytest.mark.parametrize("side", [10_000, 20_000])  # Pillow itself objects to the second
def test_a_decompression_bomb_is_refused(side):
    bomb = image_file("PNG", (side, side), compress_level=9)
    assert len(bomb) < 1_000_000
    with pytest.raises(InputError, match="pixels"):
        inputs.open_image(bomb)


def test_an_8k_texture_is_accepted():
    assert inputs.open_image(image_file("PNG", (8192, 8192))).size == (8192, 8192)


def test_importing_leaves_pillows_own_limit_alone():
    assert Image.MAX_IMAGE_PIXELS != inputs.MAX_IMAGE_PIXELS


def test_masks():
    png = image_file("PNG")
    text = base64.b64encode(png).decode()
    assert inputs.read_mask(text, None) == png
    assert inputs.read_mask("data:image/png;base64," + text, None) == png
    assert inputs.read_mask(text[:20] + "\n" + text[20:], None) == png
    with pytest.raises(InputError, match="base64"):
        inputs.read_mask("$$$" + text, None)
    with pytest.raises(InputError, match="larger"):
        inputs.read_mask("A" * (12 * 1024 * 1024), None)


def fails(monkeypatch, exc):
    async def fetch(client, url, max_bytes):
        raise exc

    monkeypatch.setattr(inputs, "fetch_remote_bytes_async", fetch)
    with pytest.raises(InputError) as info:
        inputs.fetch("https://host.example/m.glb?signature=secret", "model", 100)
    assert "secret" not in str(info.value)
    return str(info.value)


def test_failed_downloads_have_a_reason_without_the_address(monkeypatch):
    request = httpx.Request("GET", "https://host.example/m.glb?signature=secret")
    assert "HTTP 404" in fails(monkeypatch, httpx.HTTPStatusError(
        str(request.url), request=request, response=httpx.Response(404, request=request)))
    assert "ConnectError" in fails(monkeypatch, httpx.ConnectError(str(request.url)))
    assert "refused" in fails(monkeypatch, UnsafeUrlError("host resolves to a disallowed address: host.example"))


@pytest.mark.parametrize("url,reason", [
    ("", "refused to fetch"), ("file:///etc/passwd", "refused to fetch"), ("http://example.com/a.glb", "refused to fetch"),
    ("https://127.0.0.1/a.glb", "refused to fetch"), ("https://169.254.169.254/latest", "refused to fetch"),
    ("https://[", "refused to fetch")])
def test_private_and_odd_addresses_are_refused(monkeypatch, url, reason):
    monkeypatch.setattr(httpx.AsyncClient, "send", lambda *a, **k: pytest.fail("a request was sent"))
    with pytest.raises(InputError, match=reason):
        inputs.fetch(url, "model", 100)


def answer(monkeypatch, status, headers, body):
    """Let every download get this answer. Returns the requests."""
    requests = []

    async def reply(transport, request):
        requests.append(request)
        return httpx.Response(status, headers=headers, stream=httpx.ByteStream(body))

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", reply)
    monkeypatch.setattr("worker_security._resolve_safe_host", lambda host: None)
    return requests


def test_a_download_asks_for_plain_bytes(monkeypatch):
    requests = answer(monkeypatch, 200, {}, b"data")
    assert inputs.fetch("https://host.example/m.glb", "model", 100) == b"data"
    assert requests[0].headers["accept-encoding"] == "identity"


def test_a_compressed_reply_is_refused_before_it_is_unpacked(monkeypatch):
    # Damaged after the header, so unpacking it would be another error.
    answer(monkeypatch, 200, {"content-encoding": "gzip"}, gzip.compress(b"data")[:12] + b"broken")
    with pytest.raises(InputError, match="compressed"):
        inputs.fetch("https://host.example/m.png", "mask", 100)
    answer(monkeypatch, 404, {"content-encoding": "gzip"}, gzip.compress(b"not here"))
    with pytest.raises(InputError, match="HTTP 404"):
        inputs.fetch("https://host.example/m.png", "mask", 100)


def test_16_bit_grey_is_scaled_not_clipped():
    buf = io.BytesIO()
    Image.fromarray(np.array([[0, 2000, 32768, 65535]], dtype=np.uint16)).save(buf, "PNG", transparency=2000)
    img = inputs.open_image(buf.getvalue())
    assert np.asarray(img).tolist() == [[[0, 255], [7, 0], [128, 255], [255, 255]]]


def test_a_slow_download_is_cut_off(monkeypatch):
    async def drip(client, url, max_bytes):
        await asyncio.sleep(30)

    monkeypatch.setattr(inputs, "fetch_remote_bytes_async", drip)
    started = time.monotonic()
    with pytest.raises(InputError, match="longer than"):
        inputs.fetch("https://host.example/m.glb", "model", 100, timeout_s=0.1)
    assert time.monotonic() - started < 5
