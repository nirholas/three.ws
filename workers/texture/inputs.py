"""Reading what callers send: files at an address, images and masks. Everything
here has a limit, and every refusal is an InputError."""

from __future__ import annotations

import asyncio
import base64
import binascii
import io
from typing import Optional

import httpx
import numpy as np
from PIL import Image

from worker_security import CALLER_IMAGE_FORMATS, UnsafeUrlError, fetch_remote_bytes_async

MAX_MODEL_BYTES = 128 * 1024 * 1024
MAX_MASK_BYTES = 8 * 1024 * 1024
MAX_IMAGE_PIXELS = 8192 * 8192
# For the whole download, retries included.
FETCH_TIMEOUT_S = 120.0


class InputError(ValueError):
    """The caller's input cannot be used. The message is safe to return."""


def has_alpha(img: Image.Image) -> bool:
    # A PNG without an alpha channel can name one colour as transparent.
    return img.mode in ("RGBA", "LA", "PA") or "transparency" in img.info


def _grey_16_to_8_bit(img: Image.Image) -> Image.Image:
    """Pillow's own conversion turns every value above 255 white."""
    wide = np.asarray(img)
    grey = Image.fromarray((wide >> 8).astype(np.uint8))
    clear = img.info.get("transparency")
    if isinstance(clear, int):
        grey.putalpha(Image.fromarray((wide != clear).astype(np.uint8) * 255))
    return grey


def open_image(data: bytes, formats: tuple[str, ...] = CALLER_IMAGE_FORMATS) -> Image.Image:
    """Decode an image, after checking its size in the header."""
    try:
        img = Image.open(io.BytesIO(data), formats=list(formats))
        width, height = img.size
        if width * height <= MAX_IMAGE_PIXELS:
            img.load()
            return _grey_16_to_8_bit(img) if img.mode.startswith("I") else img
    except Image.DecompressionBombError as exc:
        raise InputError(f"image is over the limit of {MAX_IMAGE_PIXELS} pixels") from exc
    except Exception as exc:  # noqa: BLE001 - Pillow raises many types for hostile input
        raise InputError(f"image is not a readable {', '.join(formats)} file") from exc
    raise InputError(f"image is {width}x{height}, over the limit of {MAX_IMAGE_PIXELS} pixels")


async def _refuse_compressed(response: httpx.Response) -> None:
    """httpx unpacks a reply before its size can be checked, and a few hundred
    bytes can unpack to gigabytes."""
    encoding = response.headers.get("content-encoding", "").strip().lower()
    if response.is_success and encoding not in ("", "identity"):
        raise ValueError("the reply is compressed (Content-Encoding)")


async def _download(url: str, max_bytes: int, timeout_s: float) -> bytes:
    async with httpx.AsyncClient(
        follow_redirects=False,
        timeout=min(30.0, timeout_s),
        headers={"Accept-Encoding": "identity"},
        event_hooks={"response": [_refuse_compressed]},  # runs before the body is read
    ) as client:
        return await asyncio.wait_for(fetch_remote_bytes_async(client, url, max_bytes=max_bytes), timeout_s)


def fetch(url: str, what: str, max_bytes: int, timeout_s: Optional[float] = None) -> bytes:
    """Download a caller's file. Call it from a worker thread.

    It runs its own event loop because only that can cut off a server that
    sends a byte now and then: httpx limits the wait for each piece, not the
    total.
    """
    timeout_s = FETCH_TIMEOUT_S if timeout_s is None else timeout_s
    try:
        return asyncio.run(_download(url, max_bytes, timeout_s))
    except asyncio.TimeoutError as exc:
        raise InputError(f"the {what} took longer than {timeout_s:g} s to download") from exc
    except UnsafeUrlError as exc:
        raise InputError(f"refused to fetch the {what}: {exc}") from exc
    except httpx.HTTPStatusError as exc:
        raise InputError(f"the {what} address returned HTTP {exc.response.status_code}") from exc
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        # The exception text can hold the address, which may be signed.
        raise InputError(f"could not fetch the {what}: {type(exc).__name__}") from exc
    except ValueError as exc:  # over max_bytes, compressed, or not a URL
        raise InputError(f"could not fetch the {what}: {exc}") from exc


def read_mask(mask_b64: Optional[str], mask_url: Optional[str]) -> bytes:
    if not mask_b64:
        return fetch(mask_url or "", "mask", MAX_MASK_BYTES)
    if mask_b64.startswith("data:"):  # what a browser canvas gives
        mask_b64 = mask_b64.partition(",")[2]
    try:
        data = base64.b64decode("".join(mask_b64.split()), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise InputError("mask_b64 is not valid base64") from exc
    if len(data) > MAX_MASK_BYTES:
        raise InputError(f"the mask is larger than {MAX_MASK_BYTES} bytes")
    return data
