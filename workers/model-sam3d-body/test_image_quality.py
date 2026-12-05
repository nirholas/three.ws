from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageFilter

from image_quality import (
    MIN_IMAGE_SIDE,
    MIN_PERSON_HEIGHT,
    MIN_SHARPNESS,
    image_problem,
    laplacian_variance,
    person_problem,
)

REPO_PHOTO = Path(__file__).resolve().parents[2] / "tests/fixtures/glasses-relocalize/pin-1p2m-centre.jpg"


def textured(width=640, height=800, seed=3):
    """Edge-rich frame (smoothed noise with hard shapes), a stand-in subject for gate arithmetic."""
    rng = np.random.default_rng(seed)
    base = rng.integers(0, 255, (height // 4, width // 4, 3), dtype=np.uint8)
    img = Image.fromarray(base).resize((width, height), Image.NEAREST)
    return np.asarray(img)


def blurred(rgb, sigma):
    return np.asarray(Image.fromarray(rgb).filter(ImageFilter.GaussianBlur(sigma)))


def test_blur_lowers_the_metric_monotonically():
    sharp = textured()
    values = [laplacian_variance(sharp)] + [laplacian_variance(blurred(sharp, s)) for s in (1.5, 3, 6)]
    assert values == sorted(values, reverse=True)
    assert values[0] > MIN_SHARPNESS * 10 and values[-1] < MIN_SHARPNESS


def test_sharp_person_passes_and_smeared_person_is_refused_with_a_code():
    sharp = textured()
    box = (50.0, 20.0, 600.0, 780.0)
    assert person_problem(sharp, box) is None
    code, sentence = person_problem(blurred(sharp, 8), box)
    assert code == "image_too_blurry" and "sharper photo" in sentence


def test_small_person_and_small_frame_are_refused_with_codes():
    sharp = textured()
    code, sentence = person_problem(sharp, (10.0, 10.0, 300.0, 10.0 + MIN_PERSON_HEIGHT - 20))
    assert code == "person_too_small" and str(MIN_PERSON_HEIGHT) in sentence
    tiny = sharp[: MIN_IMAGE_SIDE - 1, : MIN_IMAGE_SIDE - 1]
    assert image_problem(tiny)[0] == "image_too_small"
    assert image_problem(sharp) is None


def test_metric_never_upscales_a_small_crop():
    small = textured(width=96, height=120)
    assert laplacian_variance(small) > MIN_SHARPNESS


@pytest.mark.skipif(not REPO_PHOTO.is_file(), reason="repo photo fixtures are not in the build image")
def test_real_repo_photo_is_sharp_and_its_blur_is_not():
    photo = np.asarray(Image.open(REPO_PHOTO).convert("RGB"))
    assert laplacian_variance(photo) > 4 * MIN_SHARPNESS
    assert laplacian_variance(blurred(photo, 6)) < MIN_SHARPNESS
