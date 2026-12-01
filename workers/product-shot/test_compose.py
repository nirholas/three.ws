import io

import numpy as np
import pytest
from PIL import Image

import compose

W, H = 640, 512


def _png(arr, mode):
    buf = io.BytesIO()
    Image.fromarray(arr, mode).save(buf, format="PNG")
    return buf.getvalue()


def _product():
    """A shaded disc standing on a floor: real gradients, a soft anti-aliased edge."""
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    cx, cy, r = W / 2, H * 0.55, 110.0
    d = np.hypot(xx - cx, yy - cy)
    alpha = np.clip((r - d) / 1.5 + 0.5, 0, 1)
    shade = np.clip(1.0 - d / r * 0.6, 0, 1) * (0.75 + 0.25 * (((xx // 6) + (yy // 6)) % 2))
    rgb = np.stack([200 * shade, 90 * shade + 30, 60 * shade + 40], axis=-1)
    rgba = np.dstack([rgb, alpha * 255]).astype(np.uint8)
    depth = np.clip(0.35 + 0.55 * (yy / H), 0, 1)
    depth[alpha > 0.5] = 0.8
    return rgba, depth.astype(np.float32)


def _scene():
    rgba, depth = _product()
    rng = np.random.default_rng(3)
    gen = np.clip(rng.normal(150, 30, (H, W, 3)), 0, 255).astype(np.uint8)
    return rgba, depth, gen


def test_decode_passes_roundtrip():
    rgba, depth, _ = _scene()
    b, d, e = compose.decode_passes(
        _png(rgba, "RGBA"), _png((depth * 255).astype(np.uint8), "L"), _png(rgba[..., :3], "RGB")
    )
    assert b.shape == (H, W, 4) and d.shape == (H, W) and e.shape == (H, W, 3)
    assert 0.0 <= d.min() and d.max() <= 1.0


def test_decode_passes_rejects_mismatched_sizes():
    rgba, depth, _ = _scene()
    small = np.zeros((256, 320), np.uint8)
    with pytest.raises(compose.ComposeError, match="share one size"):
        compose.decode_passes(_png(rgba, "RGBA"), _png(small, "L"), _png(rgba[..., :3], "RGB"))


def test_decode_passes_rejects_empty_product():
    rgba, depth, _ = _scene()
    rgba[..., 3] = 0
    with pytest.raises(compose.ComposeError, match="no product"):
        compose.decode_passes(_png(rgba, "RGBA"), _png((depth * 255).astype(np.uint8), "L"), _png(rgba[..., :3], "RGB"))


def test_decode_passes_rejects_garbage_bytes():
    with pytest.raises(compose.ComposeError, match="readable"):
        compose.decode_passes(b"not an image", b"x", b"y")


def test_decode_passes_rejects_non_multiple_of_8():
    rgba = np.zeros((513, 640, 4), np.uint8)
    rgba[100:300, 100:300] = 255
    with pytest.raises(compose.ComposeError, match="multiple of 8"):
        compose.decode_passes(_png(rgba, "RGBA"), _png(rgba[..., 0], "L"), _png(rgba[..., :3], "RGB"))


def test_conditioning_images_shapes_and_edges():
    rgba, depth, _ = _scene()
    scene = np.full((H, W, 3), 90, np.uint8)
    scene[150:400, 200:450] = 220
    depth_img, edge_img = compose.conditioning_images(depth, scene)
    assert depth_img.size == (W, H) and edge_img.size == (W, H)
    edges = np.asarray(edge_img)[..., 0]
    assert set(np.unique(edges)) <= {0, 255}
    assert edges.sum() > 0


def test_hero_lock_keeps_product_pixels_exact():
    rgba, depth, gen = _scene()
    out = compose.hero_lock(gen, rgba, depth)
    mask = compose.product_mask(rgba)
    assert np.array_equal(out[mask], rgba[..., :3][mask])


def test_hero_lock_only_darkens_outside_the_mask_with_a_shadow():
    rgba, depth, gen = _scene()
    out = compose.hero_lock(gen, rgba, depth)
    mask = compose.product_mask(rgba)
    ring = ~mask & (rgba[..., 3] == 0)
    assert (out[ring].astype(int) <= gen[ring].astype(int) + 1).all()
    below = out[int(H * 0.55) + 100 : int(H * 0.55) + 130, int(W / 2) - 40 : int(W / 2) + 40].mean()
    far = out[5:30, 5:60].mean()
    assert below < gen[int(H * 0.55) + 100 : int(H * 0.55) + 130].mean()
    assert abs(far - gen[5:30, 5:60].mean()) < 1.0


def test_shadow_ignores_far_background():
    rgba, depth, gen = _scene()
    depth_far = np.zeros_like(depth)
    depth_far[compose.product_mask(rgba)] = 0.8
    out = compose.hero_lock(gen, rgba, depth_far)
    assert (out[~compose.product_mask(rgba) & (rgba[..., 3] == 0)] == gen[~compose.product_mask(rgba) & (rgba[..., 3] == 0)]).mean() > 0.97


def test_measure_fidelity_is_one_for_a_locked_shot():
    rgba, depth, gen = _scene()
    out = compose.hero_lock(gen, rgba, depth)
    png = compose.encode_png(out)
    assert compose.measure_fidelity(compose.decode_rgb(png), rgba) >= 0.9999


def test_measure_fidelity_catches_a_colour_grade_on_the_product():
    rgba, depth, gen = _scene()
    out = compose.hero_lock(gen, rgba, depth).astype(np.float32)
    mask = compose.product_mask(rgba)
    out[mask] = np.clip(out[mask] * 0.7 + 40, 0, 255)
    assert compose.measure_fidelity(out.astype(np.uint8), rgba) < compose.FIDELITY_THRESHOLD


def test_measure_fidelity_catches_a_resize_blur():
    import cv2

    rgba, depth, gen = _scene()
    out = compose.hero_lock(gen, rgba, depth)
    soft = cv2.GaussianBlur(out, (0, 0), 1.6)
    assert compose.measure_fidelity(soft, rgba) < compose.FIDELITY_THRESHOLD


def test_hero_lock_resizes_a_generated_image_of_another_size():
    rgba, depth, gen = _scene()
    import cv2

    other = cv2.resize(gen, (W // 2, H // 2))
    out = compose.hero_lock(other, rgba, depth)
    assert out.shape == (H, W, 3)


def test_copy_line_never_touches_product_pixels():
    rgba, depth, gen = _scene()
    locked = compose.hero_lock(gen, rgba, depth)
    out = compose.overlay_copy_line(locked, rgba, "Fresh drop. Free shipping this week.")
    mask = compose.product_mask(rgba)
    assert np.array_equal(out[mask], locked[mask])
    assert not np.array_equal(out, locked)
    assert compose.measure_fidelity(compose.decode_rgb(compose.encode_png(out)), rgba) >= compose.FIDELITY_THRESHOLD


def test_copy_line_empty_is_a_no_op():
    rgba, depth, gen = _scene()
    locked = compose.hero_lock(gen, rgba, depth)
    assert compose.overlay_copy_line(locked, rgba, "   ") is locked


def test_copy_line_too_long_is_refused():
    rgba, depth, gen = _scene()
    with pytest.raises(compose.ComposeError):
        compose.overlay_copy_line(gen, rgba, "x" * (compose.MAX_COPY_CHARS + 1))


def test_copy_line_refused_when_product_fills_the_frame():
    rgba = np.zeros((H, W, 4), np.uint8)
    rgba[8 : H - 8, 8 : W - 8] = (200, 100, 50, 255)
    with pytest.raises(compose.ComposeError):
        compose.overlay_copy_line(np.zeros((H, W, 3), np.uint8), rgba, "No room")
