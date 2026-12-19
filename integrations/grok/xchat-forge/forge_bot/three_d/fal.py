"""Backend: TRELLIS hosted on fal.ai (fal-ai/trellis, $0.02 per model as listed on 2026-12-18).

Queue API: POST https://queue.fal.run/{model} -> {request_id, status_url, response_url};
poll status_url until COMPLETED; GET response_url -> {"model_mesh": {"url": ...}}.
Input schema (fal model page): image_url (a data URI works), enable_safety_checker, texture_size, ...

Built against the documented schema; not yet run live (needs the owner's FAL_KEY).
"""

from __future__ import annotations

import time
from typing import Any, Callable

from forge_bot.http import HttpError, NetworkError, request
from forge_bot.three_d.base import BackendError, MeshResult, check_glb
from forge_bot.xai import data_uri

QUEUE = "https://queue.fal.run"


class Fal:
    name = "fal"

    def __init__(self, key: str, model: str = "fal-ai/trellis", *, price: float = 0.02, timeout: float = 600,
                 base: str = QUEUE, sleep: Callable[[float], None] = time.sleep) -> None:
        self._key = key
        self.model = model
        self.price = price
        self.timeout = timeout
        self.base = base.rstrip("/")
        self.sleep = sleep

    def _call(self, method: str, url: str, body: Any = None) -> dict[str, Any]:
        try:
            return request(method, url, headers={"Authorization": f"Key {self._key}"}, json_body=body,
                           timeout=60, where=f"fal {method}").json()
        except HttpError as err:
            raise BackendError(f"fal answered {err.status}", retryable=err.status in (408, 429) or err.status >= 500) from None
        except NetworkError:
            raise BackendError("fal unreachable", retryable=True) from None

    def generate(self, image: bytes, *, resume=None, on_submit=None, subject=None) -> MeshResult:
        if resume and resume.get("status_url") and resume.get("response_url"):
            status_url, response_url = resume["status_url"], resume["response_url"]
        else:
            start = self._call("POST", f"{self.base}/{self.model}", {
                "image_url": data_uri(image),
                "enable_safety_checker": True,
                "texture_size": 1024,
                "mesh_simplify": 0.95,
            })
            status_url, response_url = start.get("status_url"), start.get("response_url")
            if not status_url or not response_url:
                raise BackendError("fal returned no queue urls")
            if on_submit:
                on_submit({"status_url": status_url, "response_url": response_url})
        deadline = time.monotonic() + self.timeout
        delay = 2.0
        while time.monotonic() < deadline:
            status = str(self._call("GET", status_url).get("status") or "")
            if status == "COMPLETED":
                break
            if status not in ("IN_QUEUE", "IN_PROGRESS"):
                raise BackendError(f"fal status {status or 'unknown'}", retryable=False)
            self.sleep(delay)
            delay = min(delay * 1.5, 8.0)
        else:
            raise BackendError("fal timed out", retryable=True)
        result = self._call("GET", response_url)
        mesh = result.get("model_mesh") or {}
        url = mesh.get("url")
        if not url:
            raise BackendError("fal result has no model_mesh", retryable=False)
        try:
            glb = request("GET", url, timeout=120, max_bytes=80 * 1024 * 1024, where="fal download").body
        except (HttpError, NetworkError):
            raise BackendError("fal model download failed", retryable=True) from None
        return MeshResult(check_glb(glb), self.price, False, self.name, {"timings": result.get("timings")})

    def healthy(self) -> bool:
        return bool(self._key)
