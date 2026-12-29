"""The Marigold to DSINE axis conversion, checked on a computed sphere.

What matters: after AniGen's own estimate_normal (negate x, map [-1, 1] to
[0, 1]) the map is what DSINE would have given. The last test uses torch and
AniGen's real function, so it runs only inside the image.
"""

import numpy as np
import pytest

from normal_estimator import MarigoldNormalPredictor, to_dsine_frame


def anigen_postprocess(pred):
    """What anigen/utils/image_utils.py does with infer_pil's result."""
    pred = pred.copy()
    pred[:, 0] = -pred[:, 0]
    return (pred + 1) / 2


def sphere(n=33):
    """Normals of a sphere seen from the front, in Marigold's axes. Row 0 is
    the top of the picture."""
    ys, xs = np.mgrid[0:n, 0:n]
    half = (n - 1) / 2
    x, y = (xs - half) / half, -(ys - half) / half
    v = np.stack([x, y, np.sqrt(np.clip(1 - x * x - y * y, 0, 1))])
    return (v / np.linalg.norm(v, axis=0, keepdims=True))[None].astype(np.float32)


def test_normals_point_along_the_view_ray():
    """DSINE guarantees this, with rays in x right, y down, z forward."""
    marigold = sphere()
    dsine = to_dsine_frame(marigold)[0]
    outward = marigold[0] * np.array([1, -1, -1])[:, None, None]  # the same normals in OpenCV axes
    np.testing.assert_allclose(dsine, -outward, atol=1e-6)
    ys, xs = np.mgrid[0:33, 0:33]
    ray = np.stack([(xs - 16.5) * 0.01, (ys - 16.5) * 0.01, np.ones((33, 33))])
    assert ((dsine * ray).sum(0)[marigold[0, 2] > 0.2] > 0).all()


def test_anigen_sees_the_usual_normal_map():
    marigold = sphere()
    out = anigen_postprocess(to_dsine_frame(marigold))
    np.testing.assert_allclose(out, (marigold + 1) / 2, atol=1e-6)
    np.testing.assert_allclose(out[0, :, 16, 16], [0.5, 0.5, 1.0], atol=1e-6)
    assert out[0, 0, 16, -1] > 0.9 and out[0, 0, 16, 0] < 0.1  # red grows to the right
    assert out[0, 1, 0, 16] > 0.9 and out[0, 1, -1, 16] < 0.1  # green grows upward


def test_the_input_is_not_changed():
    marigold = sphere(5)
    before = marigold.copy()
    to_dsine_frame(marigold)
    np.testing.assert_array_equal(marigold, before)


def test_the_predictor_with_torch():
    torch = pytest.importorskip("torch", reason="torch is only in the image")
    normals = torch.from_numpy(sphere(8))
    calls = []

    class FakePipe:
        def __call__(self, image, **options):
            calls.append((image, options))
            return type("Out", (), {"prediction": normals.half()})()

    predictor = MarigoldNormalPredictor(FakePipe(), "cpu")
    out = predictor.infer_pil("IMAGE")
    image, options = calls[0]
    assert image == "IMAGE" and options["output_type"] == "pt" and options["match_input_resolution"] is True
    assert options["generator"] is not None
    assert out.dtype == torch.float32 and out.shape == (1, 3, 8, 8)

    try:
        from anigen.utils import image_utils
    except (ImportError, OSError, RuntimeError) as exc:  # no AniGen, or no NVIDIA driver
        pytest.skip(f"AniGen's own function could not be tried: {exc}")
    seen = image_utils.estimate_normal(None, predictor, "cpu")
    assert torch.allclose(seen, (normals + 1) / 2, atol=2e-3)
