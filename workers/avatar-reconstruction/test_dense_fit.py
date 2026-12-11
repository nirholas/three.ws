"""
Tests for dense_fit.py. A synthetic head (a unit sphere with a nasal ridge) is
photographed analytically: the "photo" is the Lambertian shading of the TRUE
surface, so the fit has a real signal to recover and the expected improvement is
known. torch-dependent tests skip where torch is absent (the portable CPU image
does not ship it; the RTX image does).
"""
import numpy as np
import pytest

import dense_fit
from face_projection import WeakPerspectiveCamera

torch = pytest.importorskip("torch")

W = H = 256
SCALE = 100.0


def _sphere(n_lat=44, n_lon=64):
    """Front-facing hemisphere-plus mesh, poles included, fixed topology."""
    lat = np.linspace(-np.pi / 2 * 0.98, np.pi / 2 * 0.98, n_lat)
    lon = np.linspace(-np.pi * 0.98, np.pi * 0.98, n_lon, endpoint=False)
    verts = []
    for a in lat:
        for b in lon:
            verts.append([np.cos(a) * np.sin(b), np.sin(a), np.cos(a) * np.cos(b)])
    verts = np.asarray(verts, dtype=np.float64)
    faces = []
    for i in range(n_lat - 1):
        for j in range(n_lon):
            j2 = (j + 1) % n_lon
            a, b = i * n_lon + j, i * n_lon + j2
            c, d = (i + 1) * n_lon + j, (i + 1) * n_lon + j2
            faces += [[a, b, c], [b, d, c]]
    return verts, np.asarray(faces, dtype=np.int64)


def _bump(x, y):
    """A nasal-ridge style bump in front of the face, smooth and compact."""
    return 0.10 * np.exp(-((x / 0.18) ** 2 + ((y + 0.05) / 0.35) ** 2))


def _camera():
    return WeakPerspectiveCamera(SCALE, np.eye(3), np.array([W / 2.0, -H / 2.0, 0.0]), W, H)


def _normals(v, f):
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    acc = np.zeros_like(v)
    for k in range(3):
        np.add.at(acc, f[:, k], fn)
    return acc / np.maximum(np.linalg.norm(acc, axis=1, keepdims=True), 1e-12)


def _photo(verts, faces, light=(0.25, 0.35, 0.9)):
    """
    Photograph `verts` with the same Lambertian model the fit assumes (ambient
    plus a directional light, constant albedo): vertex shading is interpolated
    over front-facing triangles by a z-buffered orthographic rasteriser. The
    data is realisable, so a correct optimiser has a known answer to find.
    """
    l = np.asarray(light, dtype=np.float64)
    l /= np.linalg.norm(l)
    shade = 0.35 + 0.65 * np.clip(_normals(verts, faces) @ l, 0, 1)
    px = np.stack([verts[:, 0] * SCALE + W / 2.0, -verts[:, 1] * SCALE + H / 2.0], axis=1)
    img = np.full((H, W), 0.1)
    zbuf = np.full((H, W), -np.inf)
    cover = np.zeros((H, W), dtype=np.float32)
    for tri in faces:
        a, b, c = px[tri]
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9 or den > 0:
            continue
        x0, x1 = int(max(min(a[0], b[0], c[0]) - 1, 0)), int(min(max(a[0], b[0], c[0]) + 2, W))
        y0, y1 = int(max(min(a[1], b[1], c[1]) - 1, 0)), int(min(max(a[1], b[1], c[1]) + 2, H))
        if x1 <= x0 or y1 <= y0:
            continue
        ys, xs = np.mgrid[y0:y1, x0:x1]
        w0 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / den
        w1 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den
        w2 = 1 - w0 - w1
        ok = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
        z = w0 * verts[tri[0], 2] + w1 * verts[tri[1], 2] + w2 * verts[tri[2], 2]
        ok &= z > zbuf[y0:y1, x0:x1]
        val = w0 * shade[tri[0]] + w1 * shade[tri[1]] + w2 * shade[tri[2]]
        img[y0:y1, x0:x1][ok] = val[ok]
        zbuf[y0:y1, x0:x1][ok] = z[ok]
        cover[y0:y1, x0:x1][ok] = 1.0
    rgb = np.stack([img * 0.85, img * 0.68, img * 0.58], axis=-1)
    return (np.clip(rgb, 0, 1) * 255).astype(np.uint8), cover


@pytest.fixture(scope="module")
def scene():
    verts, faces = _sphere()
    target = verts.copy()
    target[:, 2] = verts[:, 2] + np.where(verts[:, 2] > 0, _bump(verts[:, 0], verts[:, 1]), 0.0)
    photo, mask = _photo(target, faces)
    return verts, faces, photo, mask, target


def _fit(scene, **kw):
    verts, faces, photo, mask, _ = scene
    # The budget is generous on purpose: these tests pin what the fit computes, and
    # the CPU fit takes ~50 s idle but blew a 120 s budget on a loaded build box,
    # which returned None and failed the convergence test for a reason that had
    # nothing to do with convergence. Budget behaviour has its own test below.
    return dense_fit.fit_dense_head(
        verts, faces, _camera(), photo, mask, None, None, None,
        iterations=kw.pop("iterations", 150), time_budget=kw.pop("time_budget", 1800),
        device="cpu", **kw,
    )


def test_fit_lowers_its_own_photometric_loss_and_closes_the_gap(scene):
    verts, _, _, _, target = scene
    res = _fit(scene, seed=3)
    assert res is not None
    assert res.loss_after < res.loss_before
    # Shading cannot see a uniform shift along the normal, so judge the relief
    # shape (offset removed), inside the region the bump lives in.
    region = (np.abs(verts[:, 0]) < 0.3) & (np.abs(verts[:, 1] + 0.05) < 0.5) & (verts[:, 2] > 0.5)
    truth = (target - verts)[region, 2]
    got = (res.positions - verts)[region, 2]
    corr = np.corrcoef(got, truth)[0, 1]
    assert corr > 0.6, f"recovered relief barely correlates with the truth ({corr:.2f})"
    resid = (got - got.mean()) - (truth - truth.mean())
    assert np.sqrt((resid ** 2).mean()) < np.sqrt(((truth - truth.mean()) ** 2).mean())


def test_topology_and_vertex_order_are_preserved(scene):
    verts, _, _, _, _ = scene
    res = _fit(scene, seed=1)
    assert res is not None
    assert res.positions.shape == verts.shape
    # vertex i stays near vertex i: nothing was reordered or resampled
    assert np.linalg.norm(res.positions - verts, axis=1).max() < 0.25


def test_displacement_bound_is_respected_structurally(scene, monkeypatch):
    verts, _, _, _, _ = scene
    monkeypatch.setenv("DENSE_FIT_MAX_DISP_FRAC", "0.01")
    res = _fit(scene, seed=2)
    assert res is not None
    height = np.ptp(verts[:, 1])
    assert res.max_displacement <= 0.01 * height * 1.0001


def test_deterministic_given_a_seed(scene):
    a = _fit(scene, seed=7, iterations=40)
    b = _fit(scene, seed=7, iterations=40)
    assert a is not None and b is not None
    np.testing.assert_allclose(a.positions, b.positions, atol=1e-5)


def test_time_budget_returns_none_not_an_exception(scene):
    verts, faces, photo, mask, _ = scene
    out = dense_fit.fit_dense_head(
        verts, faces, _camera(), photo, mask, None, None, None,
        iterations=500, time_budget=0.001, device="cpu",
    )
    assert out is None


def test_unusable_mesh_returns_none(scene):
    verts, faces, photo, mask, _ = scene
    assert dense_fit.fit_dense_head(verts[:10], faces, _camera(), photo, mask, device="cpu") is None


def test_mismatched_mask_returns_none(scene):
    verts, faces, photo, _, _ = scene
    bad = np.ones((10, 10), dtype=np.float32)
    assert dense_fit.fit_dense_head(verts, faces, _camera(), photo, bad, device="cpu") is None


def test_flat_photo_gives_no_improvement_and_falls_back(scene):
    verts, faces, _, mask, _ = scene
    flat = np.full((H, W, 3), 128, dtype=np.uint8)
    out = dense_fit.fit_dense_head(
        verts, faces, _camera(), flat, mask, None, None, None, iterations=30, device="cpu"
    )
    # A uniform photo carries no shape signal: either no improvement is found
    # (None) or the displacement stays tiny. It must never wander.
    assert out is None or out.max_displacement < 0.05


def test_eligibility_gate():
    ok = dict(yaw_deg=10.0, max_yaw_deg=35.0, landmarks_ok=True, camera_ok=True)
    assert dense_fit.eligible(**ok)
    assert not dense_fit.eligible(**{**ok, "yaw_deg": 36.0})
    assert not dense_fit.eligible(**{**ok, "landmarks_ok": False})
    assert not dense_fit.eligible(**{**ok, "camera_ok": False})
    assert not dense_fit.eligible(**{**ok, "yaw_deg": float("nan")})


def test_flag_defaults_off(monkeypatch):
    monkeypatch.delenv("DENSE_FIT", raising=False)
    assert not dense_fit.enabled()
    monkeypatch.setenv("DENSE_FIT", "1")
    assert dense_fit.enabled()


def test_pipeline_feeds_the_dense_fit_image_space_landmarks():
    """
    Regression: face_geometry.landmarks_to_array flips y to +up, and the dense
    step used those values as pixel rows, so the face mask landed off the photo
    (all zero) and every real job logged "only 0 usable face vertices".
    """
    from types import SimpleNamespace

    import face_geometry
    import face_pipeline

    width, height = 640, 800
    rng = np.random.default_rng(3)
    ang = np.linspace(0, 2 * np.pi, 468, endpoint=False)
    px = np.stack([320 + 150 * np.cos(ang) * rng.uniform(0.3, 1.0, 468),
                   420 + 200 * np.sin(ang) * rng.uniform(0.3, 1.0, 468)], axis=1)
    lms = [SimpleNamespace(x=x / width, y=y / height, z=0.0) for x, y in px]
    detected = face_geometry.landmarks_to_array(lms, width, height)

    mask, landmarks_px = face_pipeline._dense_image_inputs(detected, width, height)

    assert mask.shape == (height, width)
    assert mask.sum() > 0.05 * width * height
    np.testing.assert_allclose(landmarks_px, px, atol=1e-6)


def test_warmup_runs_a_real_fit_and_never_raises(monkeypatch):
    """The server lifespan calls this before the first job; it must finish and report time."""
    calls = []
    real = dense_fit.fit_dense_head
    monkeypatch.setattr(dense_fit, "fit_dense_head",
                        lambda *a, **kw: calls.append(kw) or real(*a, **{**kw, "device": "cpu"}))
    spent = dense_fit.warmup()
    assert spent is not None and spent >= 0
    assert len(calls) == 1 and calls[0]["iterations"] == 3


# ── Photo confidence ─────────────────────────────────────────────────────────
# The photometric term reads every luminance change as relief. These pin that a
# defect in the photo (an occluder, a clipped highlight, blur) is recognised and
# is not turned into geometry.

def _occlude(photo):
    """A dark grey object across the lower right of the face (a hand, hair)."""
    out = photo.copy()
    out[int(H * 0.42):int(H * 0.68), int(W * 0.55):int(W * 0.80)] = (60, 55, 52)
    return out


def test_confidence_trusts_clean_skin_and_rejects_what_is_not_skin(scene):
    _, _, photo, mask, _ = scene
    clean = dense_fit.photo_confidence(photo, mask)
    face = mask > 0.5
    assert clean.weights[face].mean() > 0.95, "a clean, evenly lit face must be trusted"
    assert clean.sharpness > 0.95, f"a sharp photo read as blurred (sigma {clean.blur_sigma:.2f})"

    dirty = photo.copy()
    dirty[int(H * 0.42):int(H * 0.68), int(W * 0.55):int(W * 0.80)] = (60, 55, 52)   # occluder
    dirty[int(H * 0.30):int(H * 0.38), int(W * 0.30):int(W * 0.45)] = (255, 255, 255)  # clipped
    dirty[int(H * 0.70):int(H * 0.76), int(W * 0.35):int(W * 0.50)] = (4, 3, 3)       # crushed
    conf = dense_fit.photo_confidence(dirty, mask).weights
    assert conf[int(H * 0.55), int(W * 0.67)] < 0.05, "occluder kept"
    assert conf[int(H * 0.34), int(W * 0.37)] < 0.05, "clipped highlight kept"
    assert conf[int(H * 0.73), int(W * 0.42)] < 0.05, "crushed shadow kept"
    assert conf[int(H * 0.50), int(W * 0.35)] > 0.9, "clean skin beside the defects was rejected"


def test_confidence_holds_for_every_complexion(scene):
    # The skin model is fitted to the subject's own photo, so re-colouring the
    # same shading to a deep or a pale complexion must not change the verdict.
    _, _, photo, mask, _ = scene
    shade = photo[..., 0].astype(np.float64) / (0.85 * 255.0)
    for albedo in ((0.36, 0.22, 0.16), (0.95, 0.80, 0.72)):
        toned = (np.clip(shade[..., None] * np.asarray(albedo), 0, 1) * 255).astype(np.uint8)
        conf = dense_fit.photo_confidence(toned, mask).weights
        assert conf[mask > 0.5].mean() > 0.9, f"complexion {albedo} rejected as not skin"


def test_blur_lowers_sharpness_and_is_measured_relative_to_the_face(scene):
    from scipy import ndimage

    _, _, photo, mask, _ = scene
    sharp = dense_fit.photo_confidence(photo, mask)
    blurred = ndimage.gaussian_filter(photo.astype(np.float64), (4.0, 4.0, 0.0)).astype(np.uint8)
    soft = dense_fit.photo_confidence(blurred, mask)
    assert soft.blur_sigma > sharp.blur_sigma + 1.5
    assert soft.sharpness < 0.6 < sharp.sharpness
    # The same photo at twice the pixel count is the same photo of the same face.
    big = np.kron(photo, np.ones((2, 2, 1), dtype=np.uint8))
    big_mask = np.kron(mask, np.ones((2, 2), dtype=mask.dtype))
    assert abs(dense_fit.photo_confidence(big, big_mask).blur_sigma - sharp.blur_sigma) < 0.6


def test_an_occluder_is_not_fitted_as_bone_structure(scene, monkeypatch):
    # The stability acceptance metric in miniature: the same head photographed
    # clean and with something across the face must give nearly the same head.
    verts, faces, photo, mask, _ = scene

    def fit(image):
        res = dense_fit.fit_dense_head(verts, faces, _camera(), image, mask, None, None, None,
                                       iterations=80, time_budget=1800, device="cpu", seed=3)
        assert res is not None
        return res

    occluded = _occlude(photo)
    clean = fit(photo)
    weighted = fit(occluded)
    assert weighted.photo_trust < clean.photo_trust
    monkeypatch.setenv("DENSE_FIT_CONFIDENCE", "0")
    unweighted = fit(occluded)

    def drift(res):
        return float(np.linalg.norm(res.positions - clean.positions, axis=1).mean())

    assert drift(weighted) < 0.5 * drift(unweighted), (
        f"confidence did not contain the occluder: {drift(weighted):.5f} vs {drift(unweighted):.5f}"
    )


def test_confidence_leaves_a_clean_photo_fit_alone(scene, monkeypatch):
    on = _fit(scene, seed=3, iterations=60)
    monkeypatch.setenv("DENSE_FIT_CONFIDENCE", "0")
    off = _fit(scene, seed=3, iterations=60)
    assert on is not None and off is not None
    moved = np.linalg.norm(off.positions - scene[0], axis=1).max()
    assert np.linalg.norm(on.positions - off.positions, axis=1).max() < 0.1 * moved
