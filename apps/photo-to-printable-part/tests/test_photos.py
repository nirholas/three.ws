from __future__ import annotations

import io
from pathlib import Path

import pytest
from PIL import Image

from photo_to_part.photos import MAX_PHOTOS, PhotoError, load_photo, load_photo_bytes, load_photos


def jpeg_with_gps(size: tuple[int, int] = (800, 600), orientation: int = 1) -> bytes:
    image = Image.new("RGB", size, (120, 140, 160))
    exif = Image.Exif()
    exif[0x0112] = orientation  # Orientation
    exif[0x010F] = "PhoneMaker"  # Make
    gps = exif.get_ifd(0x8825)
    gps[1] = "N"
    gps[2] = (37.0, 46.0, 30.0)
    gps[3] = "W"
    gps[4] = (122.0, 25.0, 9.0)
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", exif=exif)
    return buffer.getvalue()


def test_exif_and_gps_are_removed() -> None:
    raw = jpeg_with_gps()
    with Image.open(io.BytesIO(raw)) as original:
        assert original.getexif().get_ifd(0x8825)  # the input really has GPS
    photo = load_photo_bytes(raw, 1)
    assert b"Exif" not in photo.jpeg and b"PhoneMaker" not in photo.jpeg
    with Image.open(io.BytesIO(photo.jpeg)) as clean:
        assert not clean.getexif()
        assert "exif" not in clean.info


def test_orientation_is_applied_before_stripping() -> None:
    photo = load_photo_bytes(jpeg_with_gps((800, 600), orientation=6), 1)  # rotate 90
    assert (photo.width, photo.height) == (600, 800)


def test_large_photos_are_shrunk() -> None:
    photo = load_photo_bytes(jpeg_with_gps((4000, 3000)), 2)
    assert max(photo.width, photo.height) == 1536
    assert photo.name == "photo-2.jpg"


def test_decompression_bomb_is_refused_before_decoding() -> None:
    bomb = io.BytesIO()
    Image.new("1", (12000, 12000)).save(bomb, "PNG")  # 144 MP, a few hundred KB on disk
    assert len(bomb.getvalue()) < 2_000_000
    with pytest.raises(PhotoError, match="pixels"):
        load_photo_bytes(bomb.getvalue(), 1)


def test_not_an_image() -> None:
    with pytest.raises(PhotoError, match="could not be read"):
        load_photo_bytes(b"#!/bin/sh\necho hi\n", 1)


def test_other_formats_are_refused() -> None:
    gif = io.BytesIO()
    Image.new("RGB", (200, 200)).save(gif, "GIF")
    with pytest.raises(PhotoError, match="GIF"):
        load_photo_bytes(gif.getvalue(), 1)


def test_too_small() -> None:
    with pytest.raises(PhotoError, match="too small"):
        load_photo_bytes(jpeg_with_gps((40, 300)), 1)


def test_too_big_a_file(tmp_path: Path) -> None:
    path = tmp_path / "huge.jpg"
    with path.open("wb") as handle:
        handle.truncate(26 * 1024 * 1024)
    with pytest.raises(PhotoError, match="MB"):
        load_photo(path, 1)


def test_photo_count(tmp_path: Path) -> None:
    path = tmp_path / "a.jpg"
    path.write_bytes(jpeg_with_gps())
    with pytest.raises(PhotoError, match="at least one"):
        load_photos([])
    with pytest.raises(PhotoError, match=f"at most {MAX_PHOTOS}"):
        load_photos([path] * (MAX_PHOTOS + 1))
    assert len(load_photos([path] * MAX_PHOTOS)) == MAX_PHOTOS
