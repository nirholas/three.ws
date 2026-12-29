"""What each request runs with: resolution, texture and face budget, sampler steps.

No torch and no GPU, so every rule here is unit tested on any machine.
"""

from __future__ import annotations

import math
from typing import Optional

# The voxel grid the shape and texture are generated on. For 1024 and 1536
# TRELLIS.2 first solves a 512 grid and then refines it.
RESOLUTIONS = (512, 1024, 1536)
DEFAULT_RESOLUTION = 1024

PIPELINE_TYPES = {
    512: "512",
    1024: "1024_cascade",
    1536: "1536_cascade",
}

RESOLUTION_PRESETS = {
    512: {"texture_size": 2048, "decimation_target": 300_000},
    1024: {"texture_size": 4096, "decimation_target": 1_000_000},
    1536: {"texture_size": 4096, "decimation_target": 1_500_000},
}

TIER_RESOLUTION = {
    "draft": 512,
    "standard": 1024,
    "high": 1024,
    "max": 1536,
}

TEXTURE_SIZE_MIN = 512
TEXTURE_SIZE_MAX = 4096
DECIMATION_MIN = 50_000
DECIMATION_MAX = 2_000_000


def resolve_resolution(resolution: Optional[int], tier: Optional[str] = None) -> int:
    """The grid to run at: the nearest supported size to `resolution` if it is
    given, else the tier's, else the default."""
    if resolution is not None:
        return min(RESOLUTIONS, key=lambda r: (abs(r - resolution), r))
    return TIER_RESOLUTION.get((tier or "").strip().lower(), DEFAULT_RESOLUTION)


def clamp_to_ceiling(resolution: int, ceiling: Optional[int]) -> int:
    """The largest supported size that is within both values, or the smallest size."""
    if not ceiling:
        return resolution
    allowed = [r for r in RESOLUTIONS if r <= ceiling]
    return min(resolution, max(allowed)) if allowed else RESOLUTIONS[0]


# Host memory limits, in GiB, at which a resolution runs out of memory. On a
# 32 GiB host, 512 peaks at 27 GiB and finishes; 1024 and 1536 are killed while
# decoding the mesh. A kill cannot be caught, so a host at or below the limit
# never starts that size. The amount they need above 32 GiB is not known.
HOST_RAM_KILLED_AT_GIB = {
    1024: 32,
    1536: 32,
}

_GIB = 1024 ** 3


def host_memory_ceiling(limit_bytes: Optional[int]) -> Optional[int]:
    """The largest resolution for a host with this memory limit. None: no cap."""
    if not limit_bytes or limit_bytes <= 0:
        return None
    allowed = [r for r in RESOLUTIONS if limit_bytes > HOST_RAM_KILLED_AT_GIB.get(r, 0) * _GIB]
    return None if len(allowed) == len(RESOLUTIONS) else max(allowed)


def served_ceiling(max_resolution: Optional[int], limit_bytes: Optional[int]) -> Optional[int]:
    """The tighter of MAX_RESOLUTION and the host memory ceiling."""
    caps = [c for c in (max_resolution, host_memory_ceiling(limit_bytes)) if c]
    return min(caps) if caps else None


def step_down(resolution: int) -> Optional[int]:
    """The next smaller size to try when the GPU runs out of memory."""
    smaller = [r for r in RESOLUTIONS if r < resolution]
    return max(smaller) if smaller else None


def bake_params(
    resolution: int,
    texture_size: Optional[int] = None,
    decimation_target: Optional[int] = None,
) -> dict:
    """Texture size (rounded down to a power of two) and face budget, within limits."""
    preset = RESOLUTION_PRESETS[resolution]
    texture = preset["texture_size"] if texture_size is None else texture_size
    texture = max(TEXTURE_SIZE_MIN, min(TEXTURE_SIZE_MAX, texture))
    faces = preset["decimation_target"] if decimation_target is None else decimation_target
    return {
        "texture_size": 1 << (texture.bit_length() - 1),
        "decimation_target": max(DECIMATION_MIN, min(DECIMATION_MAX, faces)),
    }


# TRELLIS.2 samples three stages in this order. The defaults repeat the ones in
# its pipeline.json, so a caller can see what an omitted field means.
SAMPLER_DEFAULTS = {
    "sparse_structure": {"steps": 12, "guidance_strength": 7.5},
    "shape_slat": {"steps": 12, "guidance_strength": 7.5},
    "tex_slat": {"steps": 12, "guidance_strength": 1.0},
}
# GPU time grows with the number of steps.
SAMPLER_LIMITS = {
    "steps": (1, 50),
    "guidance_strength": (0.0, 15.0),
}


def _number(raw) -> Optional[float]:
    """`raw` as a finite float, or None. JSON may hold 1e999, which is infinity."""
    if raw is None or isinstance(raw, bool):
        return None
    try:
        value = float(raw)
    except (TypeError, ValueError, OverflowError):
        return None
    return value if math.isfinite(value) else None


def sampler_params(raw) -> dict:
    """The caller's sampler overrides within limits, by stage.

    Unknown stages and keys and values that are not numbers are dropped, so the
    result holds only what really changes.
    """
    if not isinstance(raw, dict):
        return {}
    out: dict = {}
    for stage in SAMPLER_DEFAULTS:
        block = raw.get(stage)
        if not isinstance(block, dict):
            continue
        clean = {}
        for key, (low, high) in SAMPLER_LIMITS.items():
            value = _number(block.get(key))
            if value is not None:
                value = max(low, min(high, value))
                clean[key] = int(value) if key == "steps" else value
        if clean:
            out[stage] = clean
    return out
