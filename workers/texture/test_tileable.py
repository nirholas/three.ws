"""Seamless tiles: the seam measure, resizing, normal maps, and the wrap-around
padding. With every convolution wrapped, shifting a network's input shifts its
output and changes nothing at the borders; the torch tests check that."""

import io

import numpy as np
import pytest
from PIL import Image

import tileable as tl
from materials import DEFAULT, MATERIALS


def _periodic_image(size=128, seed=0):
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:size, 0:size] / size
    chans = []
    for _ in range(3):
        acc = np.zeros((size, size))
        for _ in range(6):
            fx, fy = rng.integers(1, 6, size=2)
            acc += rng.uniform(0.3, 1.0) * np.sin(2 * np.pi * (fx * x + fy * y) + rng.uniform(0, 6.28))
        chans.append(acc)
    arr = np.stack(chans, axis=-1)
    arr = (arr - arr.min()) / (arr.max() - arr.min())
    return Image.fromarray((arr * 255).astype(np.uint8), "RGB")


def test_a_periodic_image_reads_seamless():
    report = tl.seam_report(_periodic_image())
    assert report["seamless"], report
    assert report["x"] < 1.3 and report["y"] < 1.3, report


def test_a_ramp_reads_as_a_hard_seam_on_its_axis_only():
    ramp = np.tile(np.linspace(0, 255, 128, dtype=np.float32), (128, 1))
    img = Image.fromarray(np.stack([ramp] * 3, axis=-1).astype(np.uint8), "RGB")
    report = tl.seam_report(img)
    assert report["x"] > 50, report
    assert report["y"] <= 1.0, report
    assert not report["seamless"]
    # Asked to tile vertically only, the horizontal seam is not held against it.
    assert tl.seam_report(img, axes="y")["seamless"]
    assert not tl.seam_report(img, axes="x")["seamless"]


def test_an_off_period_crop_of_a_periodic_image_is_caught():
    tile = np.asarray(_periodic_image(256, seed=3))
    cropped = Image.fromarray(np.ascontiguousarray(tile[:, :181]))
    assert tl.seam_report(cropped, axes="x")["x"] > tl.SEAM_RATIO_LIMIT


def test_periodic_resize_keeps_the_period():
    tile = _periodic_image(256, seed=1)
    for size in (128, 512):
        out = tl.resize_periodic(tile, size)
        assert out.size == (size, size), out.size
        report = tl.seam_report(out)
        assert report["seamless"], (size, report)
    assert tl.resize_periodic(tile, 256) is tile


def test_normal_map_of_a_flat_colour_points_straight_out():
    flat = Image.new("RGB", (32, 32), (120, 90, 60))
    arr = np.asarray(tl.normal_map(flat))
    assert (arr == np.array([128, 128, 255], dtype=np.uint8)).all(), np.unique(arr.reshape(-1, 3), axis=0)


def test_normal_map_tiles_exactly_where_the_albedo_does():
    tile = _periodic_image(64, seed=2)
    shifted = Image.fromarray(np.roll(np.asarray(tile), (17, 29), axis=(0, 1)))
    a = np.roll(np.asarray(tl.normal_map(tile)), (17, 29), axis=(0, 1))
    b = np.asarray(tl.normal_map(shifted))
    assert np.array_equal(a, b), np.abs(a.astype(int) - b.astype(int)).max()


def test_normal_map_follows_the_gltf_convention():
    # Height (luminance) rising to the right: the surface faces left, so the
    # normal's X is negative (red below 128).
    ramp_x = np.tile(np.linspace(40, 200, 64, dtype=np.float32), (64, 1))
    nx = np.asarray(tl.normal_map(Image.fromarray(np.stack([ramp_x] * 3, -1).astype(np.uint8))))
    mid = nx[32, 16:48]
    assert (mid[:, 0] < 128).all() and (np.abs(mid[:, 1].astype(int) - 128) <= 1).all(), mid[:4]
    # Height rising down the image (toward -Y in glTF's +Y-up texture space):
    # the surface faces +Y, so green is above 128.
    ny = np.asarray(tl.normal_map(Image.fromarray(np.stack([ramp_x.T] * 3, -1).astype(np.uint8))))
    mid = ny[16:48, 32]
    assert (mid[:, 1] > 128).all() and (np.abs(mid[:, 0].astype(int) - 128) <= 1).all(), mid[:4]


def test_tiled_preview_repeats_the_tile():
    tile = _periodic_image(64)
    prev = np.asarray(tl.tiled_preview(tile, repeats=2, size=128))
    assert prev.shape == (128, 128, 3)
    src = np.asarray(tile)
    for qy in (0, 64):
        for qx in (0, 64):
            assert np.array_equal(prev[qy:qy + 64, qx:qx + 64], src)


def test_axes_are_validated():
    assert tl.wrap_flags("both") == (True, True)
    assert tl.wrap_flags("x") == (True, False)
    assert tl.wrap_flags("y") == (False, True)
    with pytest.raises(ValueError):
        tl.wrap_flags("diagonal")


def test_png_bytes_round_trip():
    tile = _periodic_image(32)
    data = tl.png_bytes(tile)
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    assert np.array_equal(np.asarray(Image.open(io.BytesIO(data))), np.asarray(tile))


def _bands(size=256):
    """Repeats left to right, but black at the top and white at the bottom."""
    y = np.linspace(0, 255, size)[:, None]
    x = 20 * np.sin(2 * np.pi * np.arange(size) / size * 3)[None, :]
    return Image.fromarray(np.stack([np.clip(y + x, 0, 255)] * 3, -1).astype(np.uint8), "RGB")


def test_a_one_way_tile_keeps_its_other_edges_when_resized():
    out = np.asarray(tl.resize_periodic(_bands(), 512, axes="x")).astype(int)
    assert out[0].mean() < 12 and out[-1].mean() > 243
    assert abs(out[:, 0] - out[:, -1]).mean() < 2


def test_a_one_way_tile_has_no_ridge_in_its_normal_map():
    normals = np.asarray(tl.normal_map(_bands(), axes="x")).astype(int)
    assert abs(normals[0] - normals[8]).max() < 12 and abs(normals[-1] - normals[-8]).max() < 12


def test_a_tile_must_be_square_to_be_resized():
    with pytest.raises(ValueError, match="square"):
        tl.resize_periodic(Image.new("RGB", (64, 32)), 128)


def test_a_seam_is_painted_once_more_and_reported():
    seeds = []

    def generate(prompt, seed):
        seeds.append(seed)
        assert prompt.startswith("oak, ") and prompt.endswith(MATERIALS["wood"].prompt)
        return _bands()

    files, facts = tl.make_tile(generate, "oak", 512, "both", 2**32 - 1, MATERIALS["wood"])
    assert seeds == [2**32 - 1, 0]
    assert facts["seed"] == 0 and not facts["seam"]["seamless"] and facts["roughness"] == 0.72
    assert {name: Image.open(io.BytesIO(png)).size for name, png in files.items()} == dict.fromkeys(
        ("basecolor", "normal", "preview"), (512, 512))


def test_a_seamless_result_is_kept():
    calls = []
    _, facts = tl.make_tile(lambda p, s: calls.append(s) or _periodic_image(256), "oak", 512, "both", 7, DEFAULT)
    assert calls == [7] and facts["seam"]["seamless"]


# ── the convolutions, which need torch ────────────────────────────────────────


def _net():
    torch = pytest.importorskip("torch")
    import torch.nn as nn

    torch.manual_seed(0)
    # The shapes the SDXL UNet and VAE use: 3x3 pad 1, a stride-2 downsample,
    # a 1x1 projection (nothing to pad), and a wider 5x5 pad 2 for good measure.
    return nn.Sequential(
        nn.Conv2d(4, 8, 3, padding=1),
        nn.SiLU(),
        nn.Conv2d(8, 8, 3, stride=2, padding=1),
        nn.SiLU(),
        nn.Conv2d(8, 8, 1),
        nn.Conv2d(8, 4, 5, padding=2),
    ).eval()


def _x():
    import torch

    torch.manual_seed(1)
    return torch.randn(1, 4, 32, 32)


def test_wrapped_convs_are_shift_equivariant_on_a_torus():
    torch = pytest.importorskip("torch")

    net, x = _net(), _x()
    with torch.no_grad(), tl.seamless_convs([net]) as changed:
        assert changed == 3, changed  # the 1x1 has no padding to wrap
        y = net(x)
        # A shift of 6 input pixels is 3 output pixels after the stride-2 conv.
        y_shift = net(torch.roll(x, shifts=(6, 10), dims=(2, 3)))
    assert torch.allclose(torch.roll(y, shifts=(3, 5), dims=(2, 3)), y_shift, atol=1e-5)


def test_zero_padding_is_not_equivariant_which_is_the_seam():
    torch = pytest.importorskip("torch")

    net, x = _net(), _x()
    with torch.no_grad():
        y = net(x)
        y_shift = net(torch.roll(x, shifts=(6, 10), dims=(2, 3)))
    assert not torch.allclose(torch.roll(y, shifts=(3, 5), dims=(2, 3)), y_shift, atol=1e-3)


def test_one_axis_wraps_only_that_axis():
    torch = pytest.importorskip("torch")

    net, x = _net(), _x()
    with torch.no_grad(), tl.seamless_convs([net], axes="x"):
        y = net(x)
        across = net(torch.roll(x, shifts=10, dims=3))
        down = net(torch.roll(x, shifts=6, dims=2))
    assert torch.allclose(torch.roll(y, shifts=5, dims=3), across, atol=1e-5)
    assert not torch.allclose(torch.roll(y, shifts=3, dims=2), down, atol=1e-3)


def test_the_stock_forward_comes_back_even_after_an_error():
    torch = pytest.importorskip("torch")

    net, x = _net(), _x()
    with torch.no_grad():
        before = net(x)
        try:
            with tl.seamless_convs([net]):
                raise RuntimeError("generation failed")
        except RuntimeError:
            pass
        after = net(x)
    assert torch.equal(before, after)
    for m in net.modules():
        assert "_conv_forward" not in m.__dict__ and "_seamless_pad" not in m.__dict__


def test_a_conv_shared_by_two_roots_is_wrapped_once():
    torch = pytest.importorskip("torch")

    net = _net()
    with tl.seamless_convs([net, net[0], None]) as changed:
        assert changed == 3, changed
    with torch.no_grad():
        assert torch.equal(net(_x()), net(_x()))
