"""Served-contract tests. They need no GPU, no weights and no GCP credentials.

The ASGI lifespan (which starts the model load) is not run, so the service is in
its real no-weights state: readyz is false and /v1/body is 503. Selection and
error-code logic is exercised through the service's own functions with a
detection-only BodyModel (it can find people but is never asked to infer)."""

import base64
import io
import os

os.environ.setdefault("API_KEY", "contract-test-key")
os.environ.setdefault("GCS_BUCKET", "")

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

import main as app_module
import pipeline
from pipeline import Detection, NoWeightsModel
from storage_backend import LocalStorage

KEY = os.environ["API_KEY"]
GOOD = {"Authorization": f"Bearer {KEY}"}
BAD = {"Authorization": "Bearer wrong"}
PHOTO = "https://example.com/me.jpg"


@pytest.fixture()
def client():
    return TestClient(app_module.app)  # no `with`: lifespan stays off


def test_title_and_probes(client):
    assert app_module.app.title == "model-sam3d-body"
    r = client.get("/healthz")
    assert r.status_code == 200 and r.json()["ok"] is True
    r = client.get("/readyz")
    assert r.status_code == 503
    body = r.json()
    assert body["ready"] is False and body["model"] == "sam3d-body" and body["reason"]


def test_auth_boundary(client):
    r = client.post("/v1/body", json={"image_url": PHOTO}, headers=BAD)
    assert r.status_code == 401 and r.json()["error"]["code"] == "unauthorized"
    r = client.get("/v1/results/00000000-0000-4000-8000-000000000000-p0.glb", headers=BAD)
    assert r.status_code == 401
    assert client.post("/v1/body", json={"image_url": PHOTO}).status_code == 422


def test_body_without_weights_is_503_model_unavailable_with_retry_after(client):
    r = client.post("/v1/body", json={"image_url": PHOTO}, headers=GOOD)
    assert r.status_code == 503 and r.headers["retry-after"] == "30"
    err = r.json()["error"]
    assert err["code"] == "model_unavailable" and "not ready" in err["message"]


def test_missing_weights_are_named_not_hidden(tmp_path):
    model = pipeline.build_model(str(tmp_path), "dinov3", str(tmp_path))
    assert isinstance(model, NoWeightsModel) and not model.ready
    assert "model.ckpt" in model.reason and "stage:sam3d-body" in model.reason
    with pytest.raises(pipeline.BodyModelUnavailable):
        model.infer(np.zeros((8, 8, 3), np.uint8), [(0, 0, 8, 8)])
    assert isinstance(pipeline.build_model(str(tmp_path), "nope", str(tmp_path)), NoWeightsModel)


def test_results_route_refuses_bad_names_and_misses(client, tmp_path):
    app_module._store = LocalStorage(tmp_path)
    assert client.get("/v1/results/..%2Fsecret", headers=GOOD).status_code == 404
    r = client.get("/v1/results/00000000-0000-4000-8000-000000000000-p0.glb", headers=GOOD)
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    name = "11111111-1111-4111-8111-111111111111-p0.glb"
    app_module._store.put(name, b"glTFxxxx")
    r = client.get(f"/v1/results/{name}", headers=GOOD)
    assert r.status_code == 200 and r.content == b"glTFxxxx" and r.headers["content-type"] == "model/gltf-binary"


class DetectOnly:
    name, ready, reason = "sam3d-body", True, None

    def __init__(self, detections):
        self.detections = detections

    def detect(self, rgb):
        return self.detections

    def infer(self, rgb, boxes):
        raise AssertionError("selection tests never reach inference")


def sharp_frame(width=640, height=800):
    rng = np.random.default_rng(11)
    base = rng.integers(0, 255, (height // 4, width // 4, 3), dtype=np.uint8)
    return np.asarray(Image.fromarray(base).resize((width, height), Image.NEAREST))


def req(**kw):
    base = {"box": None, "person_index": None, "max_people": 2}
    base.update(kw)
    return base


def test_no_person_found():
    with pytest.raises(app_module.BodyError) as e:
        app_module._select_people(DetectOnly([]), sharp_frame(), req())
    assert (e.value.status, e.value.code) == (422, "no_person_found")


def test_too_many_people_names_the_count_and_the_way_out():
    dets = [Detection((i * 100.0, 20.0, i * 100.0 + 90, 700.0), 0.9) for i in range(3)]
    with pytest.raises(app_module.BodyError) as e:
        app_module._select_people(DetectOnly(dets), sharp_frame(), req())
    assert e.value.code == "too_many_people" and e.value.extra["detected_count"] == 3 and "person_index" in e.value.message


def test_person_index_selects_and_range_is_checked():
    dets = [Detection((0.0, 20.0, 200.0, 700.0), 0.9), Detection((300.0, 20.0, 600.0, 700.0), 0.8)]
    chosen, skipped = app_module._select_people(DetectOnly(dets), sharp_frame(), req(person_index=1))
    assert chosen == [((300.0, 20.0, 600.0, 700.0), 0.8)] and skipped == []
    with pytest.raises(app_module.BodyError) as e:
        app_module._select_people(DetectOnly(dets), sharp_frame(), req(person_index=2))
    assert e.value.code == "person_index_out_of_range" and e.value.extra["detected_count"] == 2


def test_box_skips_the_detector_and_scales_to_pixels():
    chosen, _ = app_module._select_people(DetectOnly([]), sharp_frame(640, 800), req(box=(0.1, 0.05, 0.9, 0.95)))
    (box, score), = chosen
    assert box == pytest.approx((64.0, 40.0, 576.0, 760.0)) and score is None


def test_unusable_person_is_skipped_or_refused_with_its_code():
    frame = sharp_frame()
    good = Detection((0.0, 20.0, 300.0, 700.0), 0.9)
    tiny = Detection((350.0, 20.0, 400.0, 60.0), 0.9)
    chosen, skipped = app_module._select_people(DetectOnly([good, tiny]), frame, req())
    assert len(chosen) == 1 and skipped[0]["code"] == "person_too_small" and skipped[0]["index"] == 1
    with pytest.raises(app_module.BodyError) as e:
        app_module._select_people(DetectOnly([tiny]), frame, req())
    assert e.value.code == "person_too_small" and e.value.extra["skipped"]


def png_bytes(w, h):
    buf = io.BytesIO()
    Image.fromarray(sharp_frame(w, h)).save(buf, "PNG")
    return buf.getvalue()


def test_decode_photo_is_deterministic_and_downscales():
    a, geo = app_module.decode_photo(png_bytes(4096, 2048))
    b, _ = app_module.decode_photo(png_bytes(4096, 2048))
    assert np.array_equal(a, b)
    assert max(a.shape[:2]) == app_module.MAX_PHOTO_SIDE and geo["original_width"] == 4096
    with pytest.raises(app_module.BodyError) as e:
        app_module.decode_photo(b"not an image")
    assert e.value.code == "image_unreadable"


def test_run_body_error_codes_before_inference():
    model = DetectOnly([])
    store = None
    base = {"image_bytes": png_bytes(96, 96), "image_url": None, "box": None, "person_index": None,
            "max_people": 4, "include_mesh": True, "include_keypoints_3d": False}
    with pytest.raises(app_module.BodyError) as e:
        app_module.run_body(base, "r", store, model)
    assert e.value.code == "image_too_small"
    base["image_bytes"] = png_bytes(400, 500)
    with pytest.raises(app_module.BodyError) as e:
        app_module.run_body(base, "r", store, model)
    assert e.value.code == "no_person_found"
    with pytest.raises(app_module.BodyError) as e:
        app_module.run_body(base, "r", store, NoWeightsModel("no gpu"))
    assert e.value.code == "model_unavailable" and e.value.status == 503


def test_private_network_urls_are_refused_before_any_fetch():
    for url in ("https://127.0.0.1/p.jpg", "https://169.254.169.254/latest", "https://localhost/p.jpg"):
        with pytest.raises(app_module.BodyError) as e:
            app_module._fetch_photo_bytes(url)
        assert e.value.code == "image_unreachable" and e.value.status == 422


def test_oom_is_classified():
    class OutOfMemoryError(RuntimeError):
        pass

    assert app_module._is_oom(OutOfMemoryError("x"))
    assert app_module._is_oom(RuntimeError("CUDA out of memory. Tried to allocate"))
    assert not app_module._is_oom(RuntimeError("shape mismatch"))
