"""The GPU code with stand-ins for torch and TRELLIS.2, which a test machine lacks.

They copy only the behaviour of TRELLIS.2 that engine.py relies on or works around.
"""

import json
import logging
import sys
import types
import weakref

import numpy as np
import pytest
from PIL import Image

import engine
import pipeline_config
from test_pipeline_config import UPSTREAM, fill_weights


class OutOfMemoryError(RuntimeError):
    pass


class Model:
    def __init__(self):
        self.device = "cpu"

    def cpu(self):
        self.device = "cpu"


class Mesh:
    vertices = faces = np.zeros((3, 3))
    attrs = coords = layout = None

    def __init__(self, grid):
        self.voxel_size = 1 / grid

        self.simplified_to = None

    def simplify(self, target):
        self.simplified_to = target


class Pipeline:
    low_vram = True
    fail_with = None
    grid = 512

    def __init__(self):
        self.models = {"flow": Model(), "decoder": Model()}
        self.image_cond_model, self.rembg_model = Model(), Model()

    @classmethod
    def from_pretrained(cls, path):
        """TRELLIS.2 retries every failed checkpoint as a Hugging Face name."""
        models = sys.modules["trellis2.models"]
        for name in json.load(open(f"{path}/pipeline.json"))["args"]["models"].values():
            try:
                models.from_pretrained(f"{path}/{name}")
            except Exception:
                models.from_pretrained(name)
        return cls()

        self.on_gpu = False

    def cuda(self):
        self.on_gpu = True

    def preprocess_image(self, image):
        alpha = np.array(image)[:, :, 3]
        ys, xs = np.nonzero(alpha > 204)
        return image.crop((np.min(xs), np.min(ys), np.max(xs), np.max(ys)))

    def run(self, image, preprocess_image, **kwargs):
        assert preprocess_image is False
        self.ran = kwargs
        self.models["flow"].device = "cuda"
        if self.fail_with:
            raise self.fail_with
        self.models["flow"].cpu()
        self.mesh = Mesh(self.grid)
        return [self.mesh]


class Glb:
    def __init__(self, alpha=255):
        texture = Image.new("RGBA", (8, 8), (9, 9, 9, alpha))
        self.material = types.SimpleNamespace(baseColorTexture=texture, alphaMode="OPAQUE")
        self.visual = types.SimpleNamespace(material=self.material)

    def export(self, file_type, extension_webp):
        return b"glTF-raw"


@pytest.fixture
def gpu(monkeypatch):
    """A machine with a GPU, torch and TRELLIS.2, as far as engine.py can tell."""
    cuda = types.SimpleNamespace(
        OutOfMemoryError=OutOfMemoryError, is_available=lambda: True,
        get_device_name=lambda i: "Test GPU", empty_cache=lambda: None, ipc_collect=lambda: None,
    )
    order = []
    glb, baked = Glb(), {}

    def to_glb(**kwargs):
        baked.update(kwargs)
        return glb

    modules = {
        "torch": types.SimpleNamespace(cuda=cuda),
        "bake_raster": types.SimpleNamespace(install=lambda: order.append("bake_raster")),
        "trellis2": types.ModuleType("trellis2"),
        "trellis2.models": types.SimpleNamespace(from_pretrained=lambda path: order.append(path)),
        "trellis2.pipelines": types.SimpleNamespace(Trellis2ImageTo3DPipeline=Pipeline),
        "o_voxel": types.SimpleNamespace(postprocess=types.SimpleNamespace(to_glb=to_glb)),
    }
    modules["trellis2"].models = modules["trellis2.models"]
    for name, module in modules.items():
        monkeypatch.setitem(sys.modules, name, module)
    monkeypatch.setattr(engine, "_pipeline", Pipeline())
    monkeypatch.setattr(engine, "gpu_name", None)
    monkeypatch.setattr(engine.glb_pack, "compress", lambda raw: (raw, False))
    yield types.SimpleNamespace(cuda=cuda, order=order, models=modules["trellis2.models"], glb=glb, baked=baked)
    engine.probe.stop()


PICTURE = Image.new("RGBA", (16, 16), (9, 9, 9, 255))


# ── load ─────────────────────────────────────────────────────────────────────


def test_missing_weights_are_named(tmp_path):
    with pytest.raises(engine.LoadError, match="pipeline.json.* more; see download_weights.sh"):
        engine.load(str(tmp_path))


def test_a_machine_without_a_gpu_is_reported(gpu, tmp_path):
    fill_weights(tmp_path)
    gpu.cuda.is_available = lambda: False
    with pytest.raises(engine.LoadError, match="--gpus all"):
        engine.load(str(tmp_path))


def test_load_reads_every_model_from_the_weights_folder(gpu, tmp_path):
    fill_weights(tmp_path)
    engine.load(str(tmp_path))
    # The rasteriser goes first: o_voxel imports nvdiffrast when it is loaded.
    assert gpu.order[0] == "bake_raster"
    assert len(gpu.order) == 1 + len(UPSTREAM["args"]["models"])
    assert all(path.startswith("/") for path in gpu.order[1:])
    assert engine.gpu_name == "Test GPU" and engine._pipeline.on_gpu


def test_a_checkpoint_that_fails_never_reaches_the_hub(gpu, tmp_path, caplog):
    fill_weights(tmp_path)

    def broken(path):
        raise ImportError("No module named 'flex_gemm'")

    gpu.models.from_pretrained = broken
    with caplog.at_level(logging.ERROR, logger="trellis2"):
        with pytest.raises(pipeline_config.HubFallbackRefused):
            engine.load(str(tmp_path))
    assert "flex_gemm" in caplog.text


# ── generate ─────────────────────────────────────────────────────────────────


def test_generate_returns_the_grid_that_was_used(gpu):
    engine._pipeline.grid = 1280
    result = engine.generate(PICTURE, 1536, 7, sampler={"tex_slat": {"steps": 8}})
    assert result == engine.Result(b"glTF-raw", "OPAQUE", False, 1280)
    assert engine._pipeline.ran == {
        "seed": 7, "pipeline_type": "1536_cascade", "sparse_structure_sampler_params": {},
        "shape_slat_sampler_params": {}, "tex_slat_sampler_params": {"steps": 8},
    }


def test_the_mesh_is_simplified_and_baked_with_the_requested_settings(gpu):
    engine.generate(PICTURE, 512, 42, texture_size=1024, decimation_target=60_000)
    assert engine._pipeline.mesh.simplified_to == engine.MAX_RASTER_FACES
    assert (gpu.baked["texture_size"], gpu.baked["decimation_target"]) == (1024, 60_000)


def test_a_translucent_model_is_marked_as_blend(gpu):
    gpu.glb.material.baseColorTexture.putalpha(40)
    assert engine.generate(PICTURE, 512, 42).alpha_mode == "BLEND"
    assert gpu.glb.material.alphaMode == "BLEND"


def test_out_of_memory_frees_the_failed_attempt_first(gpu, monkeypatch):
    pipeline = engine._pipeline
    seen = []
    monkeypatch.setattr(gpu.cuda, "empty_cache", lambda: seen.append(leaked()))
    leaked = None

    def run(image, **kwargs):
        nonlocal leaked
        pipeline.models["flow"].device = "cuda"
        tensor = Model()
        leaked = weakref.ref(tensor)
        raise OutOfMemoryError("CUDA out of memory")

    pipeline.run = run
    with pytest.raises(engine.OutOfGpuMemory, match="resolution 1024"):
        engine.generate(PICTURE, 1024, 42)
    # The attempt's tensors were gone before the cache was emptied, and no model
    # stayed on the GPU.
    assert seen == [None]
    assert pipeline.models["flow"].device == "cpu"


def test_any_other_failure_also_takes_the_models_off_the_gpu(gpu):
    engine._pipeline.fail_with = RuntimeError("shape mismatch")
    with pytest.raises(RuntimeError, match="shape mismatch"):
        engine.generate(PICTURE, 512, 42)
    assert engine._pipeline.models["flow"].device == "cpu"


@pytest.mark.parametrize("alpha", [0, 100])
def test_a_picture_without_a_subject_says_so(gpu, alpha):
    with pytest.raises(engine.NoSubjectError, match="no subject"):
        engine.generate(Image.new("RGBA", (16, 16), (9, 9, 9, alpha)), 512, 42)


def test_another_error_in_the_crop_is_not_blamed_on_the_picture(gpu):
    def broken(image):
        raise RuntimeError("CUDA error")

    engine._pipeline.preprocess_image = broken
    with pytest.raises(RuntimeError, match="CUDA error"):
        engine.generate(PICTURE, 512, 42)


def test_a_one_pixel_subject_says_so(gpu):
    picture = Image.new("RGBA", (16, 16))
    picture.putpixel((5, 5), (9, 9, 9, 255))
    with pytest.raises(engine.NoSubjectError, match="too small"):
        engine.generate(picture, 512, 42)


@pytest.mark.parametrize("error,works", [
    (None, True), (OutOfMemoryError("full"), True), (RuntimeError("CUDA error: device-side assert"), False),
])
def test_gpu_works_runs_a_job_on_the_gpu(gpu, error, works):
    def ones(size, device):
        assert device == "cuda"
        if error:
            raise error
        return types.SimpleNamespace(add=lambda n: np.ones(size) + n)

    sys.modules["torch"].ones = ones
    assert engine.gpu_works() is works


def test_release_memory_works_without_torch(monkeypatch):
    monkeypatch.setitem(sys.modules, "torch", None)
    engine.release_memory()
