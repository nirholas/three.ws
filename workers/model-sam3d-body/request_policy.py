"""Request validation for the SAM 3D Body worker.

Pure Python (stdlib only) so it unit-tests without a GPU, torch or FastAPI.
Everything a caller can send is bounded here, before any URL is fetched or any
GPU time is spent, and every rejection is a caller-facing sentence.

A request names ONE photo, as either a public https ``image_url`` or an inline
``image_base64`` upload (exactly one), and optionally which person to lift:

  * ``box``: one normalized ``[x0, y0, x1, y1]`` person box (fractions of the
    frame, origin top-left). The detector is skipped and exactly that person is
    reconstructed.
  * ``person_index``: the 0-based position of the person among the detections,
    ordered left to right. The detector runs and only that person is returned.
  * neither: every detected person is returned, up to ``max_people``.

``box`` and ``person_index`` are mutually exclusive.
"""

from __future__ import annotations

import base64
import binascii
import math
from typing import Any

MAX_URL_CHARS = 4096
# 32 MiB of image bytes, base64 inflates by 4/3 and a little padding.
MAX_IMAGE_BYTES = 32 * 1024 * 1024
MAX_BASE64_CHARS = (MAX_IMAGE_BYTES * 4) // 3 + 8
DEFAULT_MAX_PEOPLE = 4
MAX_PEOPLE = 8
MAX_PERSON_INDEX = MAX_PEOPLE * 8
# A box narrower than this fraction of the frame is a speck, not a person.
MIN_BOX_SIDE = 0.04
MIN_BOX_AREA = 0.002


class RequestRejected(ValueError):
    """The request is malformed; the message is safe to show the caller."""


def _url(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise RequestRejected(f"{field} must be a non-empty https URL")
    value = value.strip()
    if len(value) > MAX_URL_CHARS:
        raise RequestRejected(f"{field} is longer than {MAX_URL_CHARS} characters")
    return value


def _upload(value: Any) -> bytes:
    if not isinstance(value, str) or not value.strip():
        raise RequestRejected("image_base64 must be a non-empty base64 string")
    if len(value) > MAX_BASE64_CHARS:
        raise RequestRejected(f"image_base64 is larger than the {MAX_IMAGE_BYTES // (1024 * 1024)} MiB image limit")
    text = value.strip()
    if text.startswith("data:"):
        _, _, text = text.partition(",")
    try:
        data = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise RequestRejected("image_base64 is not valid base64") from exc
    if not data:
        raise RequestRejected("image_base64 decodes to an empty file")
    if len(data) > MAX_IMAGE_BYTES:
        raise RequestRejected(f"image_base64 is larger than the {MAX_IMAGE_BYTES // (1024 * 1024)} MiB image limit")
    return data


def _box(raw: Any) -> tuple[float, float, float, float]:
    if not isinstance(raw, (list, tuple)) or len(raw) != 4:
        raise RequestRejected("box must be [x0, y0, x1, y1]")
    try:
        x0, y0, x1, y1 = (float(v) for v in raw)
    except (TypeError, ValueError) as exc:
        raise RequestRejected("box must contain numbers") from exc
    if not all(math.isfinite(v) for v in (x0, y0, x1, y1)):
        raise RequestRejected("box must contain finite numbers")
    if not (0.0 <= x0 < x1 <= 1.0 and 0.0 <= y0 < y1 <= 1.0):
        raise RequestRejected("box must satisfy 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1 (fractions of the frame)")
    if (x1 - x0) < MIN_BOX_SIDE or (y1 - y0) < MIN_BOX_SIDE or (x1 - x0) * (y1 - y0) < MIN_BOX_AREA:
        raise RequestRejected("box is too small to reconstruct; choose a person that fills at least 4% of the frame width and height")
    return (x0, y0, x1, y1)


def _flag(payload: dict, key: str, default: bool) -> bool:
    value = payload.get(key, default)
    if not isinstance(value, bool):
        raise RequestRejected(f"{key} must be true or false")
    return value


def validate_request(payload: dict) -> dict:
    """Return a normalized request or raise RequestRejected.

    The result carries either ``image_url`` or ``image_bytes`` (never both),
    ``box`` (or None), ``person_index`` (or None), ``max_people``,
    ``include_mesh`` and ``include_keypoints_3d``.
    """
    if not isinstance(payload, dict):
        raise RequestRejected("request body must be a JSON object")

    has_url = payload.get("image_url") is not None
    has_upload = payload.get("image_base64") is not None
    if has_url == has_upload:
        raise RequestRejected("send exactly one of image_url (a public https URL) or image_base64 (an inline upload)")
    image_url = _url(payload["image_url"], "image_url") if has_url else None
    image_bytes = _upload(payload["image_base64"]) if has_upload else None

    raw_box = payload.get("box")
    raw_index = payload.get("person_index")
    if raw_box is not None and raw_index is not None:
        raise RequestRejected("send box or person_index, not both")
    box = _box(raw_box) if raw_box is not None else None
    person_index = None
    if raw_index is not None:
        if isinstance(raw_index, bool) or not isinstance(raw_index, int) or not 0 <= raw_index <= MAX_PERSON_INDEX:
            raise RequestRejected(f"person_index must be an integer from 0 to {MAX_PERSON_INDEX}")
        person_index = raw_index

    max_people = payload.get("max_people", DEFAULT_MAX_PEOPLE)
    if isinstance(max_people, bool) or not isinstance(max_people, int) or not 1 <= max_people <= MAX_PEOPLE:
        raise RequestRejected(f"max_people must be an integer from 1 to {MAX_PEOPLE}")

    return {
        "image_url": image_url,
        "image_bytes": image_bytes,
        "box": box,
        "person_index": person_index,
        "max_people": max_people,
        "include_mesh": _flag(payload, "include_mesh", True),
        "include_keypoints_3d": _flag(payload, "include_keypoints_3d", False),
    }
