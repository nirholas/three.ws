import io
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
import trimesh
from PIL import Image

import decimate
from conftest import cutout
from triposg_model import NoShapeFound, TripoSG, WeightsMissing, gpu_name

OPTIONS = {"prompt": "an owl", "scribble_confidence": 0.3, "seed": 7, "target_faces": None}


@pytest.fixture
def weights(tmp_path):
    for name in ("photo", "scribble"):
        (tmp_path / name).mkdir()
        (tmp_path / name / "model_index.json").write_text("{}")
    return tmp_path


def make(weights: Path) -> TripoSG:
    return TripoSG(str(weights / "photo"), str(weights / "scribble"))


def faces(glb: bytes) -> int:
    return len(trimesh.load(io.BytesIO(glb), file_type="glb", force="mesh").faces)


def test_image_mode(upstream, weights):
    model = make(weights)
    model.load()
    glb = model.generate("image", cutout(), **OPTIONS)
    assert upstream.loaded == [str(weights / "photo")]
    assert upstream.photos[0].mode == "RGBA"  # upstream sees our alpha
    call = upstream.calls[0]
    assert (call["seed"], call["num_inference_steps"]) == (7, 50)
    assert "prompt" not in call
    assert call["use_flash_decoder"] is False
    assert faces(glb) == 5120


def test_scribble_mode_loads_its_weights_once_and_on_first_use(upstream, weights):
    model = make(weights)
    model.load()
    assert not model.scribble_loaded
    for _ in range(2):
        model.generate("scribble", Image.new("RGB", (8, 8)), **OPTIONS)
    assert upstream.loaded == [str(weights / "photo"), str(weights / "scribble")]
    assert upstream.calls[0]["prompt"] == "an owl"
    assert upstream.calls[0]["attention_kwargs"]["cross_attention_2_scale"] == 0.3
    assert upstream.photos == []


def test_target_polycount(upstream, weights):
    model = make(weights)
    model.load()
    assert faces(model.generate("image", cutout(), **{**OPTIONS, "target_faces": 500})) <= 500


def test_decimation_runs_in_a_child_without_our_secrets(monkeypatch):
    seen = {}
    run = decimate.subprocess.run

    def spy(command, **options):
        seen.update(options["env"])
        return run(command, **options)

    monkeypatch.setattr(decimate.subprocess, "run", spy)
    sphere = trimesh.creation.icosphere(subdivisions=3)
    vertices, triangles = decimate.decimate(sphere.vertices, sphere.faces, 200)
    assert 100 < len(triangles) <= 200 and triangles.max() < len(vertices)
    assert "API_KEY" not in seen
    assert "pymeshlab" not in sys.modules


def test_decimation_has_a_time_limit(monkeypatch):
    monkeypatch.setattr(decimate, "TIMEOUT_S", 0.01)
    sphere = trimesh.creation.icosphere(subdivisions=1)
    with pytest.raises(subprocess.TimeoutExpired):
        decimate.decimate(sphere.vertices, sphere.faces, 20)


def test_a_crash_in_the_child_is_an_error_here():
    with pytest.raises(RuntimeError, match="decimation failed"):
        decimate.decimate(np.zeros((3, 2)), np.array([[0, 1, 2]]), 1)


def test_missing_weights_are_named_without_the_path(upstream, weights):
    (weights / "photo" / "model_index.json").unlink()
    with pytest.raises(WeightsMissing, match="image mode") as error:
        make(weights).load()
    assert str(weights) not in str(error.value)
    assert upstream.loaded == []


def test_no_surface_is_explained(upstream, weights, monkeypatch):
    def as_upstream(*_args, **_kwargs):
        None.astype(np.float32)

    model = make(weights)
    model.load()
    monkeypatch.setattr(type(model._image_pipe), "__call__", as_upstream)
    with pytest.raises(NoShapeFound, match="no shape"):
        model.generate("image", cutout(), **OPTIONS)


def test_other_attribute_errors_are_not_taken_for_an_empty_result(upstream, weights, monkeypatch):
    def broken(*_args, **_kwargs):
        None.shape

    model = make(weights)
    model.load()
    monkeypatch.setattr(type(model._image_pipe), "__call__", broken)
    with pytest.raises(AttributeError, match="shape"):
        model.generate("image", cutout(), **OPTIONS)


def test_a_broken_torch_does_not_break_the_gpu_name(monkeypatch):
    monkeypatch.setitem(sys.modules, "torch", None)  # makes the import fail
    assert gpu_name() is None
