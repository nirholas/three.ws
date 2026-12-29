"""Load photos safely and strip everything but the pixels.

Phone photos carry EXIF metadata, often including GPS coordinates. Each photo
is decoded with a pixel cap (so a small file cannot expand into gigabytes),
turned upright from its EXIF orientation, shrunk, and re-encoded as a fresh
JPEG with no metadata. Only that copy is sent to the API or written to the
output folder.
"""

from __future__ import annotations

import io
import warnings
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageOps

MAX_PHOTOS = 4
MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_PIXELS = 40_000_000  # about 7700 x 5200; Pillow's own bomb check is 89 MP
MIN_SIDE = 64
MAX_SIDE = 1536  # long side sent to the model
JPEG_QUALITY = 90


class PhotoError(ValueError):
    pass


@dataclass(frozen=True)
class Photo:
    name: str  # photo-1.jpg, ...
    jpeg: bytes
    width: int
    height: int


def load_photo(path: Path, index: int) -> Photo:
    """Decode, bound, orient, shrink and re-encode one photo."""
    try:
        size = path.stat().st_size
    except OSError as error:
        raise PhotoError(f"cannot read {path}: {error.strerror}") from error
    if size > MAX_FILE_BYTES:
        raise PhotoError(
            f"{path.name} is {size / 1e6:.0f} MB; the limit is {MAX_FILE_BYTES / 1e6:.0f} MB"
        )
    if not path.is_file():
        raise PhotoError(f"{path} is not a regular file")
    with path.open("rb") as handle:
        data = handle.read(MAX_FILE_BYTES + 1)
    return load_photo_bytes(data, index, label=path.name)


def load_photo_bytes(data: bytes, index: int, label: str = "photo") -> Photo:
    if len(data) > MAX_FILE_BYTES:
        raise PhotoError(f"{label} is larger than {MAX_FILE_BYTES / 1e6:.0f} MB")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as probe:
                width, height = probe.size
                if width * height > MAX_PIXELS:
                    raise PhotoError(
                        f"{label} is {width} x {height} pixels; "
                        f"the limit is {MAX_PIXELS / 1e6:.0f} MP"
                    )
                if probe.format not in {"JPEG", "PNG", "WEBP", "MPO", "HEIF"}:
                    raise PhotoError(f"{label} is {probe.format}; use a JPEG, PNG or WebP photo")
                probe.load()
                image = ImageOps.exif_transpose(probe)
                image = image.convert("RGB")  # drops alpha, palettes and all metadata
    except PhotoError:
        raise
    except (OSError, Image.DecompressionBombWarning, Image.DecompressionBombError) as error:
        raise PhotoError(f"{label} could not be read as an image: {error}") from error
    if min(image.size) < MIN_SIDE:
        raise PhotoError(f"{label} is too small; the short side must be at least {MIN_SIDE} px")
    image.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
    clean = Image.new("RGB", image.size)
    clean.paste(image)  # a new image object carries no info dict, so nothing else is written
    buffer = io.BytesIO()
    clean.save(buffer, "JPEG", quality=JPEG_QUALITY, optimize=True)
    return Photo(f"photo-{index}.jpg", buffer.getvalue(), clean.width, clean.height)


def load_photos(paths: list[Path]) -> list[Photo]:
    if not paths:
        raise PhotoError("give at least one photo of the part")
    if len(paths) > MAX_PHOTOS:
        raise PhotoError(f"give at most {MAX_PHOTOS} photos of the same part")
    return [load_photo(path, i + 1) for i, path in enumerate(paths)]
