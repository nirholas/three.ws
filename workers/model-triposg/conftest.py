"""Stand-ins for what needs a GPU: torch, the TripoSG pipelines and upstream's
image_process. Everything else in the tests is real."""

from __future__ import annotations

import contextlib
import os
import sys
import tempfile
import types

import numpy as np
import pytest
import trimesh
from PIL import Image

os.environ["API_KEY"] = "test-key"
os.environ["FILES_DIR"] = tempfile.mkdtemp(prefix="triposg-test-")
os.environ["PUBLIC_FILES_BASE"] = "https://mesh.example/files"
for name in ("GCS_BUCKET", "REMBG_SERVICE_URL", "MAX_QUEUED"):
    os.environ.pop(name, None)


class FakeGenerator:
    def __init__(self, device=None):
        self.seed = None

    def manual_seed(self, seed):
        self.seed = seed
        return self


class Upstream:
    """Records what the service asked the pipelines for."""

    def __init__(self):
        self.loaded = []
        self.calls = []
        self.photos = []


@pytest.fixture
def upstream(monkeypatch):
    seen = Upstream()

    class Pipeline:
        @classmethod
        def from_pretrained(cls, path):
            seen.loaded.append(path)
            return cls()

        def to(self, *_):
            return self

        def __call__(self, image, generator, **settings):
            seen.calls.append({"image": image, "seed": generator.seed, **settings})
            sphere = trimesh.creation.icosphere(subdivisions=4)
            return types.SimpleNamespace(samples=[(np.asarray(sphere.vertices), np.asarray(sphere.faces))])

    def prepare_image(path, bg_color, rmbg_net=None):
        assert rmbg_net is None
        photo = Image.open(path)
        photo.load()
        seen.photos.append(photo)
        return photo.convert("RGB")

    torch = types.ModuleType("torch")
    torch.float16 = "float16"
    torch.Generator = FakeGenerator
    torch.no_grad = contextlib.nullcontext
    torch.cuda = types.SimpleNamespace(is_available=lambda: False)
    image_process = types.ModuleType("image_process")
    image_process.prepare_image = prepare_image
    photo_module = types.ModuleType("triposg.pipelines.pipeline_triposg")
    photo_module.TripoSGPipeline = Pipeline
    scribble_module = types.ModuleType("triposg.pipelines.pipeline_triposg_scribble")
    scribble_module.TripoSGScribblePipeline = Pipeline
    monkeypatch.setitem(sys.modules, "torch", torch)
    monkeypatch.setitem(sys.modules, "image_process", image_process)
    monkeypatch.setitem(sys.modules, "triposg", types.ModuleType("triposg"))
    monkeypatch.setitem(sys.modules, "triposg.pipelines", types.ModuleType("triposg.pipelines"))
    monkeypatch.setitem(sys.modules, photo_module.__name__, photo_module)
    monkeypatch.setitem(sys.modules, scribble_module.__name__, scribble_module)
    return seen


def cutout(size=(64, 64), subject=(200, 30, 30, 255)) -> Image.Image:
    """A square subject on a transparent background."""
    img = Image.new("RGBA", size, (0, 0, 0, 0))
    w, h = size
    img.paste(subject, (w // 4, h // 4, 3 * w // 4, 3 * h // 4))
    return img
