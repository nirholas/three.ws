"""Finish a TRELLIS.2 GLB: keep its transparency, then compress it.

1. TRELLIS.2 bakes opacity into the alpha channel of the base colour texture but
   always marks the material OPAQUE, so viewers ignore it. The material becomes
   BLEND when enough of the texture is translucent.
2. `gltfpack -cc` compresses the geometry with EXT_meshopt_compression and
   leaves the textures alone. If it fails, the uncompressed GLB is returned.
"""

from __future__ import annotations

import logging
import os
import subprocess
import tempfile
from pathlib import Path
from typing import Optional

import numpy as np

log = logging.getLogger("trellis2")

GLTFPACK_BIN = os.environ.get("GLTFPACK_BIN") or "gltfpack"
GLTFPACK_TIMEOUT_S = int(os.environ.get("GLTFPACK_TIMEOUT_S") or "300")

# A few stray pixels at texture seams must not make a solid object transparent.
TRANSLUCENT_BELOW = 245
TRANSLUCENT_MIN_FRACTION = 0.01


def alpha_mode_for(alpha: np.ndarray) -> str:
    """OPAQUE or BLEND for a baked alpha plane (uint8, any shape)."""
    plane = np.asarray(alpha)
    if plane.size == 0:
        return "OPAQUE"
    translucent = float(np.count_nonzero(plane < TRANSLUCENT_BELOW)) / plane.size
    return "BLEND" if translucent >= TRANSLUCENT_MIN_FRACTION else "OPAQUE"


def blend_if_translucent(mesh) -> str:
    """Set the alphaMode of a trimesh mesh from its baked texture and return it."""
    material = getattr(getattr(mesh, "visual", None), "material", None)
    texture = getattr(material, "baseColorTexture", None)
    if texture is None or getattr(texture, "mode", "") != "RGBA":
        return "OPAQUE"
    mode = alpha_mode_for(np.asarray(texture)[..., 3])
    material.alphaMode = mode
    return mode


def compress(glb: bytes, gltfpack_bin: Optional[str] = None) -> tuple[bytes, bool]:
    """Compress a GLB. Returns (bytes, whether they are compressed)."""
    with tempfile.TemporaryDirectory(prefix="gltfpack-") as tmp:
        src, dst = Path(tmp) / "in.glb", Path(tmp) / "out.glb"
        src.write_bytes(glb)
        try:
            subprocess.run(
                [gltfpack_bin or GLTFPACK_BIN, "-i", str(src), "-o", str(dst), "-cc"],
                check=True,
                capture_output=True,
                timeout=GLTFPACK_TIMEOUT_S,
                # Not the service's own environment: that holds API_KEY.
                env={"PATH": os.environ.get("PATH", os.defpath)},
            )
            packed = dst.read_bytes()
        except (OSError, subprocess.SubprocessError) as exc:
            detail = (getattr(exc, "stderr", None) or b"")[-300:].decode("utf-8", "replace")
            log.warning("gltfpack failed (%s) %s; keeping the uncompressed GLB", type(exc).__name__, detail)
            return glb, False
    if packed[:4] != b"glTF":
        log.warning("gltfpack did not write a GLB; keeping the uncompressed one")
        return glb, False
    return packed, True
