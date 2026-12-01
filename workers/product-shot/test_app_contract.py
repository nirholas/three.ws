"""HTTP contract of the worker: auth, validation, error mapping, the lock result.

The diffusion model is replaced by a deterministic test double that returns a
noise image of the requested size. Everything else (decode, lock, fidelity,
encode, response shape) is the real code.
"""
import base64
import io
import os

os.environ["API_KEY"] = "test-key"
os.environ["PRELOAD"] = "0"

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

import compose
import main
from test_compose import H, W, _png, _scene


def _double(prompt, negative, depth_img, edge_img, seed, steps):
    rng = np.random.default_rng(seed)
    return Image.fromarray(rng.integers(0, 255, (H, W, 3), dtype=np.uint8))


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setattr(main, "generate_surroundings", _double)
    with TestClient(main.app) as c:
        yield c


def _body(**over):
    rgba, depth, _ = _scene()
    body = {
        "prompt": "a marble countertop in a bright kitchen",
        "beauty_b64": base64.b64encode(_png(rgba, "RGBA")).decode(),
        "depth_b64": base64.b64encode(_png((depth * 255).astype(np.uint8), "L")).decode(),
        "edges_b64": base64.b64encode(_png(rgba[..., :3], "RGB")).decode(),
        "seed": 7,
        "steps": 8,
    }
    body.update(over)
    return body


AUTH = {"Authorization": "Bearer test-key"}


def test_rejects_missing_and_wrong_key(client):
    assert client.post("/generate", json=_body()).status_code == 401
    assert client.post("/generate", json=_body(), headers={"Authorization": "Bearer nope"}).status_code == 401


def test_validation_errors_are_422_from_the_schema(client):
    assert client.post("/generate", json=_body(prompt="x"), headers=AUTH).status_code == 422
    assert client.post("/generate", json=_body(steps=2), headers=AUTH).status_code == 422
    assert client.post("/generate", json=_body(copy_line="y" * 200), headers=AUTH).status_code == 422


def test_bad_png_is_400_not_500(client):
    bad = base64.b64encode(b"not a png").decode()
    assert client.post("/generate", json=_body(beauty_b64=bad), headers=AUTH).status_code == 400


def test_generate_returns_locked_png_and_measured_ssim(client):
    res = client.post("/generate", json=_body(), headers=AUTH)
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["width"] == W and data["height"] == H
    assert data["ssim"] >= compose.FIDELITY_THRESHOLD
    final = compose.decode_rgb(base64.b64decode(data["image_b64"]))
    rgba, _, _ = _scene()
    mask = compose.product_mask(rgba)
    assert np.array_equal(final[mask], rgba[..., :3][mask])


def test_copy_line_is_rendered_and_keeps_the_product(client):
    plain = client.post("/generate", json=_body(), headers=AUTH).json()
    captioned = client.post("/generate", json=_body(copy_line="Summer sale, today only"), headers=AUTH).json()
    assert plain["image_b64"] != captioned["image_b64"]
    assert captioned["ssim"] >= compose.FIDELITY_THRESHOLD


def test_health_needs_no_key(client):
    assert client.get("/health").json()["ok"] is True
