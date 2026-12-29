"""Cut the subject out of a photo with the rembg worker (workers/rembg).

TripoSG's own scripts do this with briaai/RMBG-1.4, whose weights need a paid
licence for commercial use. Upstream's prepare_image skips that model when the
picture already has a usable alpha channel, so this module supplies one.
"""

from __future__ import annotations

import base64
import io
import time
from typing import Callable, Optional

import httpx
from PIL import Image

from worker_security import fetch_remote_bytes, open_caller_image

DEFAULT_MATTE_MODEL = "birefnet-general-lite"
DEFAULT_MATTE_TIMEOUT_S = 120.0
POLL_INTERVAL_S = 1.5
REQUEST_TIMEOUT_S = 30.0
MAX_RESULT_BYTES = 32 * 1024 * 1024

# Upstream's is_valid_alpha: of 20 histogram bins over 0..255, the lowest and
# the highest must each hold at least 1% of the pixels.
_ALPHA_BINS = 20
_ALPHA_MIN_RATIO = 0.01


class MatteUnavailable(RuntimeError):
    """The rembg service is not set, not reachable, too slow or failed."""


class NoSubjectFound(ValueError):
    """The photo has no subject that can be separated from the background."""


def alpha_is_usable(img: Image.Image) -> bool:
    """True when upstream's prepare_image will use the alpha channel as it is."""
    if img.mode != "RGBA":
        return False
    hist = img.getchannel("A").histogram()
    bin_width = 256 / _ALPHA_BINS
    low = sum(hist[v] for v in range(256) if v < bin_width)
    high = sum(hist[v] for v in range(256) if v >= 256 - bin_width)
    floor = img.width * img.height * _ALPHA_MIN_RATIO
    return low >= floor and high >= floor


def _png_data_uri(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def _download(http: httpx.Client, base: str, url: str) -> bytes:
    """Fetch the cutout. A file served by the rembg service itself may be on
    plain http and a private address, because the operator chose that address.
    Any other URL goes through the guarded fetch."""
    if not url.startswith(base + "/"):
        return fetch_remote_bytes(url, timeout=REQUEST_TIMEOUT_S, max_bytes=MAX_RESULT_BYTES)
    data = bytearray()
    with http.stream("GET", url) as resp:
        resp.raise_for_status()
        for chunk in resp.iter_bytes(65536):
            data += chunk
            if len(data) > MAX_RESULT_BYTES:
                raise ValueError("cutout too large")
    return bytes(data)


def matte_photo(
    img: Image.Image,
    *,
    service_url: str,
    api_key: str,
    model: str = DEFAULT_MATTE_MODEL,
    timeout_s: float = DEFAULT_MATTE_TIMEOUT_S,
    client: Optional[httpx.Client] = None,
    sleep: Callable[[float], None] = time.sleep,
) -> Image.Image:
    """Return `img` as RGBA with a usable alpha channel.

    A cutout the caller made is returned unchanged, without a network call.
    """
    rgba = img.convert("RGBA")
    if alpha_is_usable(rgba):
        return rgba
    base = service_url.rstrip("/")
    if not base:
        raise MatteUnavailable("REMBG_SERVICE_URL is not set")

    if client is not None:
        cutout = _request_cutout(client, base, rgba, api_key, model, timeout_s, sleep)
    else:
        with httpx.Client(timeout=REQUEST_TIMEOUT_S) as http:
            cutout = _request_cutout(http, base, rgba, api_key, model, timeout_s, sleep)

    if cutout.size != rgba.size:
        cutout = cutout.resize(rgba.size, Image.Resampling.LANCZOS)
    # Only the alpha comes from the service; the colours stay the photo's own.
    rgba.putalpha(cutout.getchannel("A"))
    if not alpha_is_usable(rgba):
        raise NoSubjectFound("no usable subject in the cutout")
    return rgba


def _request_cutout(http, base, img, api_key, model, timeout_s, sleep) -> Image.Image:
    headers = {"Authorization": f"Bearer {api_key}"}
    deadline = time.monotonic() + timeout_s
    try:
        resp = http.post(
            f"{base}/remove", headers=headers, json={"image": _png_data_uri(img), "model": model}
        )
        resp.raise_for_status()
        task_id = resp.json()["task_id"]
        while True:
            if time.monotonic() >= deadline:
                raise MatteUnavailable(f"no cutout within {timeout_s:.0f} s")
            sleep(POLL_INTERVAL_S)
            poll = http.get(f"{base}/tasks/{task_id}", headers=headers)
            poll.raise_for_status()
            state = poll.json()
            if state["status"] == "failed":
                # The service sets a reason only when the picture is at fault.
                if state.get("reason") in ("empty", "whole_frame"):
                    raise NoSubjectFound(state["reason"])
                raise MatteUnavailable(f"the rembg service failed: {str(state.get('error'))[:200]}")
            if state["status"] == "done":
                return open_caller_image(_download(http, base, state["result_url"]), "RGBA")
    except (MatteUnavailable, NoSubjectFound):
        raise
    except (httpx.HTTPError, httpx.InvalidURL, KeyError, TypeError, ValueError) as exc:
        raise MatteUnavailable(f"bad answer from the rembg service ({type(exc).__name__})") from exc
