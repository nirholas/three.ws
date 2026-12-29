"""pipeline.py: reading pictures, and what is taken from an AniGen run."""

import io

import pytest
from PIL import Image

import pipeline
from worker_security import UnsupportedImageError


def encoded(image, fmt="PNG", **options) -> bytes:
    buf = io.BytesIO()
    image.save(buf, format=fmt, **options)
    return buf.getvalue()


def test_transparency_is_kept():
    """AniGen uses the alpha channel as the cutout."""
    image = Image.new("RGBA", (40, 40), (0, 0, 0, 0))
    image.paste((255, 0, 0, 255), (10, 10, 30, 30))
    out = pipeline.prepare_image(encoded(image))
    assert out.mode == "RGBA"
    assert out.getpixel((0, 0))[3] == 0 and out.getpixel((20, 20)) == (255, 0, 0, 255)


def test_a_palette_png_with_transparency_keeps_it():
    image = Image.new("P", (8, 8), 0)
    image.putpalette([0, 0, 0, 255, 0, 0])
    image.putpixel((4, 4), 1)
    out = pipeline.prepare_image(encoded(image, transparency=0))
    assert out.mode == "RGBA" and out.getpixel((0, 0))[3] == 0 and out.getpixel((4, 4))[3] == 255


def test_an_opaque_picture_becomes_rgb():
    assert pipeline.prepare_image(encoded(Image.new("L", (8, 8)))).mode == "RGB"


def test_a_phone_photo_is_turned_upright():
    image = Image.new("RGB", (40, 20), (0, 0, 255))
    exif = Image.Exif()
    exif[0x0112] = 6  # turn 90 degrees clockwise to view
    out = pipeline.prepare_image(encoded(image, "JPEG", exif=exif))
    assert out.size == (20, 40)
    assert out.getexif().get(0x0112, 1) == 1


def ramp_16_bit(size=256):
    ramp = Image.new("I;16", (size, 8))
    for x in range(size):
        for y in range(8):
            ramp.putpixel((x, y), x * 257)
    return ramp


def test_a_16_bit_grey_png_is_scaled_not_clipped():
    data = encoded(ramp_16_bit())
    assert Image.open(io.BytesIO(data)).mode == "I;16"
    out = pipeline.prepare_image(data)
    assert out.mode == "RGB"
    assert [out.getpixel((x, 0)) for x in range(256)] == [(x, x, x) for x in range(256)]


def test_a_16_bit_grey_png_keeps_its_transparent_colour():
    out = pipeline.prepare_image(encoded(ramp_16_bit(), transparency=100 * 257))
    assert out.mode == "RGBA"
    assert [x for x in range(256) if out.getpixel((x, 0))[3] == 0] == [100]
    assert out.getpixel((200, 0)) == (200, 200, 200, 255)


@pytest.mark.parametrize("size", [(2048, 7), (7, 2048), (4096, 13), (7, 7)])
def test_a_very_thin_or_small_picture_is_refused(size):
    with pytest.raises(UnsupportedImageError, match="too narrow"):
        pipeline.prepare_image(encoded(Image.new("RGB", size)))


def test_a_narrow_but_usable_picture_is_accepted():
    assert pipeline.prepare_image(encoded(Image.new("RGB", (2048, 8)))).size == (2048, 8)


def test_a_fully_transparent_picture_is_refused():
    with pytest.raises(UnsupportedImageError, match="fully transparent"):
        pipeline.prepare_image(encoded(Image.new("RGBA", (40, 40), (255, 0, 0, 0))))


def test_a_large_picture_is_made_smaller():
    out = pipeline.prepare_image(encoded(Image.new("RGB", (4096, 1024))))
    assert out.size == (2048, 512)


def test_too_many_pixels_are_refused_before_decoding(monkeypatch):
    monkeypatch.setattr(pipeline, "open_caller_image", lambda data: pytest.fail("decoded"))
    with pytest.raises(UnsupportedImageError, match="megapixels"):
        pipeline.prepare_image(encoded(Image.new("1", (10_000, 5_001))))


@pytest.mark.parametrize("data", [
    b"",
    b"not a picture",
    encoded(Image.new("RGB", (8, 8)), "GIF"),
    encoded(Image.new("RGB", (8, 8)), "TIFF"),
    encoded(Image.effect_noise((64, 64), 50))[:300],
])
def test_other_formats_and_broken_files_are_refused(data):
    with pytest.raises(UnsupportedImageError):
        pipeline.prepare_image(data)


class FakeAniGen:
    def __init__(self, joints, write=True):
        self.joints, self.write, self.options = joints, write, None

    def run(self, image, **options):
        self.options = options
        if self.write:
            with open(options["output_glb"], "wb") as handle:
                handle.write(b"glTF")
        return {"joints": self.joints}


def run(monkeypatch, tmp_path, fake):
    monkeypatch.setattr(pipeline, "load_pipeline", lambda: fake)
    return pipeline.run_anigen(Image.new("RGB", (8, 8)), tmp_path / "out.glb", seed=7)


def test_the_joint_count_comes_from_anigen(monkeypatch, tmp_path):
    fake = FakeAniGen([[0, 0, 0]] * 5)
    assert run(monkeypatch, tmp_path, fake) == 5
    # Anything else needs nvdiffrast, which is not installed.
    assert fake.options["texture_size"] == 0 and fake.options["fill_holes"] is False
    assert fake.options["seed"] == 7


@pytest.mark.parametrize("fake", [FakeAniGen(None), FakeAniGen([]), FakeAniGen([[0, 0, 0]], write=False)])
def test_no_skeleton_or_no_file_is_an_error(monkeypatch, tmp_path, fake):
    with pytest.raises(pipeline.GenerationError):
        run(monkeypatch, tmp_path, fake)
