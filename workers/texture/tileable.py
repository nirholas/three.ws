"""
Making a diffusion model paint seamless (tileable) textures.

A texture tiles when its right edge continues into its left edge and its bottom
edge into its top. A diffusion model does not produce that on its own: every
convolution in the UNet and the VAE pads its input with zeros, so the network
sees four hard borders and paints content that ends at them. Repeat such an
image and a grid of seams appears.

The fix used here is to make the network see a torus instead of a rectangle.
Every padded Conv2d in the UNet and the VAE decoder is switched, for the length
of one generation, to read its padding from the opposite edge of its own input
(wrap-around padding). Self-attention is already global, so with no border left
anywhere in the network the denoiser has nothing to anchor a seam to, and the
decoded image is periodic: pixel (y, x) and pixel (y, x + W) are the same
pixel as far as the model is concerned.

Wrapping can be applied on one axis only (`axes="x"` for a frieze or trim sheet
that repeats horizontally, `"y"` for a vertical strip), which plain
`padding_mode="circular"` cannot express. That is why the conv forward is
replaced rather than the attribute flipped.

Only `seamless_convs` needs torch.
"""

from __future__ import annotations

import contextlib
import io
import types
from typing import Callable, Iterable, Iterator

import numpy as np
from PIL import Image

from materials import Material

AXES = ("both", "x", "y")
TILE_SIZES = (512, 1024, 2048)
# SDXL's native resolution. Generation always runs here; other sizes are a
# resample of a periodic image, which stays periodic (see resize_periodic).
TILE_INFER_SIZE = 1024
# How much stronger the wrap edge may be than a typical neighbouring-column
# step before a result is reported as not seamless. A perfect wrap is near 1.
SEAM_RATIO_LIMIT = 1.6
# What every tile prompt asks for on top of the caller's material: a flat,
# evenly lit, straight-down surface. Shadows, perspective and a hero object are
# the three things that make a texture visibly repeat even when its edges meet.
TILE_PROMPT_SUFFIX = (
    "seamless tileable texture, top-down orthographic view, flat even diffuse lighting, "
    "uniform detail across the whole frame"
)
TILE_NEGATIVE_DEFAULT = (
    "seam, border, frame, vignette, perspective, horizon, cast shadows, "
    "single object, text, watermark, blurry, low quality"
)


def wrap_flags(axes: str) -> tuple[bool, bool]:
    """(wrap_x, wrap_y) for an `axes` value."""
    if axes not in AXES:
        raise ValueError(f"axes must be one of {AXES}")
    return axes in ("both", "x"), axes in ("both", "y")


# ── torch: wrap-around padding for every conv in a module tree ───────────────

def _wrapped_conv_forward(wrap_x: bool, wrap_y: bool):
    import torch.nn.functional as F

    def forward(self, input, weight, bias):
        pad_h, pad_w = self._seamless_pad
        x = input
        if pad_w:
            x = F.pad(x, (pad_w, pad_w, 0, 0), mode="circular" if wrap_x else "constant")
        if pad_h:
            x = F.pad(x, (0, 0, pad_h, pad_h), mode="circular" if wrap_y else "constant")
        return F.conv2d(x, weight, bias, self.stride, 0, self.dilation, self.groups)

    return forward


def _padded_convs(modules: Iterable) -> list:
    import torch.nn as nn

    seen: dict[int, nn.Conv2d] = {}
    for root in modules:
        if root is None:
            continue
        for m in root.modules():
            if not isinstance(m, nn.Conv2d) or id(m) in seen:
                continue
            if isinstance(m.padding, str):
                # "same"/"valid" string padding is resolved inside torch's own
                # forward; diffusers never uses it, and silently skipping one
                # would leave a border, so refuse instead.
                if m.padding == "valid":
                    continue
                raise ValueError(f"cannot wrap a Conv2d with padding={m.padding!r}")
            if m.padding_mode != "zeros":
                raise ValueError(f"cannot wrap a Conv2d already using padding_mode={m.padding_mode!r}")
            if any(m.padding):
                seen[id(m)] = m
    return list(seen.values())


@contextlib.contextmanager
def seamless_convs(modules: Iterable, axes: str = "both") -> Iterator[int]:
    """Make every padded Conv2d under `modules` pad by wrapping around.

    Yields the number of convolutions changed. On exit (including on an
    exception) every conv gets its stock forward back, so a pipeline that
    shares the same UNet and VAE keeps generating ordinary images.
    """
    wrap_x, wrap_y = wrap_flags(axes)
    convs = _padded_convs(modules)
    forward = _wrapped_conv_forward(wrap_x, wrap_y)
    try:
        for conv in convs:
            conv._seamless_pad = (int(conv.padding[0]), int(conv.padding[1]))
            conv._conv_forward = types.MethodType(forward, conv)
        yield len(convs)
    finally:
        for conv in convs:
            # Both attributes live on the instance; deleting them falls back to
            # nn.Conv2d's own _conv_forward.
            conv.__dict__.pop("_conv_forward", None)
            conv.__dict__.pop("_seamless_pad", None)


# ── numpy: measuring and finishing a tile ────────────────────────────────────

def _as_float(img: Image.Image | np.ndarray) -> np.ndarray:
    arr = np.asarray(img.convert("RGB") if isinstance(img, Image.Image) else img, dtype=np.float32)
    if arr.ndim == 2:
        arr = arr[..., None]
    return arr


def _axis_ratio(arr: np.ndarray, axis: int) -> float:
    # Per-boundary step: mean absolute difference between neighbouring
    # columns (axis=1) or rows (axis=0), and the same across the wrap edge.
    steps = np.abs(np.diff(arr, axis=axis)).mean(axis=tuple(a for a in range(arr.ndim) if a != axis))
    first = np.take(arr, 0, axis=axis)
    last = np.take(arr, -1, axis=axis)
    wrap = float(np.abs(first - last).mean())
    typical = float(np.median(steps))
    if typical <= 1e-6:
        return 1.0 if wrap <= 1e-6 else float("inf")
    return wrap / typical


def seam_report(img: Image.Image | np.ndarray, axes: str = "both") -> dict:
    """How visible the repeat seam is on each axis.

    `x` compares the step from the last column to the first with the median
    step between neighbouring columns (`y` does the same for rows). 1.0 means
    the wrap edge is as smooth as the rest of the image; a hard seam reads 2 or
    more. `seamless` holds only for the axes that were asked to tile.
    """
    arr = _as_float(img)
    rx = _axis_ratio(arr, axis=1)
    ry = _axis_ratio(arr, axis=0)
    wrap_x, wrap_y = wrap_flags(axes)
    checked = [r for r, on in ((rx, wrap_x), (ry, wrap_y)) if on]
    return {
        "x": round(rx, 3),
        "y": round(ry, 3),
        "limit": SEAM_RATIO_LIMIT,
        "seamless": all(r <= SEAM_RATIO_LIMIT for r in checked),
    }


def _pad(arr: np.ndarray, margin: int, axes: str) -> np.ndarray:
    """A margin that continues the image: from the opposite edge where it
    repeats, and by the edge itself where it does not."""
    wrap_x, wrap_y = wrap_flags(axes)
    rest = ((0, 0),) * (arr.ndim - 1)
    arr = np.pad(arr, ((margin, margin),) + rest, mode="wrap" if wrap_y else "edge")
    return np.pad(arr, ((0, 0), (margin, margin)) + rest[1:], mode="wrap" if wrap_x else "edge")


def resize_periodic(img: Image.Image, size: int, axes: str = "both") -> Image.Image:
    """Resample a square periodic image without breaking its period.

    A plain resize treats the borders as edges and softens them differently
    from the interior. Padding by a wrapped margin first, resizing, then
    cropping the margin back off keeps the filter's view of the border
    identical to its view of any interior pixel.
    """
    if img.width != img.height:
        raise ValueError("resize_periodic needs a square image")
    if img.width == size:
        return img
    arr = np.asarray(img)
    margin = max(4, img.width // 16)
    padded = _pad(arr, margin, axes)
    scale = size / img.width
    big = Image.fromarray(padded).resize(
        (round(padded.shape[1] * scale), round(padded.shape[0] * scale)), Image.LANCZOS
    )
    m = round(margin * scale)
    return big.crop((m, m, m + size, m + size))


def _wrap_blur(h: np.ndarray, radius: int) -> np.ndarray:
    if radius <= 0:
        return h
    out = h.copy()
    for axis in (0, 1):
        acc = np.zeros_like(out)
        for d in range(-radius, radius + 1):
            acc += np.roll(out, d, axis=axis)
        out = acc / (2 * radius + 1)
    return out


def normal_map(img: Image.Image, strength: float = 2.0, blur_radius: int = 1, axes: str = "both") -> Image.Image:
    """A tangent-space normal map from the albedo's luminance, wrap-aware.

    Height is taken as luminance (lighter reads higher), softened by a small
    wrap-around box blur so pixel noise does not become surface noise. Slopes
    come from a Sobel filter that reads across the edges that repeat, so the
    normal map tiles exactly where the albedo does. Encoding follows glTF:
    OpenGL convention, +Y up, RGB = normal * 0.5 + 0.5.

    This is a height-from-colour estimate, the same technique as the
    "normal from diffuse" step in common texture tools. It gives a lit surface
    relief that follows the painted detail; it is not measured geometry.
    """
    rgb = np.asarray(img.convert("RGB"), dtype=np.float32) / 255.0
    h = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    margin = max(0, blur_radius) + 1
    h = _wrap_blur(_pad(h, margin, axes), blur_radius)

    def r(a, dy, dx):
        return np.roll(np.roll(a, dy, axis=0), dx, axis=1)

    # Sobel: d/dx (columns, rightward) and d/drow (rows, downward).
    dx = (r(h, 1, -1) + 2 * r(h, 0, -1) + r(h, -1, -1) - r(h, 1, 1) - 2 * r(h, 0, 1) - r(h, -1, 1)) / 8.0
    drow = (r(h, -1, 1) + 2 * r(h, -1, 0) + r(h, -1, -1) - r(h, 1, 1) - 2 * r(h, 1, 0) - r(h, 1, -1)) / 8.0
    # Image rows run downward, glTF +Y runs up: d/dup = -d/drow.
    n = np.stack([-dx * strength, drow * strength, np.ones_like(h)], axis=-1)
    n = n[margin:-margin, margin:-margin]
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return Image.fromarray(np.clip((n * 0.5 + 0.5) * 255.0 + 0.5, 0, 255).astype(np.uint8), "RGB")


def tiled_preview(img: Image.Image, repeats: int = 2, size: int | None = None) -> Image.Image:
    """The tile repeated `repeats` x `repeats`, so a person can see the seam (or its absence)."""
    arr = np.asarray(img.convert("RGB"))
    big = Image.fromarray(np.tile(arr, (repeats, repeats, 1)))
    target = size or img.width
    return big.resize((target, target), Image.LANCZOS) if big.width != target else big


def png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def make_tile(
    generate: Callable[[str, int], Image.Image], prompt: str, size: int, axes: str, seed: int, material: Material
) -> tuple[dict[str, bytes], dict]:
    """(PNG files by name, facts about the tile). `generate(prompt, seed)` paints
    with wrapped convolutions.

    A result that does not measure as seamless is painted once more with the
    next seed. The second one is returned either way, with its own numbers.
    """
    full_prompt = ", ".join(part for part in (prompt, TILE_PROMPT_SUFFIX, material.prompt) if part)
    image = generate(full_prompt, seed)
    if not seam_report(image, axes)["seamless"]:
        seed = (seed + 1) % 2**32
        image = generate(full_prompt, seed)
    color = resize_periodic(image, size, axes)
    files = {
        "basecolor": png_bytes(color),
        "normal": png_bytes(normal_map(color, axes=axes)),
        "preview": png_bytes(tiled_preview(color, repeats=2, size=min(size, 1024))),
    }
    return files, {
        "seam": seam_report(color, axes),
        "size": size,
        "axes": axes,
        "seed": seed,
        "roughness": material.roughness,
        "metallic": material.metallic,
    }
