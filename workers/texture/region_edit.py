"""
The Magic Brush region edit, minus the diffusion model.

Everything here is numpy and Pillow, shared by the GPU worker (main.py, which
runs SDXL inpainting itself) and the CPU worker (region_app.py, which sends the
inpaint to a ZeroGPU Space running the same checkpoint). Splitting it out is
what lets the region edit run on a server with no GPU: only `inpaint` differs.

    mask -> build_masks -> prepare_inpaint -> (diffusion) -> composite
"""

from __future__ import annotations

import base64
import binascii
from typing import Callable, Optional

import numpy as np
from PIL import Image, ImageFilter

MAX_MASK_BYTES = 8 * 1024 * 1024
# SDXL inpainting is trained at 1024 square; inference runs there and the result
# is resampled back to the working atlas size.
INPAINT_INFER_SIZE = 1024


def parse_hex_color(value: Optional[str]) -> Optional[tuple[int, int, int]]:
    """Parse "#rrggbb" / "rrggbb" / "#rgb" to (r, g, b). None for falsy/invalid."""
    if not value:
        return None
    s = value.strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return None
    try:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
    except ValueError:
        return None


def decode_mask_bytes(mask_b64: Optional[str], mask_url: Optional[str], fetch: Callable[..., bytes]) -> bytes:
    """Resolve the UV mask payload from inline base64 or a public URL (`fetch`
    is worker_security.fetch_remote_bytes, the SSRF-checked fetch)."""
    if mask_b64:
        raw = mask_b64.strip()
        # Tolerate a data: URL prefix from the browser canvas toDataURL().
        if raw.startswith("data:"):
            raw = raw.split(",", 1)[-1]
        try:
            data = base64.b64decode(raw, validate=False)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("mask_b64 is not valid base64") from exc
        if not data:
            raise ValueError("mask_b64 decoded to empty bytes")
        if len(data) > MAX_MASK_BYTES:
            raise ValueError("mask exceeds size limit")
        return data
    if mask_url:
        return fetch(mask_url, timeout=30, max_bytes=MAX_MASK_BYTES)
    raise ValueError("a region mask is required (mask_b64 or mask)")


def build_masks(
    mask_bytes: bytes, size: tuple[int, int], feather: int, open_image: Callable[[bytes], Image.Image]
) -> tuple[Image.Image, Image.Image]:
    """Turn a raw mask PNG into (inpaint_mask, blend_alpha) at `size`.

    inpaint_mask: a slightly dilated hard mask (white = regenerate). The dilation
      gives SDXL a margin past the painted edge so the new content transitions
      into the surrounding texture instead of butting hard against it.
    blend_alpha: a feathered 0-255 ramp used to composite the inpaint result
      back over the untouched base, so the interior is fully replaced and the
      boundary fades out smoothly (invisible seam). Texels at alpha 0 are left
      bit-identical.
    """
    src = open_image(mask_bytes).convert("L").resize(size, Image.LANCZOS)
    arr = np.asarray(src, dtype=np.uint8)
    hard = (arr > 127).astype(np.uint8) * 255
    if not hard.any():
        raise ValueError("mask is empty — paint a region before applying")

    feather = max(1, int(feather))
    hard_img = Image.fromarray(hard, mode="L")

    # Dilate via MaxFilter (odd kernel) then threshold for the inpaint mask.
    k = max(3, (feather // 2) * 2 + 1)
    inpaint_mask = hard_img.filter(ImageFilter.MaxFilter(min(k, 25)))
    inpaint_mask = inpaint_mask.point(lambda p: 255 if p > 40 else 0)

    # Feathered alpha for the final composite.
    blend_alpha = hard_img.filter(ImageFilter.GaussianBlur(radius=feather))
    return inpaint_mask, blend_alpha


def prepare_inpaint(
    base_rgb: Image.Image, inpaint_mask: Image.Image, color: Optional[tuple[int, int, int]]
) -> tuple[Image.Image, Image.Image]:
    """The (image, mask) pair the inpainting model sees, at its 1024 square size.
    A colour hint primes the region so SDXL respects the requested hue."""
    init = base_rgb.copy()
    if color is not None:
        tint = Image.new("RGB", base_rgb.size, color)
        init = Image.composite(tint, init, inpaint_mask)
    infer = (INPAINT_INFER_SIZE, INPAINT_INFER_SIZE)
    return init.resize(infer, Image.LANCZOS), inpaint_mask.resize(infer, Image.NEAREST)


def composite(painted: Image.Image, base_rgb: Image.Image, blend_alpha: Image.Image) -> Image.Image:
    """Interior fully painted, boundary ramps, exterior untouched."""
    work_size = base_rgb.size
    painted = painted.resize(work_size, Image.LANCZOS).convert("RGB")
    return Image.composite(painted, base_rgb, blend_alpha.resize(work_size, Image.LANCZOS))


def full_prompt(prompt: str, color_hex: Optional[str]) -> str:
    color = parse_hex_color(color_hex)
    if color is not None and prompt:
        return f"{prompt}, predominantly {color_hex} colour"
    return prompt
