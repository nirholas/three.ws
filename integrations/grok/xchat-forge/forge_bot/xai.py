"""xAI client: Grok vision (safety triage), Grok Imagine images and video.

Shapes from docs.grok.com (fetched 2026-12-18, see docs/RESEARCH.md section 3):
* POST /v1/chat/completions                  (vision; structured JSON output)
* POST /v1/images/generations | /v1/images/edits  (JSON only; response_format b64_json)
* POST /v1/videos/generations -> request_id; GET /v1/videos/{id} -> status pending|done|failed|expired
* Every response may carry usage.cost_in_usd_ticks (1 USD = 10,000,000,000 ticks). When present it
  is recorded as the actual cost; otherwise the configured estimate is recorded.

Imagine output bytes are kept exactly as returned (no re-encode), so any provenance metadata
Imagine embeds survives (xAI AUP: no stripping of provenance metadata or watermarks).
"""

from __future__ import annotations

import base64
import json
import logging
import time
from dataclasses import dataclass
from typing import Any, Callable

from forge_bot.http import HttpError, request

logger = logging.getLogger("forge.xai")

TICKS_PER_USD = 10_000_000_000


class Blocked(Exception):
    """Imagine or Grok refused the content (moderation)."""


class XaiError(Exception):
    def __init__(self, message: str, retryable: bool) -> None:
        self.retryable = retryable
        super().__init__(message)


@dataclass
class Cost:
    usd: float
    actual: bool


def data_uri(image: bytes) -> str:
    kind = "png" if image[:8] == b"\x89PNG\r\n\x1a\n" else ("webp" if image[8:12] == b"WEBP" else "jpeg")
    return f"data:image/{kind};base64,{base64.b64encode(image).decode('ascii')}"


def _cost(doc: dict[str, Any], estimate: float) -> Cost:
    ticks = (doc.get("usage") or {}).get("cost_in_usd_ticks")
    if isinstance(ticks, (int, float)) and ticks >= 0:
        return Cost(float(ticks) / TICKS_PER_USD, True)
    return Cost(estimate, False)


class Xai:
    def __init__(
        self,
        api_key: str,
        base_url: str,
        *,
        vision_model: str,
        image_model: str,
        video_model: str,
        price_vision: float,
        price_image: float,
        price_video_second: float,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._key = api_key
        self.base = base_url.rstrip("/")
        self.vision_model = vision_model
        self.image_model = image_model
        self.video_model = video_model
        self.price_vision = price_vision
        self.price_image = price_image
        self.price_video_second = price_video_second
        self.sleep = sleep

    def _post(self, path: str, body: dict[str, Any], timeout: float) -> dict[str, Any]:
        return self._call("POST", path, body, timeout)

    def _call(self, method: str, path: str, body: dict[str, Any] | None, timeout: float) -> dict[str, Any]:
        try:
            resp = request(
                method,
                f"{self.base}{path}",
                headers={"Authorization": f"Bearer {self._key}"},
                json_body=body,
                timeout=timeout,
                where=f"xai {method} {path.split('?')[0]}",
            )
        except HttpError as err:
            doc = err.json() or {}
            text = json.dumps(doc).lower()
            if err.status in (400, 422) and any(
                k in text for k in ("moderation", "content policy", "safety", "violat", "not allowed", "blocked")
            ):
                raise Blocked("moderation") from None
            retryable = err.status in (408, 409, 425, 429) or err.status >= 500
            raise XaiError(f"xai {path} -> {err.status}", retryable) from None
        except Exception as err:  # noqa: BLE001 - network
            raise XaiError(f"xai {path} network {type(err).__name__}", True) from None
        try:
            return resp.json()
        except ValueError:
            raise XaiError(f"xai {path} returned non-JSON", True) from None

    # -- vision --------------------------------------------------------------------------

    def classify(self, system: str, user_text: str, images: list[bytes], schema: dict[str, Any]) -> tuple[dict[str, Any], Cost]:
        """Structured classification. The answer must parse against `schema` or we fail closed."""
        content: list[dict[str, Any]] = [
            {"type": "image_url", "image_url": {"url": data_uri(img), "detail": "high"}} for img in images
        ]
        content.append({"type": "text", "text": user_text})
        doc = self._post(
            "/v1/chat/completions",
            {
                "model": self.vision_model,
                "temperature": 0,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": content}],
                "response_format": {
                    "type": "json_schema",
                    "json_schema": {"name": "triage", "schema": schema, "strict": True},
                },
            },
            timeout=60,
        )
        raw = ((doc.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        try:
            parsed = json.loads(raw)
        except (TypeError, ValueError):
            raise XaiError("classifier returned non-JSON", True) from None
        if not isinstance(parsed, dict):
            raise XaiError("classifier returned a non-object", True)
        return parsed, _cost(doc, self.price_vision)

    # -- images --------------------------------------------------------------------------

    def image(self, prompt: str, reference: bytes | None = None) -> tuple[bytes, Cost]:
        if reference is not None:
            body = {
                "model": self.image_model,
                "prompt": prompt,
                "image": {"url": data_uri(reference), "type": "image_url"},
                "n": 1,
                "response_format": "b64_json",
            }
            doc = self._post("/v1/images/edits", body, timeout=180)
        else:
            body = {
                "model": self.image_model,
                "prompt": prompt,
                "n": 1,
                "response_format": "b64_json",
                "aspect_ratio": "1:1",
                "resolution": "1k",
            }
            doc = self._post("/v1/images/generations", body, timeout=180)
        rows = doc.get("data") or []
        row = rows[0] if rows and isinstance(rows[0], dict) else {}
        if row.get("respect_moderation") is False or doc.get("respect_moderation") is False:
            raise Blocked("moderation")
        if row.get("b64_json"):
            return base64.b64decode(row["b64_json"]), _cost(doc, self.price_image)
        if row.get("url"):
            resp = request("GET", row["url"], timeout=60, max_bytes=20 * 1024 * 1024, where="xai image download")
            return resp.body, _cost(doc, self.price_image)
        # No image and no explicit flag: the documented sign of a filtered result.
        raise Blocked("no image returned")

    # -- video ---------------------------------------------------------------------------

    def video(self, prompt: str, image: bytes, seconds: int, *, timeout_s: float = 600,
              on_progress: Callable[[int], None] | None = None, resume_request_id: str = "",
              on_submit: Callable[[str], None] | None = None) -> tuple[bytes, Cost]:
        """Image-to-video. `on_submit(request_id)` fires right after the paid start; passing the id
        back as `resume_request_id` polls that request instead of paying for a new one."""
        request_id = resume_request_id
        if not request_id:
            start = self._post(
                "/v1/videos/generations",
                {
                    "model": self.video_model,
                    "prompt": prompt,
                    "image": {"url": data_uri(image)},
                    "duration": int(seconds),
                    "resolution": "720p",
                },
                timeout=60,
            )
            request_id = str(start.get("request_id") or "")
            if not request_id:
                raise XaiError("video start returned no request_id", True)
            if on_submit:
                on_submit(request_id)
        deadline = time.monotonic() + timeout_s
        delay = 3.0
        while time.monotonic() < deadline:
            self.sleep(delay)
            delay = min(delay * 1.4, 10.0)
            doc = self._call("GET", f"/v1/videos/{request_id}", None, timeout=30)
            status = str(doc.get("status") or "")
            if on_progress and isinstance(doc.get("progress"), (int, float)):
                on_progress(int(doc["progress"]))
            if status == "pending":
                continue
            if status == "done":
                video = doc.get("video") or {}
                if video.get("respect_moderation") is False or not video.get("url"):
                    raise Blocked("video moderated")
                resp = request("GET", video["url"], timeout=120, max_bytes=60 * 1024 * 1024, where="xai video download")
                return resp.body, _cost(doc, self.price_video_second * seconds)
            if status == "failed":
                code = str((doc.get("error") or {}).get("code") or "")
                if code == "invalid_argument":
                    raise Blocked("video moderated")
                raise XaiError(f"video failed: {code or 'unknown'}", code in ("service_unavailable", "internal_error"))
            raise XaiError(f"video {status or 'unknown status'}", False)
        raise XaiError("video timed out", True)
