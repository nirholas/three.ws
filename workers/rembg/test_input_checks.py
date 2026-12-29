"""Which images the service accepts, and what it says about the rest. No models,
no network: python test_input_checks.py
"""

from __future__ import annotations

import base64
import io
import os
import sys
import tempfile

os.environ.setdefault("API_KEY", "input-checks-test")
os.environ.pop("GCS_BUCKET", None)
os.environ["FILES_DIR"] = tempfile.mkdtemp(prefix="rembg-test-")

import httpx  # noqa: E402
from PIL import Image  # noqa: E402

import main  # noqa: E402
from rembg_policy import SourceImageError  # noqa: E402

PASS = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


def encoded(fmt: str) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 48), (198, 86, 60)).save(buf, format=fmt)
    return buf.getvalue()


def data_uri(raw: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(raw).decode()


def refusal(src: str) -> str:
    """The message the caller gets, or an empty string if the image got in."""
    try:
        main._decode_image(src)
    except SourceImageError as exc:
        return str(exc)
    return ""


for fmt in ("PNG", "JPEG", "WEBP"):
    img = main._decode_image(data_uri(encoded(fmt)))
    check(f"{fmt} decodes to RGBA at its own size", (img.mode, img.size) == ("RGBA", (64, 48)))

# Pillow can read all of these. Its other decoders are never given caller bytes.
for fmt in ("BMP", "GIF", "TIFF", "ICO", "PPM"):
    message = refusal(data_uri(encoded(fmt)))
    check(f"{fmt} is refused, naming the accepted formats", "PNG, JPEG or WEBP" in message, message)

png = encoded("PNG")
check("a truncated file is refused", bool(refusal(data_uri(png[: len(png) // 2]))))
check("bytes that are not an image are refused", bool(refusal(data_uri(b"plain text"))))
check("invalid base64 is refused", "base64" in refusal("data:image/png;base64,not-base64!!"))
check("a plain http URL is refused", "https" in refusal("http://example.com/cat.png"))
check("an internal address is refused", "refused" in refusal("https://127.0.0.1/cat.png"))
check("a malformed URL is the caller's error", "InvalidURL" in refusal("https://1.1.1.1/cat\x01.png"))

limit, main.MAX_SOURCE_BYTES = main.MAX_SOURCE_BYTES, len(png) - 1
check("a data URI over the size limit is refused", "larger than" in refusal(data_uri(png)))
main.MAX_SOURCE_BYTES = len(png)
check("a data URI at the limit gets in", refusal(data_uri(png)) == "")
main.MAX_SOURCE_BYTES = limit


# The URL path, with only the socket replaced.
def served(status: int, body: bytes = b""):
    def fetch(url, **kwargs):
        request = httpx.Request("GET", url)
        response = httpx.Response(status, content=body, request=request)
        response.raise_for_status()
        return response.content

    return fetch


real_fetch = main.fetch_remote_bytes
main.fetch_remote_bytes = served(200, png)
check("an image behind a URL decodes", main._decode_image("https://a.example/cat.png").size == (64, 48))
main.fetch_remote_bytes = served(404)
check("a dead link names the status", "HTTP 404" in refusal("https://a.example/cat.png"))
main.fetch_remote_bytes = real_fetch

print(f"\n{PASS} checks passed")
