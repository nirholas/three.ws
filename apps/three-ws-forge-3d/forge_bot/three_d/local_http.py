"""Backend: our own image-to-3D worker over HTTP (workers/triposr, or any server speaking the same API).

    POST {url}/v1/image-to-3d   (image bytes)  ->  model/gltf-binary
"""

from __future__ import annotations

import json

from forge_bot.http import HttpError, NetworkError, request
from forge_bot.three_d.base import BackendError, MeshResult, check_glb


class LocalHttp:
    name = "local"

    def __init__(self, url: str, token: str = "", timeout: float = 600) -> None:
        self.url = url.rstrip("/")
        self.token = token
        self.timeout = timeout

    def _headers(self) -> dict[str, str]:
        h = {"Content-Type": "application/octet-stream"}
        if self.token:
            h["Authorization"] = f"Bearer {self.token}"
        return h

    def generate(self, image: bytes, *, resume=None, on_submit=None, subject=None) -> MeshResult:  # free: nothing to resume
        try:
            resp = request("POST", f"{self.url}/v1/image-to-3d", headers=self._headers(), data=image,
                           timeout=self.timeout, max_bytes=80 * 1024 * 1024, where="local3d generate")
        except HttpError as err:
            raise BackendError(f"local 3D worker answered {err.status}", retryable=err.status >= 500) from None
        except NetworkError:
            raise BackendError("local 3D worker unreachable", retryable=True) from None
        stats = {}
        try:
            stats = json.loads(resp.headers.get("x-forge-stats") or "{}")
        except ValueError:
            pass
        return MeshResult(check_glb(resp.body), 0.0, True, self.name, stats)

    def healthy(self) -> bool:
        try:
            return request("GET", f"{self.url}/healthz", timeout=5, where="local3d health").status == 200
        except (HttpError, NetworkError):
            return False
