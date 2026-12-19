"""The image-to-3D interface and the backend registry.

A backend takes one reference image (the subject on a plain background) and returns a GLB.
License review for each backend lives in docs/LICENSES.md; the short version:

| backend | model | license | where it runs |
|---|---|---|---|
| local | TripoSR (stabilityai/TripoSR) | MIT code + weights | our CPU worker (workers/triposr) |
| fal   | TRELLIS (fal-ai/trellis)      | MIT model; fal lists it for commercial use | fal.ai, $0.02/model |
| meshy | Meshy "latest"                | paid-plan outputs are customer-owned       | meshy.ai, ~20-30 credits |
| threews | three.ws Forge (service lane) | three.ws Terms; models attributed to the X user | three.ws, free lanes |

Self-hosted TRELLIS is deliberately absent: it needs nvdiffrast (non-commercial license).
Hunyuan3D is absent: its license excludes the EU, UK and South Korea.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Protocol

GLB_MAGIC = b"glTF"
MAX_GLB_BYTES = 80 * 1024 * 1024


class BackendError(Exception):
    def __init__(self, message: str, retryable: bool = True) -> None:
        self.retryable = retryable
        super().__init__(message)


class BackendDisabled(BackendError):
    def __init__(self) -> None:
        super().__init__("no 3D backend configured", retryable=False)


@dataclass
class MeshResult:
    glb: bytes
    usd: float
    actual_cost: bool
    backend: str
    meta: dict[str, Any] = field(default_factory=dict)


class ImageTo3D(Protocol):
    name: str

    def generate(self, image: bytes, *, resume: dict[str, Any] | None = None,
                 on_submit: Callable[[dict[str, Any]], None] | None = None, subject: str | None = None) -> MeshResult:
        """Make a GLB. Paid backends call `on_submit(handle)` right after the paid submit; passing
        that handle back as `resume` polls the same task instead of paying for a new one. `subject`
        is the person the model is for (`x:<X user id>`); only the three.ws backend uses it."""
        ...

    def healthy(self) -> bool: ...


def check_glb(data: bytes) -> bytes:
    if len(data) < 20 or data[:4] != GLB_MAGIC:
        raise BackendError("backend did not return a GLB", retryable=True)
    if len(data) > MAX_GLB_BYTES:
        raise BackendError("GLB too large", retryable=False)
    return data


class Disabled:
    name = "disabled"

    def generate(self, image: bytes, *, resume=None, on_submit=None, subject=None) -> MeshResult:
        raise BackendDisabled()

    def healthy(self) -> bool:
        return False


def make_backend(settings) -> ImageTo3D:
    if settings.backend == "local":
        from forge_bot.three_d.local_http import LocalHttp

        return LocalHttp(settings.local3d_url, settings.local3d_token, timeout=settings.job_timeout_s)
    if settings.backend == "fal":
        from forge_bot.three_d.fal import Fal

        return Fal(settings.fal_key, settings.fal_model, price=settings.price_3d_usd, timeout=settings.job_timeout_s)
    if settings.backend == "meshy":
        from forge_bot.three_d.meshy import Meshy

        return Meshy(settings.meshy_api_key, price=settings.price_3d_usd, timeout=settings.job_timeout_s)
    if settings.backend == "threews":
        from forge_bot.three_d.threews import ThreeWs

        return ThreeWs(settings.threews_api_key, settings.threews_api_base, price=settings.price_3d_usd,
                       timeout=settings.job_timeout_s)
    return Disabled()
