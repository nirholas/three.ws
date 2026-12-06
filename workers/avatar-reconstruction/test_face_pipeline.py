"""
Unit tests for the texture stage of the selfie → avatar pipeline.

Run: python3 test_face_pipeline.py   (asserts; exits non-zero on failure)

Scope note: the face oval the selfie covers is only 10.4% of the head's texels
(9.4% of its surface area). Ears, scalp, neck and under-jaw are reached by
projective texturing (face_projection.py) and, where even that cannot see, by
the skin tint alone. That asymmetry is why the tint's mask behaviour matters
enough to pin: it must reach everything the photo could not, and nothing the
photo did.
"""

import sys

import numpy as np
from PIL import Image

import face_pipeline as fp


def _flat(rgb, size=64):
    return Image.fromarray(np.full((size, size, 3), rgb, dtype=np.uint8))


def test_tint_moves_texture_toward_target():
    """Baseline: with no mask, the tint shifts the whole texture toward target."""
    base = _flat((100, 100, 100))
    out = np.array(_tint(base, np.array([200.0, 200.0, 200.0]), 0.5).convert("RGB"), dtype=np.float32)
    # mean 100, target 200, strength 0.5 → +50
    assert abs(out.mean() - 150.0) < 1.0, f"expected ~150, got {out.mean():.1f}"
    print("ok  tint shifts an unmasked texture toward the target")


def _tint(base, target, strength, protect_mask=None):
    return fp._tint_texture(base, target, strength=strength, protect_mask=protect_mask)


def test_protected_region_keeps_its_photographic_colour():
    """
    The face oval is composited straight from the user's photograph and is the
    only region of the model carrying true photographic colour. Tinting it
    toward a sampled average of itself can only move it away from the truth, so
    a fully-protected region must come through untouched.
    """
    size = 64
    base = _flat((100, 100, 100), size)
    mask = np.zeros((size, size), dtype=np.float32)
    mask[16:48, 16:48] = 1.0  # "face oval"

    out = np.array(_tint(base, np.array([200.0, 200.0, 200.0]), 0.5, mask).convert("RGB"), dtype=np.float32)
    inside = out[16:48, 16:48]
    outside = out[:8, :8]

    assert abs(inside.mean() - 100.0) < 0.51, f"protected region moved: {inside.mean():.1f} (want 100)"
    assert abs(outside.mean() - 150.0) < 1.0, f"unprotected region not tinted: {outside.mean():.1f} (want 150)"
    print("ok  protected face pixels keep photographic colour; template still tinted")


def test_tint_still_reaches_every_unprotected_pixel():
    """
    The tint's whole job is the ~90% of the head the camera never saw. A mask
    that accidentally suppressed it there would leave a template-coloured neck
    against a photographic face — a worse artefact than the one being fixed.
    """
    size = 64
    base = _flat((100, 100, 100), size)
    mask = np.zeros((size, size), dtype=np.float32)
    mask[0:2, 0:2] = 1.0  # tiny protected corner

    out = np.array(_tint(base, np.array([160.0, 160.0, 160.0]), 0.5, mask).convert("RGB"), dtype=np.float32)
    unprotected = out[4:, 4:]
    assert unprotected.min() > 100.0, "some unprotected pixels were not tinted at all"
    assert abs(unprotected.mean() - 130.0) < 1.0, f"unprotected mean {unprotected.mean():.1f}, want ~130"
    print("ok  tint reaches every unprotected pixel (neck/ears/scalp still personalised)")


def test_feathered_mask_produces_a_gradient_not_a_seam():
    """
    The real mask is feathered. A binary application would leave a visible ring
    at the oval boundary — the exact place a viewer looks. Intermediate mask
    values must produce intermediate tinting.
    """
    size = 64
    base = _flat((100, 100, 100), size)
    mask = np.zeros((size, size), dtype=np.float32)
    mask[:, :] = np.linspace(0.0, 1.0, size, dtype=np.float32)[None, :]

    out = np.array(_tint(base, np.array([200.0, 200.0, 200.0]), 0.5, mask).convert("RGB"), dtype=np.float32)
    col_means = out.mean(axis=(0, 2))
    # Tint strength must fall monotonically as protection rises.
    assert col_means[0] > col_means[size // 2] > col_means[-1], "tint is not monotonic across the feather"
    assert abs(col_means[-1] - 100.0) < 1.5, "fully-protected edge was still tinted"
    print("ok  feathered mask yields a smooth gradient, no seam at the oval boundary")


def test_none_mask_is_backwards_compatible():
    """Callers that pass no mask (hair tint) must behave exactly as before."""
    base = _flat((80, 90, 100))
    a = np.array(_tint(base, np.array([180.0, 180.0, 180.0]), 0.35).convert("RGB"), dtype=np.float32)
    b = np.array(_tint(base, np.array([180.0, 180.0, 180.0]), 0.35, None).convert("RGB"), dtype=np.float32)
    assert np.array_equal(a, b)
    print("ok  omitting the mask is unchanged behaviour (hair tint unaffected)")


def _encoded_uri(fmt):
    import base64
    import io

    buf = io.BytesIO()
    Image.new("RGB", (8, 8), (180, 120, 90)).save(buf, format=fmt)
    return f"data:image/{fmt.lower()};base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def test_selfie_decode_accepts_only_png_jpeg_webp():
    # Every other Pillow plugin carries open advisories on the Pillow 12 line
    # Python 3.10 is held to, so a caller's selfie never reaches one.
    for fmt in ("PNG", "JPEG", "WEBP"):
        assert fp._decode_image(_encoded_uri(fmt)).size == (8, 8), fmt
    for fmt in ("TIFF", "GIF", "BMP"):
        try:
            fp._decode_image(_encoded_uri(fmt))
        except fp.InputError:
            continue
        raise AssertionError(f"{fmt} selfie reached a decoder")
    print("ok  selfie decode refuses every format outside PNG, JPEG and WEBP")


def test_body_type_changes_the_reconstruction_template():
    """
    POST /reconstruct accepts body_type male | female | neutral and the selfie
    modal offers Masc / Femme, so the three values must produce three different
    bodies. On the parametric template body type is slider weights on one mesh;
    a loader that hands back the same bytes for all three is the dead path this
    pins shut.
    """
    import os

    previous = os.environ.get("RECON_TEMPLATE")
    os.environ["RECON_TEMPLATE"] = "parametric"
    try:
        loaded = {bt: fp._load_template(bt) for bt in ("male", "female", "neutral")}
    finally:
        if previous is None:
            os.environ.pop("RECON_TEMPLATE", None)
        else:
            os.environ["RECON_TEMPLATE"] = previous
    digests = {bt: hash(data) for bt, data in loaded.items()}
    assert len(set(digests.values())) == 3, (
        "body_type male/female/neutral resolved to identical template bytes: "
        f"{sorted(digests)} all load the same GLB"
    )
    print("ok  body_type male, female and neutral load three distinct bodies")


def test_detector_tiles_cover_every_pixel_with_overlap():
    """The tiled detector pass only rescues a small face if some tile holds the
    whole face, so the windows must cover the image edge to edge (last row and
    column flush with the far edges, whatever the remainder) and overlap by half
    a tile, which puts any face smaller than half a tile wholly inside one."""
    for img_w, img_h, side in ((2400, 3200, 800), (1000, 1000, 333), (517, 911, 200)):
        wins = fp._tile_windows(img_w, img_h, side)
        assert all(r - l == side and b - t == side for l, t, r, b in wins), "non-square tile"
        assert all(0 <= l and 0 <= t and r <= img_w and b <= img_h for l, t, r, b in wins)
        covered = np.zeros((img_h, img_w), dtype=bool)
        for l, t, r, b in wins:
            covered[t:b, l:r] = True
        assert covered.all(), f"{img_w}x{img_h} @ {side}: {int((~covered).sum())} px never tiled"
        stride = side // 2
        for (fx, fy) in ((0, 0), (img_w - stride, img_h - stride), (img_w // 3, img_h // 2)):
            fx, fy = min(fx, img_w - stride), min(fy, img_h - stride)
            assert any(
                l <= fx and t <= fy and fx + stride <= r and fy + stride <= b
                for l, t, r, b in wins
            ), f"a half-tile face at ({fx}, {fy}) straddles every tile"
    assert fp._tile_windows(300, 200, 800) == [(0, 0, 200, 200), (100, 0, 300, 200)]
    print("ok  detector tiles cover the image with half-tile overlap")


def test_face_models_close_cleanly_at_interpreter_exit():
    """A process that loaded both MediaPipe tasks must exit without a traceback.
    MediaPipe closes a task through a ThreadPoolExecutor, and concurrent.futures
    refuses new work once threading's exit hooks have run, which is before any
    plain atexit handler. A close registered with atexit raised
    'cannot schedule new futures after shutdown' on every smoke run and every
    container stop."""
    import os
    import subprocess

    if not (fp.FACE_LANDMARKER_MODEL.exists() and fp.FACE_DETECTOR_MODEL.exists()):
        print("skip face models absent (set FACE_LANDMARKER_MODEL / FACE_DETECTOR_MODEL)")
        return
    proc = subprocess.run(
        [sys.executable, "-c", "import face_pipeline as fp; fp.warm_face_models()"],
        cwd=os.path.dirname(os.path.abspath(__file__)),
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert proc.returncode == 0, proc.stderr[-2000:]
    assert "Traceback" not in proc.stderr, proc.stderr[-2000:]
    print("ok  face models close at exit without a traceback")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    try:
        for t in tests:
            t()
    except AssertionError as e:
        print("FAIL:", e)
        sys.exit(1)
    print(f"\nall {len(tests)} face-pipeline tests passed")
