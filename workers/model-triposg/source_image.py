"""Turn what the caller sent (a data URI or an https URL) into a picture."""

from __future__ import annotations

import asyncio
import base64
import binascii

import httpx
import numpy as np
from PIL import Image, ImageOps

from worker_security import (
    UnsafeUrlError,
    UnsupportedImageError,
    fetch_remote_bytes_async,
    open_caller_image,
)

MAX_SOURCE_BYTES = 16 * 1024 * 1024
MAX_PIXELS = 50_000_000
FETCH_TIMEOUT_S = 30.0  # for one connect or read
FETCH_TOTAL_S = 60.0  # for the whole download, with redirects and retries

# TripoSG shrinks larger pictures to this itself. Doing it first keeps the PNG
# sent to the rembg service under that service's size limit.
MAX_SIDE = 2000

# Pillow refuses to decode twice this many pixels.
Image.MAX_IMAGE_PIXELS = MAX_PIXELS // 2


class InputImageError(ValueError):
    """The caller's image cannot be used. The message is returned to the caller,
    so it never contains text from a library or another server."""


async def _fetch(url: str) -> bytes:
    async with httpx.AsyncClient(follow_redirects=False, timeout=FETCH_TIMEOUT_S) as client:
        return await asyncio.wait_for(
            fetch_remote_bytes_async(client, url, max_bytes=MAX_SOURCE_BYTES), FETCH_TOTAL_S
        )


def is_url(src: str) -> bool:
    return src.startswith("https://")


def read_source(src: str) -> bytes:
    """The bytes the caller sent or linked to. Blocks for up to FETCH_TOTAL_S,
    so it must not run while a job holds the GPU."""
    if src.startswith("data:image"):
        try:
            data = base64.b64decode(src.partition(",")[2], validate=True)
        except (binascii.Error, ValueError) as exc:
            raise InputImageError("the data URI is not valid base64") from exc
        if len(data) > MAX_SOURCE_BYTES:
            raise InputImageError(f"the image is larger than {MAX_SOURCE_BYTES} bytes")
        return data
    if is_url(src):
        try:
            # A loop of its own: it can stop a slow download at any point, and
            # the name lookup blocks this thread only.
            return asyncio.run(_fetch(src))
        except TimeoutError as exc:
            raise InputImageError(f"the image URL took longer than {FETCH_TOTAL_S:.0f} s") from exc
        except UnsafeUrlError as exc:
            raise InputImageError(f"refused to fetch the image: {exc}") from exc
        except httpx.HTTPStatusError as exc:
            raise InputImageError(f"the image URL returned HTTP {exc.response.status_code}") from exc
        except (httpx.HTTPError, httpx.InvalidURL) as exc:
            raise InputImageError(f"could not fetch the image URL: {type(exc).__name__}") from exc
        except ValueError as exc:  # over max_bytes, or not a URL
            raise InputImageError("the image URL is malformed or the image is too large") from exc
    raise InputImageError("an image must be an https:// URL or a data:image/... URI")


def decode_image(data: bytes) -> Image.Image:
    """The caller's picture as RGBA, upright, at most MAX_SIDE on a side."""
    try:
        img = open_caller_image(data)
    except UnsupportedImageError as exc:
        raise InputImageError(f"{exc}, or has more than {MAX_PIXELS // 1_000_000} megapixels") from exc
    try:
        img = ImageOps.exif_transpose(img)
        if img.mode.startswith("I;16"):
            # convert() would clip 16-bit gray at 255 and turn it white.
            img = Image.fromarray((np.asarray(img) >> 8).astype(np.uint8))
        img = img.convert("RGBA")
    except Exception as exc:  # noqa: BLE001, damaged EXIF raises many types
        raise InputImageError("the image could not be converted to RGBA") from exc
    if max(img.size) > MAX_SIDE:
        scale = MAX_SIDE / max(img.size)
        img = img.resize([max(1, round(side * scale)) for side in img.size], Image.Resampling.LANCZOS)
    return img


def flatten_on_white(img: Image.Image) -> Image.Image:
    """Scribble mode expects dark strokes on white."""
    white = Image.new("RGBA", img.size, (255, 255, 255, 255))
    white.alpha_composite(img)
    return white.convert("RGB")
