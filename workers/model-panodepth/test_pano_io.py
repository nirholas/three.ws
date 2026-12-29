"""Decoding photos from strangers: python -m pytest test_pano_io.py"""

import io
import struct

import numpy as np
import OpenEXR
import pytest
from PIL import Image

import pano_io
from worker_security import UnsupportedImageError


def exr(channels, header=None) -> bytes:
    buf = io.BytesIO()
    base = {"type": OpenEXR.scanlineimage, "compression": OpenEXR.ZIP_COMPRESSION}
    OpenEXR.File({**base, **(header or {})}, channels).write(buf)
    return buf.getvalue()


def picture(fmt: str, size=(1024, 512), **save) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, (120, 130, 140)).save(buf, fmt, **save)
    return buf.getvalue()


def with_data_window(data: bytes, width: int, height: int) -> bytes:
    tag = b"dataWindow\0box2i\0"
    at = data.index(tag) + len(tag) + 4
    return data[:at] + struct.pack("<4i", 0, 0, width - 1, height - 1) + data[at + 16:]


def with_tile_size(data: bytes, width: int, height: int) -> bytes:
    tag = b"tiles\0tiledesc\0"
    at = data.index(tag) + len(tag) + 4
    return data[:at] + struct.pack("<2I", width, height) + data[at + 8:]


@pytest.fixture
def no_exr_decode(monkeypatch):
    """Fails the test if anything past the header is read."""
    real = pano_io._open_exr

    def guarded(data, **options):
        assert options.get("header_only"), "pixels were decoded before the header was checked"
        return real(data, **options)

    monkeypatch.setattr(pano_io, "_open_exr", guarded)


def test_aspect_and_size_limits():
    pano_io.check_equirect(4096, 2048)
    for size in ((4000, 3000), (512, 256), (20000, 10000), (10, 0)):
        with pytest.raises(pano_io.NotEquirectError):
            pano_io.check_equirect(*size)


@pytest.mark.parametrize("fmt", ["JPEG", "PNG"])
def test_jpeg_and_png(fmt):
    photo = pano_io.decode_photo(picture(fmt))
    assert photo.rgb.shape == (512, 1024, 3) and photo.rgb.dtype == np.uint8
    assert np.abs(photo.rgb[0, 0].astype(int) - (120, 130, 140)).max() <= 2


def test_16_bit_grey_png_keeps_its_tones():
    grey = np.tile(np.linspace(0, 65535, 1024).astype(np.uint16), (512, 1))
    buf = io.BytesIO()
    Image.fromarray(grey).save(buf, "PNG")
    rgb = pano_io.decode_photo(buf.getvalue()).rgb
    assert (rgb == (grey >> 8)[..., None]).all()


def test_camera_name_comes_from_exif():
    exif = Image.Exif()
    exif[pano_io.EXIF_MAKE] = "Acme\0"
    exif[pano_io.EXIF_MODEL] = "Sphere 1"
    photo = pano_io.decode_photo(picture("JPEG", exif=exif))
    assert (photo.camera_make, photo.camera_model) == ("Acme", "Sphere 1")


@pytest.mark.parametrize("data", [b"", b"hello", b"GIF89a" + b"\0" * 50, b"\xff\xd8\xff" + b"\0" * 50, b"\x76\x2f\x31\x01junk"])
def test_other_bytes_are_refused(data):
    with pytest.raises(UnsupportedImageError):
        pano_io.decode_photo(data)


def test_exr_colour_keeps_channel_order_and_exposure():
    rgb = np.zeros((512, 1024, 3), dtype=np.float32)
    rgb[:] = (0.4, 0.2, 0.1)
    photo = pano_io.decode_photo(exr({"RGB": rgb}))
    r, g, b = (int(x) for x in photo.rgb[100, 100])
    assert photo.rgb.shape == (512, 1024, 3)
    assert r > g > b > 0


def test_exr_with_only_luminance():
    photo = pano_io.decode_photo(exr({"Y": np.full((512, 1024), 7.0, dtype=np.float16)}))
    # The median lands on 18 percent grey, rolled off to 0.18 / 1.18, in sRGB.
    assert photo.rgb.min() == photo.rgb.max() == 109


def test_infinite_highlights_stay_bright():
    linear = np.full((300, 600, 3), 0.5, dtype=np.float32)
    linear[290, 5] = np.inf
    linear[291, 5] = np.nan
    out = pano_io.tone_map_linear(linear)
    assert (out[290, 5] >= 254).all() and (out[291, 5] == 0).all()
    assert (out[0] == out[299]).all()


def test_exr_size_is_checked_before_decoding(no_exr_decode):
    small = exr({"Y": np.zeros((8, 16), dtype=np.float32)})
    for width, height in ((60000, 30000), (1024, 100_000_000), (4000, 3000)):
        with pytest.raises(pano_io.NotEquirectError):
            pano_io.decode_photo(with_data_window(small, width, height))


def test_exr_with_many_channels_is_refused_before_decoding(no_exr_decode):
    many = exr({f"c{i}": np.zeros((8, 16), dtype=np.float32) for i in range(5)})
    with pytest.raises(UnsupportedImageError, match="too many channels"):
        pano_io.decode_photo(with_data_window(many, 16384, 8192))


def tiled_exr(channels: int) -> bytes:
    plane = np.full((512, 1024), 0.5, dtype=np.float32)
    names = ["R", "G", "B"] + [f"c{i}" for i in range(channels - 3)]
    return exr({n: plane for n in names}, {"type": OpenEXR.tiledimage, "tiles": OpenEXR.TileDescription()})


def test_tiled_exr():
    assert pano_io.decode_photo(tiled_exr(3)).rgb.shape == (512, 1024, 3)


@pytest.mark.parametrize("channels,width,height", [
    (4, 1_000_000, 1_000_000),
    (4, 100_000_000, 1),
    (4, 1, 100_000_000),
    (64, 16384, 16384),  # each side is a size a picture may have
])
def test_exr_tile_size_is_checked_before_decoding(no_exr_decode, channels, width, height):
    with pytest.raises(UnsupportedImageError, match="tiles are too large"):
        pano_io.decode_photo(with_tile_size(tiled_exr(channels), width, height))


def test_exr_with_several_parts_is_refused(no_exr_decode):
    plane = np.zeros((512, 1024), dtype=np.float32)
    parts = [OpenEXR.Part({"type": OpenEXR.scanlineimage}, {"Y": plane}, n) for n in ("a", "b")]
    buf = io.BytesIO()
    OpenEXR.File(parts).write(buf)
    with pytest.raises(UnsupportedImageError, match="one part"):
        pano_io.decode_photo(buf.getvalue())


def test_exr_that_is_cut_short_or_has_no_colour_is_refused():
    noise = np.random.default_rng(1).random((512, 1024), dtype=np.float32)
    whole = exr({"Y": noise})
    for data in (whole[: len(whole) // 2], whole[:400], exr({"Z": noise}), exr({"R": noise})):
        with pytest.raises(UnsupportedImageError):
            pano_io.decode_photo(data)


def test_texture_keeps_its_colours():
    red = np.full((64, 128, 3), (200, 40, 20), dtype=np.uint8)
    jpeg, _, _ = pano_io.encode_texture(red)
    assert np.abs(np.asarray(Image.open(io.BytesIO(jpeg))).astype(int) - red).max() <= 4


def test_texture_is_capped():
    jpeg, width, height = pano_io.encode_texture(np.zeros((64, 128, 3), dtype=np.uint8), max_width=32)
    assert (width, height) == (32, 16) and Image.open(io.BytesIO(jpeg)).size == (32, 16)
