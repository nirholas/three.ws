"""Image quality gates for the SAM 3D Body worker.

Pure numpy and Pillow, no GPU. The model reconstructs a person from a crop that
it resizes to a fixed input, so a speck or a smear in gives confident garbage
out. These gates refuse that input with a reason the caller can act on.

Calibration, measured 2026-12-05 on 15 real photographs in this repository
(six 768x384 metro scenes, four 800x1356 portraits, five 1280x960 room shots),
each shown sharp and with Gaussian blur of sigma 1.5, 3 and 6 pixels:

    variance of the Laplacian, long side normalized to at most 512 px
      sharp, scenes with content : 285 to 2190
      sharp, blank wall          : 22
      sigma 1.5                  : 50 to 579
      sigma 3                    : 4.7 to 70
      sigma 6                    : 0.9 to 14 (30 to 70 only on the three 800x1356
                                   portraits, where 6 px is 0.4% of the long side)

MIN_SHARPNESS is 25: above every sigma-6 smear on the 768 and 1280 px photos and
below every sharp photo that contains a subject. The measured table is
re-derivable with `python measure_sharpness.py <photos...>` (this directory).
The size floors are conservative bounds on what a 512 px model input can use;
they are re-measured against real weights when the owner stages them (README,
"Calibration").
"""

from __future__ import annotations

import numpy as np

MIN_IMAGE_SIDE = 128
MIN_PERSON_HEIGHT = 96
MIN_SHARPNESS = 25.0
SHARPNESS_LONG_SIDE = 512


def laplacian_variance(rgb: np.ndarray) -> float:
    """Variance of the 4-neighbour Laplacian of the luma, long side capped at 512.

    Only ever downscales: upscaling a small crop would smooth it and hide that
    it was small, which the size gate already reports."""
    from PIL import Image

    if rgb.ndim != 3 or rgb.shape[2] < 3:
        raise ValueError("expected an H x W x 3 image")
    luma = (0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]).astype(np.float32)
    height, width = luma.shape
    scale = SHARPNESS_LONG_SIDE / max(height, width)
    if scale < 1.0:
        resized = Image.fromarray(np.clip(luma, 0, 255).astype(np.uint8)).resize(
            (max(1, round(width * scale)), max(1, round(height * scale))), Image.LANCZOS
        )
        luma = np.asarray(resized, dtype=np.float32)
    if min(luma.shape) < 3:
        return 0.0
    lap = -4.0 * luma[1:-1, 1:-1] + luma[:-2, 1:-1] + luma[2:, 1:-1] + luma[1:-1, :-2] + luma[1:-1, 2:]
    return float(lap.var())


def image_problem(rgb: np.ndarray) -> tuple[str, str] | None:
    """Return (error_code, sentence) when the whole frame is unusable, else None."""
    height, width = rgb.shape[:2]
    if min(height, width) < MIN_IMAGE_SIDE:
        return (
            "image_too_small",
            f"the photo is {width}x{height}; both sides must be at least {MIN_IMAGE_SIDE} px. Send a larger photo.",
        )
    return None


def crop_box(box: tuple[float, float, float, float], width: int, height: int) -> tuple[int, int, int, int]:
    x0 = max(0, int(np.floor(box[0])))
    y0 = max(0, int(np.floor(box[1])))
    x1 = min(width, int(np.ceil(box[2])))
    y1 = min(height, int(np.ceil(box[3])))
    return x0, y0, max(x0 + 1, x1), max(y0 + 1, y1)


def person_problem(rgb: np.ndarray, box: tuple[float, float, float, float]) -> tuple[str, str] | None:
    """Return (error_code, sentence) when this person's crop cannot be reconstructed."""
    height, width = rgb.shape[:2]
    x0, y0, x1, y1 = crop_box(box, width, height)
    if (y1 - y0) < MIN_PERSON_HEIGHT:
        return (
            "person_too_small",
            f"the person is {y1 - y0} px tall in the photo; at least {MIN_PERSON_HEIGHT} px is needed. Move closer or send a higher resolution photo.",
        )
    sharpness = laplacian_variance(rgb[y0:y1, x0:x1])
    if sharpness < MIN_SHARPNESS:
        return (
            "image_too_blurry",
            f"the person is too blurred to reconstruct (sharpness {sharpness:.1f}, minimum {MIN_SHARPNESS:.0f}). Send a sharper photo.",
        )
    return None
