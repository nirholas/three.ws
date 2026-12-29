"""Masks and blending."""

import io

import numpy as np
import pytest
from PIL import Image

import region_edit
from fixtures import png_bytes, textured_quad
from glb_region import read_glb
from inputs import InputError
from test_glb_region import base_image


def left_half_mask(size=256):
    mask = Image.new("L", (size, size), 0)
    mask.paste(255, (0, 0, size // 2, size))
    buf = io.BytesIO()
    mask.save(buf, "PNG")
    return buf.getvalue()


def test_only_the_masked_part_changes():
    seen = {}

    def inpaint(image, mask, prompt):
        seen.update(image=image, mask=mask, prompt=prompt)
        return Image.new("RGB", image.size, (255, 0, 0))

    glb, info = region_edit.repaint_region(textured_quad(size=512), left_half_mask(), "red paint", "#f00", 512, 4, inpaint)
    assert seen["image"].size == seen["mask"].size == (1024, 1024)
    assert seen["prompt"] == "red paint, predominantly #f00 colour"
    # The colour primes the region and nothing else.
    assert seen["image"].getpixel((100, 500)) == (255, 0, 0) and seen["image"].getpixel((900, 500)) == (0, 0, 255)

    atlas = np.asarray(base_image(*read_glb(glb), info["material"]))
    assert atlas.shape == (512, 512, 3)
    assert (atlas[:, :200] == (255, 0, 0)).all()
    assert (atlas[:, 300:] == (0, 0, 255)).all()  # exactly the old pixels


def png(img):
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


@pytest.mark.parametrize("side", [1, 20, 300])
@pytest.mark.parametrize("feather", [4, 24, 128])
def test_white_is_repainted_however_small_and_the_edge_is_as_wide_as_asked(side, feather):
    mask = Image.new("L", (1024, 1024), 0)
    mask.paste(255, (400, 400, 400 + side, 400 + side))
    alpha = np.asarray(region_edit.build_masks(png(mask), (1024, 1024), feather)[1]).astype(int)
    assert alpha[400:400 + side, 400:400 + side].min() >= (225 if side == 1 else 240)
    row = alpha[400 + side // 2, 400 + side:]
    assert (np.diff(row) <= 0).all() and row[feather // 2 - 1] > 60 and row[feather + 1] < 20
    assert row[2 * feather + 8:].max() == 0


def test_what_is_transparent_in_a_mask_is_not_white():
    mask = Image.new("RGBA", (64, 64), (255, 255, 255, 0))
    mask.paste((255, 255, 255, 255), (0, 0, 32, 64))
    white = np.asarray(region_edit.build_masks(png(mask), (64, 64), 1)[0]) > 0
    assert white[:, :32].all() and not white[:, 34:].any()


def test_dark_grey_in_a_16_bit_mask_is_not_white():
    mask = np.full((64, 64), 2000, dtype=np.uint16)
    mask[:, :32] = 65535
    white = np.asarray(region_edit.build_masks(png(Image.fromarray(mask)), (64, 64), 1)[0]) > 0
    assert white[:, :32].all() and not white[:, 34:].any()


def test_an_empty_mask_is_refused_before_painting():
    def inpaint(*_):
        raise AssertionError("must not run")

    with pytest.raises(InputError, match="empty"):
        region_edit.repaint_region(textured_quad(), png_bytes(64, (0, 0, 0)), "x", None, 512, 4, inpaint)


@pytest.mark.parametrize("text,expected", [
    ("#b02020", (176, 32, 32)), ("b02020", (176, 32, 32)), ("#f00", (255, 0, 0)),
    ("", None), (None, None), ("#12", None), ("#zzzzzz", None)])
def test_colours(text, expected):
    assert region_edit.parse_hex_color(text) == expected
