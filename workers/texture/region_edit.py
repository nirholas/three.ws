"""Repainting a masked region of a texture, without the image model.

    mask -> build_masks -> prepare_inpaint -> inpaint -> composite

repaint_region() runs the steps on a GLB. `inpaint` is the only part that needs
a model: sdxl_engine.py runs it on a GPU here, inpaint_space.py sends it to a
Hugging Face Space.
"""

from __future__ import annotations

from typing import Callable, Optional

import numpy as np
from PIL import Image, ImageFilter

from glb_region import repaint_base_color
from inputs import InputError, has_alpha, open_image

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


def build_masks(
    mask_bytes: bytes, size: tuple[int, int], feather: int
) -> tuple[Image.Image, Image.Image]:
    """Turn a raw mask PNG into (inpaint_mask, blend_alpha) at `size`.

    inpaint_mask: a slightly dilated hard mask (white = regenerate). The dilation
      gives SDXL a margin past the painted edge so the new content transitions
      into the surrounding texture instead of butting hard against it.
    blend_alpha: a 0-255 ramp used to composite the inpaint result back over
      the untouched base. The mask itself is fully replaced, however small it
      is, and the ramp runs out over the `feather` texels around it. Texels at
      alpha 0 are left bit-identical.
    """
    mask = open_image(mask_bytes)
    if has_alpha(mask):  # what is transparent is not white
        mask = mask.convert("RGBA")
        mask = Image.alpha_composite(Image.new("RGBA", mask.size, (0, 0, 0, 255)), mask)
    src = mask.convert("L").resize(size, Image.LANCZOS)
    arr = np.asarray(src, dtype=np.uint8)
    hard = (arr > 127).astype(np.uint8) * 255
    if not hard.any():
        raise InputError("the mask is empty: nothing in it is white")

    feather = max(1, int(feather))
    hard_img = Image.fromarray(hard, mode="L")

    # Dilate via MaxFilter (odd kernel) then threshold for the inpaint mask.
    k = max(3, (feather // 2) * 2 + 1)
    inpaint_mask = hard_img.filter(ImageFilter.MaxFilter(min(k, 25)))
    inpaint_mask = inpaint_mask.point(lambda p: 255 if p > 40 else 0)

    # Grow the mask by half the feather, then blur it by as much: two standard
    # deviations each way. A box blur above zero is a fast way to grow.
    grown = hard_img
    for radius in ((feather / 2, 0), (0, feather / 2)):
        grown = grown.filter(ImageFilter.BoxBlur(radius)).point(lambda p: 255 if p else 0)
    blend_alpha = grown.filter(ImageFilter.GaussianBlur(radius=feather / 4))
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


def repaint_region(
    glb: bytes, mask_bytes: bytes, prompt: str, color_hex: Optional[str], texture_size: int, feather: int,
    inpaint: Callable[[Image.Image, Image.Image, str], Image.Image],
) -> tuple[bytes, dict]:
    """(new GLB, info), see glb_region.repaint_base_color. `inpaint` gets the
    image, the mask and the finished prompt."""
    color = parse_hex_color(color_hex)

    def paint(base_rgb: Image.Image, work: int) -> Image.Image:
        inpaint_mask, blend_alpha = build_masks(mask_bytes, (work, work), feather)
        image, mask = prepare_inpaint(base_rgb, inpaint_mask, color)
        return composite(inpaint(image, mask, full_prompt(prompt, color_hex)), base_rgb, blend_alpha)

    return repaint_base_color(glb, texture_size, paint)
