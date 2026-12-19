"""Backend: Meshy image-to-3D (ai_model "latest"; meshy-6 retires 2027-01-28 per Meshy's docs).

POST https://api.meshy.ai/openapi/v1/image-to-3d  {image_url (data URI ok), ai_model, should_texture}
  -> {"result": task_id}
GET  https://api.meshy.ai/openapi/v1/image-to-3d/{id}
  -> {status: PENDING|IN_PROGRESS|SUCCEEDED|FAILED|CANCELED, model_urls: {glb}, progress}

Paid-plan outputs are customer-owned (docs/RESEARCH.md section 4). Built against the documented
API; not yet run live (needs the owner's MESHY_API_KEY).
"""

from __future__ import annotations

import time
from typing import Any, Callable

from forge_bot.http import HttpError, NetworkError, request
from forge_bot.three_d.base import BackendError, MeshResult, check_glb
from forge_bot.xai import data_uri

API = "https://api.meshy.ai/openapi/v1"


class Meshy:
    name = "meshy"

    def __init__(self, key: str, *, price: float = 0.6, timeout: float = 600, base: str = API,
                 sleep: Callable[[float], None] = time.sleep) -> None:
        self._key = key
        self.price = price
        self.timeout = timeout
        self.base = base.rstrip("/")
        self.sleep = sleep

    def _call(self, method: str, path: str, body: Any = None) -> dict[str, Any]:
        try:
            return request(method, f"{self.base}{path}", headers={"Authorization": f"Bearer {self._key}"},
                           json_body=body, timeout=60, where=f"meshy {method}").json()
        except HttpError as err:
            raise BackendError(f"meshy answered {err.status}", retryable=err.status in (408, 429) or err.status >= 500) from None
        except NetworkError:
            raise BackendError("meshy unreachable", retryable=True) from None

    def generate(self, image: bytes, *, resume=None, on_submit=None, subject=None) -> MeshResult:
        task = str((resume or {}).get("task") or "")
        if not task:
            start = self._call("POST", "/image-to-3d", {
                "image_url": data_uri(image),
                "ai_model": "latest",
                "should_texture": True,
                "should_remesh": True,
                "target_polycount": 60000,
            })
            task = str(start.get("result") or "")
            if not task:
                raise BackendError("meshy returned no task id")
            if on_submit:
                on_submit({"task": task})
        deadline = time.monotonic() + self.timeout
        delay = 3.0
        while time.monotonic() < deadline:
            doc = self._call("GET", f"/image-to-3d/{task}")
            status = str(doc.get("status") or "")
            if status == "SUCCEEDED":
                url = (doc.get("model_urls") or {}).get("glb")
                if not url:
                    raise BackendError("meshy result has no glb", retryable=False)
                try:
                    glb = request("GET", url, timeout=120, max_bytes=80 * 1024 * 1024, where="meshy download").body
                except (HttpError, NetworkError):
                    raise BackendError("meshy model download failed", retryable=True) from None
                return MeshResult(check_glb(glb), self.price, False, self.name, {"task": task})
            if status in ("FAILED", "CANCELED", "EXPIRED"):
                raise BackendError(f"meshy task {status.lower()}", retryable=False)
            self.sleep(delay)
            delay = min(delay * 1.4, 10.0)
        raise BackendError("meshy timed out", retryable=True)

    def healthy(self) -> bool:
        return bool(self._key)
