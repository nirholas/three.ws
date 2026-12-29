"""Decode a caller's equirectangular photo: sniff, decode, validate, describe.

Only three containers are accepted, identified by their magic bytes rather
than by the URL or a Content-Type header: JPEG, PNG and OpenEXR. JPEG and PNG
go through ``open_caller_image`` (format allowlist, decompression bomb guard);
EXR is tone-mapped to 8-bit sRGB, because the model and the texture both want
display-referred colour. EXR files are read with the OpenEXR project's own
library: the copy inside OpenCV is version 2.3 from 2018, and OpenCV turns it
off by default for security reasons.
"""

from __future__ import annotations

import io
from dataclasses import dataclass
from typing import Optional

import cv2
import numpy as np
import OpenEXR
from PIL import Image

from worker_security import UnsupportedImageError, open_caller_image

MAGIC = {
    b"\xff\xd8\xff": "jpeg",
    b"\x89PNG\r\n\x1a\n": "png",
    b"\x76\x2f\x31\x01": "exr",
}
# An equirect is exactly 2:1; stitchers round odd sizes, so allow 2 percent.
ASPECT_TOLERANCE = 0.02
MIN_WIDTH = 1024
MAX_WIDTH = 16384
# Uncompressed size of an EXR's pixels: RGBA float at the largest accepted size.
# The channel count comes from the file, so the picture size alone is no limit.
MAX_EXR_BYTES = 4 * 4 * MAX_WIDTH * (MAX_WIDTH // 2)

EXIF_MAKE = 0x010F
EXIF_MODEL = 0x0110


class NotEquirectError(ValueError):
    """The image decoded but is not a 2:1 equirectangular panorama."""


@dataclass
class Photo:
    rgb: np.ndarray  # (H, W, 3) uint8, sRGB
    format: str  # jpeg | png | exr
    camera_make: Optional[str] = None
    camera_model: Optional[str] = None

    @property
    def width(self) -> int:
        return int(self.rgb.shape[1])

    @property
    def height(self) -> int:
        return int(self.rgb.shape[0])


def sniff(data: bytes) -> str:
    for magic, kind in MAGIC.items():
        if data.startswith(magic):
            return kind
    raise UnsupportedImageError("image must be an equirectangular JPEG, PNG or OpenEXR file")


def check_equirect(width: int, height: int) -> None:
    if height <= 0 or abs(width / height - 2.0) > 2.0 * ASPECT_TOLERANCE:
        raise NotEquirectError(
            f"image is {width}x{height}; an equirectangular 360 photo is 2:1 (for example 5760x2880)"
        )
    if width < MIN_WIDTH:
        raise NotEquirectError(f"image is {width} px wide; send at least {MIN_WIDTH} px")
    if width > MAX_WIDTH:
        raise NotEquirectError(f"image is {width} px wide; the largest accepted is {MAX_WIDTH} px")


def tone_map_linear(linear: np.ndarray) -> np.ndarray:
    """Scene-linear RGB float -> 8-bit sRGB. Exposure puts the median luminance
    at 18 percent grey, Reinhard rolls off the highlights (sun, lamps)."""
    def rows(y: int) -> np.ndarray:
        # Infinity is a clipped sun or lamp, so it stays bright.
        return np.clip(np.nan_to_num(np.asarray(linear[y:y + 256], dtype=np.float32), nan=0.0), 0.0, 1e6)

    # In strips: the intermediate copies of a 16K image would take many GB.
    height = linear.shape[0]
    lum = np.empty(linear.shape[:2], dtype=np.float32)
    for y in range(0, height, 256):
        rgb = rows(y)
        lum[y:y + 256] = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]
    positive = lum[lum > 0]
    exposure = 0.18 / max(float(np.median(positive)), 1e-6) if positive.size else 1.0
    del lum, positive

    out = np.empty(linear.shape, dtype=np.uint8)
    for y in range(0, height, 256):
        rgb = rows(y) * np.float32(exposure)
        rgb = rgb / (1.0 + rgb)
        srgb = np.where(rgb <= 0.0031308, 12.92 * rgb, 1.055 * np.power(rgb, 1.0 / 2.4) - 0.055)
        out[y:y + 256] = np.clip(srgb * 255.0 + 0.5, 0, 255).astype(np.uint8)
    return out


def _open_exr(data: bytes, **options) -> "OpenEXR.Part":
    try:
        parts = OpenEXR.File(io.BytesIO(data), **options).parts
    except Exception as exc:  # noqa: BLE001 - the library raises several types for hostile input
        raise UnsupportedImageError("image is not a decodable OpenEXR file") from exc
    if not parts:  # what the library returns for a file that is cut short
        raise UnsupportedImageError("the OpenEXR file is damaged or incomplete")
    if len(parts) > 1:
        raise UnsupportedImageError("an OpenEXR image must have exactly one part")
    return parts[0]


def _check_exr_header(data: bytes) -> None:
    """Refuse on what the header says, before any pixel is decompressed."""
    header = _open_exr(data, header_only=True).header
    if header.get("type") not in (OpenEXR.scanlineimage, OpenEXR.tiledimage):
        raise UnsupportedImageError("deep OpenEXR images are not supported")
    low, high = header["dataWindow"]
    width, height = (int(high[i]) - int(low[i]) + 1 for i in (0, 1))
    check_equirect(width, height)
    channels = len(header["channels"])
    if width * height * 4 * channels > MAX_EXR_BYTES:
        raise UnsupportedImageError("the OpenEXR image has too many channels for its size")
    tiles = header.get("tiles")
    # The decoder's buffers grow with the tile size, even when a tile is far larger than the picture.
    if tiles and max(width, tiles.xSize) * max(height, tiles.ySize) * 4 * channels > MAX_EXR_BYTES:
        raise UnsupportedImageError("the OpenEXR tiles are too large")


def _decode_exr(data: bytes) -> np.ndarray:
    _check_exr_header(data)
    channels = _open_exr(data, separate_channels=True).channels
    names = ("R", "G", "B") if "R" in channels else ("Y", "Y", "Y")
    planes = [channels[n].pixels if n in channels else None for n in names]
    if any(p is None or p.ndim != 2 or p.shape != planes[0].shape or not p.size for p in planes):
        raise UnsupportedImageError("an OpenEXR image needs R, G and B channels, or Y")
    return tone_map_linear(np.stack(planes, axis=-1))


def _exif_camera(img) -> tuple[Optional[str], Optional[str]]:
    try:
        exif = img.getexif()
    except Exception:  # noqa: BLE001 - a broken EXIF block must not fail the photo
        return None, None

    def clean(value) -> Optional[str]:
        if not isinstance(value, str):
            return None
        value = value.replace("\x00", "").strip()
        return value[:80] or None

    return clean(exif.get(EXIF_MAKE)), clean(exif.get(EXIF_MODEL))


def decode_photo(data: bytes) -> Photo:
    kind = sniff(data)
    if kind == "exr":
        rgb = _decode_exr(data)
        check_equirect(rgb.shape[1], rgb.shape[0])
        return Photo(rgb=rgb, format=kind)

    img = open_caller_image(data, formats=("JPEG",) if kind == "jpeg" else ("PNG",))
    check_equirect(*img.size)
    make, model = _exif_camera(img)
    if img.mode.startswith("I"):  # 16-bit grey, which convert() would clip to white
        img = Image.fromarray((np.asarray(img) >> 8).astype(np.uint8))
    rgb = np.asarray(img.convert("RGB"))
    return Photo(rgb=np.ascontiguousarray(rgb), format=kind, camera_make=make, camera_model=model)


def encode_texture(rgb: np.ndarray, max_width: int = 8192, quality: int = 90) -> tuple[bytes, int, int]:
    """JPEG texture for the shell, at most 8192x4096. A device that cannot hold
    that (WebGL2 only guarantees 2048) has to scale it down when it loads it."""
    h, w = rgb.shape[:2]
    if w > max_width:
        rgb = cv2.resize(rgb, (max_width, max_width // 2), interpolation=cv2.INTER_AREA)
        h, w = rgb.shape[:2]
    ok, buf = cv2.imencode(".jpg", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise RuntimeError("could not encode the texture")
    return buf.tobytes(), w, h
