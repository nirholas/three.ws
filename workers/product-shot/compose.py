"""Hero lock, relight and fidelity measurement for product shots.

Pure numpy, OpenCV and Pillow: no torch import, so the whole module is unit
tested on a CPU box. The diffusion model only ever invents the *surroundings*.
The product's own pixels come from the caller's clean render and are pasted back
through its mask, so what a buyer sees is the product they uploaded, not a
lookalike the model dreamed up.

Pipeline, in order:

  1. ``conditioning_images``  depth + edges the ControlNets are driven with.
  2. (model, in main.py)      generates the surroundings.
  3. ``hero_lock``            relights the surroundings (contact + cast shadow
                              tinted from the generated background) and pastes
                              the clean render back through the mask.
  4. ``measure_fidelity``     SSIM inside the mask of the final, encoded image
                              against the clean render. ``FIDELITY_THRESHOLD``
                              fails the job when it is not met.
"""

from __future__ import annotations

import io
from dataclasses import dataclass
from typing import Tuple

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from skimage.metrics import structural_similarity

from worker_security import UnsupportedImageError, open_caller_image

# A shot below this SSIM inside the product mask is refused, never delivered.
FIDELITY_THRESHOLD = 0.98

# Alpha at or above this is "the product". The pixels it covers are locked.
MASK_ALPHA = 0.5

# SDXL is trained on these long-side buckets; the passes the page renders are
# snapped to a multiple of 8 within this range so the model never has to resize.
MIN_SIDE = 512
MAX_SIDE = 1344

MAX_PIXELS = 1344 * 1344


class ComposeError(ValueError):
    """Caller-safe message: the inputs cannot make a product shot."""


def _open_png(data: bytes, mode: str, what: str) -> Image.Image:
    if not data:
        raise ComposeError(f"{what} is empty")
    try:
        return open_caller_image(data, mode)
    except UnsupportedImageError as exc:
        raise ComposeError(f"{what} is not a readable PNG, JPEG or WEBP image") from exc


def decode_passes(beauty: bytes, depth: bytes, edges: bytes) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Decode the three passes and check they describe one frame.

    Returns (beauty RGBA uint8, depth float32 0..1 near=bright, edge-source RGB uint8).
    """
    b = _open_png(beauty, "RGBA", "the beauty pass")
    d = _open_png(depth, "L", "the depth pass")
    e = _open_png(edges, "RGB", "the edge pass")
    if b.size != d.size or b.size != e.size:
        raise ComposeError(
            f"passes must share one size, got beauty {b.size}, depth {d.size}, edges {e.size}"
        )
    w, h = b.size
    if not (MIN_SIDE <= max(w, h) <= MAX_SIDE) or min(w, h) < 256:
        raise ComposeError(f"passes must be {MIN_SIDE} to {MAX_SIDE} px on the long side, got {w}x{h}")
    if w % 8 or h % 8:
        raise ComposeError(f"pass size must be a multiple of 8, got {w}x{h}")
    if w * h > MAX_PIXELS:
        raise ComposeError("pass size is too large")
    beauty_a = np.asarray(b, dtype=np.uint8)
    if (beauty_a[..., 3] >= int(MASK_ALPHA * 255)).sum() < 64:
        raise ComposeError("the beauty pass has no product in it (its alpha is empty)")
    return beauty_a, np.asarray(d, dtype=np.float32) / 255.0, np.asarray(e, dtype=np.uint8)


def product_mask(beauty_rgba: np.ndarray) -> np.ndarray:
    """Boolean hard mask of the product."""
    return beauty_rgba[..., 3] >= int(MASK_ALPHA * 255)


def conditioning_images(depth: np.ndarray, edge_source: np.ndarray) -> Tuple[Image.Image, Image.Image]:
    """The two ControlNet inputs: a depth map (near = bright, the SDXL depth
    ControlNet convention) and Canny edges of the lit scene render."""
    depth_img = Image.fromarray((np.clip(depth, 0, 1) * 255).astype(np.uint8), "L").convert("RGB")
    gray = cv2.cvtColor(edge_source, cv2.COLOR_RGB2GRAY)
    gray = cv2.GaussianBlur(gray, (3, 3), 0)
    edges = cv2.Canny(gray, 80, 180)
    edge_img = Image.fromarray(np.stack([edges] * 3, axis=-1), "RGB")
    return depth_img, edge_img


def _shift(a: np.ndarray, dx: int, dy: int) -> np.ndarray:
    out = np.zeros_like(a)
    h, w = a.shape[:2]
    xs, xd = (0, dx) if dx >= 0 else (-dx, 0)
    ys, yd = (0, dy) if dy >= 0 else (-dy, 0)
    cw, ch = w - abs(dx), h - abs(dy)
    if cw > 0 and ch > 0:
        out[yd : yd + ch, xd : xd + cw] = a[ys : ys + ch, xs : xs + cw]
    return out


@dataclass(frozen=True)
class RelightParams:
    """Light direction in pixels per unit of product height and shadow weights."""

    cast_dx: float = -0.18
    cast_dy: float = 0.10
    cast_strength: float = 0.42
    contact_strength: float = 0.55
    depth_tolerance: float = 0.16


def relight_surroundings(
    generated_rgb: np.ndarray,
    mask: np.ndarray,
    depth: np.ndarray,
    params: RelightParams = RelightParams(),
) -> np.ndarray:
    """Ground the product in the generated scene.

    Adds a soft cast shadow and a tight contact shadow to the generated pixels
    around the product. Shadow strength follows the scene depth: it only lands
    on surfaces at about the product's own depth (the floor it stands on),
    never on a far wall. The shadow colour is the generated background's own
    local colour darkened, so a warm room casts a warm shadow. Only pixels
    outside the mask change, so the lock is untouched.
    """
    h, w = mask.shape
    ys, xs = np.nonzero(mask)
    bbox_h = max(1, int(ys.max() - ys.min() + 1))
    bbox_w = max(1, int(xs.max() - xs.min() + 1))
    outside = ~mask

    # Local colour just around the product, taken from the generated image.
    k = max(5, int(0.04 * max(h, w)) | 1)
    grown = cv2.dilate(mask.astype(np.uint8), np.ones((k * 4 + 1, k * 4 + 1), np.uint8)).astype(bool)
    near = cv2.dilate(mask.astype(np.uint8), np.ones((k, k), np.uint8)).astype(bool)
    ring = grown & ~near
    if ring.sum() < 16:
        ring = outside
    ring_mean = generated_rgb[ring].reshape(-1, 3).mean(axis=0)
    shadow_rgb = ring_mean * 0.22

    # Cast shadow: the silhouette dragged away from the light, blurred.
    mf = mask.astype(np.float32)
    cast = _shift(mf, int(params.cast_dx * bbox_w), int(params.cast_dy * bbox_h))
    sigma = max(3.0, 0.03 * max(bbox_w, bbox_h))
    cast = cv2.GaussianBlur(cast, (0, 0), sigma)

    # Contact shadow: only the lowest slice of the product, tight and dark.
    y_base = int(ys.max())
    band = max(2, int(0.06 * bbox_h))
    base = np.zeros_like(mf)
    base[max(0, y_base - band) : y_base + band + 1, :] = 1.0
    contact = cv2.GaussianBlur(mf * base, (0, 0), max(2.0, 0.012 * max(bbox_w, bbox_h)))
    contact = np.clip(contact * 2.2, 0, 1)

    product_depth = float(np.median(depth[mask]))
    near_depth = np.exp(-(((depth - product_depth) / params.depth_tolerance) ** 2))
    # Cast shadow falls on the ground (surfaces at the product's depth or
    # nearer to the viewer), contact shadow only where depth agrees closely.
    strength = np.clip(
        params.cast_strength * cast * near_depth + params.contact_strength * contact * near_depth,
        0,
        0.78,
    )
    strength = strength * outside
    out = generated_rgb.astype(np.float32) * (1 - strength[..., None]) + shadow_rgb[None, None, :] * strength[..., None]
    return np.clip(out, 0, 255).astype(np.uint8)


def hero_lock(
    generated_rgb: np.ndarray,
    beauty_rgba: np.ndarray,
    depth: np.ndarray,
    params: RelightParams = RelightParams(),
) -> np.ndarray:
    """Relight the surroundings, then paste the clean product render over them.

    Inside the hard mask the output is the beauty pixel, bit for bit. Outside
    it, anti-aliased fringe pixels (alpha below the mask threshold) blend over
    the scene so the silhouette is not jagged.
    """
    if generated_rgb.shape[:2] != beauty_rgba.shape[:2]:
        generated_rgb = cv2.resize(
            generated_rgb, (beauty_rgba.shape[1], beauty_rgba.shape[0]), interpolation=cv2.INTER_LANCZOS4
        )
    mask = product_mask(beauty_rgba)
    scene = relight_surroundings(generated_rgb, mask, depth, params)
    alpha = beauty_rgba[..., 3].astype(np.float32) / 255.0
    alpha = np.where(mask, 1.0, alpha)[..., None]
    out = beauty_rgba[..., :3].astype(np.float32) * alpha + scene.astype(np.float32) * (1 - alpha)
    return np.clip(np.rint(out), 0, 255).astype(np.uint8)


def measure_fidelity(final_rgb: np.ndarray, beauty_rgba: np.ndarray) -> float:
    """SSIM inside the product mask of the final image against the clean render.

    The reference is the clean render laid over the final image's own
    surroundings, so the two images differ only where the product is. The mean
    of the per-pixel SSIM map over the hard mask is returned (1.0 means every
    product pixel survived). It is computed on the final image as decoded from
    its encoded bytes, so a resize, a colour grade or a lossy encode anywhere
    in the chain would show up here.
    """
    mask = product_mask(beauty_rgba)
    reference = np.where(mask[..., None], beauty_rgba[..., :3], final_rgb)
    _, ssim_map = structural_similarity(
        reference, final_rgb, channel_axis=2, full=True, data_range=255, win_size=7
    )
    return float(ssim_map.mean(axis=2)[mask].mean())


def encode_png(rgb: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(rgb, "RGB").save(buf, format="PNG", compress_level=6)
    return buf.getvalue()


def decode_rgb(png: bytes) -> np.ndarray:
    return np.asarray(Image.open(io.BytesIO(png)).convert("RGB"), dtype=np.uint8)


MAX_COPY_CHARS = 90
_BAND_MIN_FRACTION = 0.12


def overlay_copy_line(rgb: np.ndarray, beauty_rgba: np.ndarray, text: str) -> np.ndarray:
    """Set a one-line caption in the free band above or below the product.

    The band is chosen from the product mask's bounding box, so the caption can
    never touch a product pixel. Text colour is picked for contrast against the
    band it lands on, over a soft scrim. Returns a new array.
    """
    text = " ".join(text.split())
    if not text:
        return rgb
    if len(text) > MAX_COPY_CHARS:
        raise ComposeError(f"The copy line is {len(text)} characters. The limit is {MAX_COPY_CHARS}.")
    h, w = rgb.shape[:2]
    mask = product_mask(beauty_rgba)
    ys = np.where(mask.any(axis=1))[0]
    top_free, bottom_free = int(ys.min()), h - 1 - int(ys.max())
    if max(top_free, bottom_free) < h * _BAND_MIN_FRACTION:
        raise ComposeError("The product fills the frame, so there is no room for a copy line. Pull the camera back or use a taller aspect ratio.")
    use_bottom = bottom_free >= top_free
    band_h = bottom_free if use_bottom else top_free
    band_top = int(ys.max()) + 1 if use_bottom else 0

    size = max(18, min(int(h * 0.05), int(band_h * 0.5)))
    font = ImageFont.load_default(size=size)
    probe = ImageDraw.Draw(Image.new("RGB", (1, 1)))
    while size > 14:
        box = probe.textbbox((0, 0), text, font=font)
        if box[2] - box[0] <= w * 0.86:
            break
        size -= 2
        font = ImageFont.load_default(size=size)
    box = probe.textbbox((0, 0), text, font=font)
    tw, th = box[2] - box[0], box[3] - box[1]
    x = (w - tw) // 2 - box[0]
    y = band_top + (band_h - th) // 2 - box[1]

    band = rgb[band_top : band_top + band_h]
    luma = float(np.dot(band.reshape(-1, 3).mean(axis=0), [0.299, 0.587, 0.114]))
    ink, scrim = ((255, 255, 255), (0, 0, 0)) if luma < 140 else ((16, 16, 16), (255, 255, 255))

    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    pad = int(size * 0.5)
    d.rounded_rectangle(
        (x + box[0] - pad, y + box[1] - pad // 2, x + box[2] + pad, y + box[3] + pad // 2),
        radius=pad // 2,
        fill=scrim + (110,),
    )
    d.text((x, y), text, font=font, fill=ink + (255,))
    out = Image.alpha_composite(Image.fromarray(rgb).convert("RGBA"), layer).convert("RGB")
    result = np.asarray(out, dtype=np.uint8).copy()
    result[mask] = rgb[mask]
    return result
