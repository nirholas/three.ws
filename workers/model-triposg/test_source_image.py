import base64
import io
import time

import httpx
import numpy as np
import pytest
from PIL import Image

import source_image
import worker_security
from source_image import InputImageError, decode_image, flatten_on_white, read_source


def read_image(src: str) -> Image.Image:
    return decode_image(read_source(src))


def encoded(img: Image.Image, fmt="PNG", **options) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format=fmt, **options)
    return buf.getvalue()


def data_uri(raw: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(raw).decode()


RED = Image.new("RGB", (64, 48), (200, 30, 30))


@pytest.mark.parametrize("fmt", ["PNG", "JPEG", "WEBP"])
def test_accepted_formats(fmt):
    img = read_image(data_uri(encoded(RED, fmt)))
    assert (img.mode, img.size) == ("RGBA", (64, 48))


@pytest.mark.parametrize("fmt", ["BMP", "GIF", "TIFF", "PPM"])
def test_other_formats_are_refused(fmt):
    with pytest.raises(InputImageError, match="PNG, JPEG or WEBP"):
        read_image(data_uri(encoded(RED, fmt)))


@pytest.mark.parametrize(
    "src",
    [
        "data:image/png;base64",
        "data:image/png;base64,not-base64!!",
        "data:image/png;base64,QUJ",
        data_uri(b"plain text"),
        data_uri(encoded(RED)[:60]),
        "http://example.com/a.png",
        "https://127.0.0.1/a.png",
        "https://169.254.169.254/latest",
        "https://1.1.1.1/a\x01.png",
        "https://[bad/a.png",
        "file:///etc/passwd",
    ],
)
def test_bad_sources_are_the_callers_error(src):
    with pytest.raises(InputImageError):
        read_image(src)


def test_a_large_data_uri_is_refused(monkeypatch):
    raw = encoded(RED)
    monkeypatch.setattr(source_image, "MAX_SOURCE_BYTES", len(raw))
    read_image(data_uri(raw))
    monkeypatch.setattr(source_image, "MAX_SOURCE_BYTES", len(raw) - 1)
    with pytest.raises(InputImageError, match="larger than"):
        read_image(data_uri(raw))


def test_a_small_file_with_huge_dimensions_is_refused():
    # Complete files, so only the size can be the reason.
    with pytest.raises(InputImageError, match="50 megapixels"):
        read_image(data_uri(encoded(Image.new("1", (10_000, 6_000)))))
    read_image(data_uri(encoded(Image.new("1", (8_000, 6_000)))))


def test_16_bit_gray_is_scaled_not_clipped():
    ramp = Image.fromarray((np.arange(256, dtype=np.uint16) * 257).reshape(1, 256))
    raw = encoded(ramp)
    assert Image.open(io.BytesIO(raw)).mode == "I;16"
    out = read_image(data_uri(raw))
    assert [out.getpixel((x, 0)) for x in range(256)] == [(x, x, x, 255) for x in range(256)]


def test_phone_photos_are_turned_upright():
    exif = Image.Exif()
    exif[0x0112] = 6  # stored sideways: turn 90 degrees clockwise to view
    img = read_image(data_uri(encoded(RED, "JPEG", exif=exif)))
    assert img.size == (48, 64)


def test_large_pictures_shrink_to_the_size_upstream_uses():
    img = read_image(data_uri(encoded(Image.new("RGB", (3000, 1000)))))
    assert img.size == (2000, 667)


@pytest.mark.parametrize(
    "error, message",
    [
        (httpx.HTTPStatusError("x", request=None, response=httpx.Response(404)), "HTTP 404"),
        (httpx.ConnectTimeout("secret detail"), "ConnectTimeout$"),
        (ValueError("response exceeded 5 bytes"), "too large"),
    ],
)
def test_fetch_failures_are_reported_without_detail(monkeypatch, error, message):
    async def fail(*_args, **_kwargs):
        raise error

    monkeypatch.setattr(source_image, "fetch_remote_bytes_async", fail)
    with pytest.raises(InputImageError, match=message):
        read_image("https://a.example/cat.png")


class Drip(httpx.AsyncByteStream):
    """A body that never ends but always arrives before the read timeout."""

    async def __aiter__(self):
        while True:
            await source_image.asyncio.sleep(0.02)
            yield b"x"


@pytest.fixture
def host(monkeypatch):
    """Answer every fetch with the given response instead of the network."""

    def install(respond):
        client = httpx.AsyncClient
        monkeypatch.setattr(worker_security, "_resolve_safe_host", lambda _host: None)
        monkeypatch.setattr(
            source_image.httpx,
            "AsyncClient",
            lambda **options: client(transport=httpx.MockTransport(respond), **options),
        )

    return install


def test_a_download_that_never_ends_is_stopped(host, monkeypatch):
    host(lambda _request: httpx.Response(200, stream=Drip()))
    monkeypatch.setattr(source_image, "FETCH_TOTAL_S", 0.3)
    started = time.monotonic()
    with pytest.raises(InputImageError, match="took longer than"):
        read_source("https://a.example/cat.png")
    assert time.monotonic() - started < 3


def test_downloads_have_a_size_limit_and_a_read_timeout(host, monkeypatch):
    seen = []

    def respond(request):
        seen.append(request.extensions["timeout"]["read"])
        return httpx.Response(200, content=b"x" * 6)

    host(respond)
    monkeypatch.setattr(source_image, "MAX_SOURCE_BYTES", 5)
    with pytest.raises(InputImageError, match="too large"):
        read_source("https://a.example/cat.png")
    assert seen == [source_image.FETCH_TIMEOUT_S]


def test_sketches_are_flattened_onto_white():
    flat = flatten_on_white(Image.new("RGBA", (4, 4), (0, 0, 0, 0)))
    assert flat.mode == "RGB" and flat.getpixel((0, 0)) == (255, 255, 255)
