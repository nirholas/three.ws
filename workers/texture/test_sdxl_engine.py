"""How the models are loaded and shared, with stand-ins for torch and diffusers.
The real ones need a GPU and are not tested."""

import contextlib
import sys
import threading
import time
import types

import pytest
from PIL import Image

import sdxl_engine

IMG = Image.new("RGB", (8, 8))


class Pipe:
    running = 0
    overlaps = 0

    def __init__(self, name, log):
        self.name, self.log, self.unet, self.vae = name, log, object(), object()

    def enable_model_cpu_offload(self):
        self.log.append((self.name, "offload"))

    def maybe_free_model_hooks(self):
        self.log.append((self.name, "free"))

    def __call__(self, **kwargs):
        Pipe.running += 1
        Pipe.overlaps += Pipe.running > 1
        time.sleep(0.02)
        Pipe.running -= 1
        self.log.append((self.name, "run"))
        return types.SimpleNamespace(images=[IMG])


@pytest.fixture
def log(monkeypatch):
    log = []

    def model(name):
        class Model:
            @staticmethod
            def from_pretrained(repo, **kwargs):
                log.append((name, "load", kwargs))
                return Pipe(name, log)

            @staticmethod
            def from_pipe(pipe, **kwargs):
                log.append((name, "from_pipe", pipe.name, kwargs))
                return Pipe(name, log)
        return Model

    generator = types.SimpleNamespace(manual_seed=lambda seed: seed)
    monkeypatch.setitem(sys.modules, "torch", types.SimpleNamespace(
        float16="float16", Generator=lambda device: generator,
        cuda=types.SimpleNamespace(is_available=lambda: True)))
    monkeypatch.setitem(sys.modules, "diffusers", types.SimpleNamespace(
        ControlNetModel=model("controlnet"), AutoencoderKL=model("vae"),
        StableDiffusionXLControlNetPipeline=model("views"),
        StableDiffusionXLInpaintPipeline=model("inpaint"), StableDiffusionXLPipeline=model("tile")))
    monkeypatch.setattr(sdxl_engine.tileable, "seamless_convs", lambda *a, **k: contextlib.nullcontext(0))
    Pipe.running = Pipe.overlaps = 0
    return log


def test_weights_are_half_precision_safetensors(log):
    engine = sdxl_engine.SdxlEngine()
    engine.load()
    engine.inpaint(IMG, IMG, "p", "n", 0.5, 1)
    loads = [entry for entry in log if entry[1] == "load"]
    assert [name for name, *_ in loads] == ["controlnet", "vae", "views", "vae", "inpaint"]
    for name, _, kwargs in loads:
        assert kwargs["dtype"] == "float16" and kwargs["use_safetensors"] is True
        assert kwargs.get("variant") == (None if name == "vae" else "fp16")


def test_a_tile_leaves_the_shared_modules_in_half_precision_and_off_the_gpu(log):
    engine = sdxl_engine.SdxlEngine()
    engine.load()
    engine.paint_tile("p", "n", "both", 1, 10, 7.0)
    engine.paint_tile("p", "n", "both", 1, 10, 7.0)
    # Without a dtype, from_pipe converts the modules it shares to float32.
    assert [e for e in log if e[1] == "from_pipe"] == [("tile", "from_pipe", "views", {"dtype": "float16"})]
    assert ("tile", "offload") not in log
    assert log[-2:] == [("tile", "run"), ("views", "free")]


def test_one_run_at_a_time(log):
    engine = sdxl_engine.SdxlEngine()
    engine.load()
    jobs = [lambda: engine.paint_view(IMG, "p", "n", 8, 0), lambda: engine.inpaint(IMG, IMG, "p", "n", 0.5, 0),
            lambda: engine.paint_tile("p", "n", "x", 0, 10, 7.0)] * 3
    threads = [threading.Thread(target=job) for job in jobs]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert Pipe.overlaps == 0 and sum(e[1] == "run" for e in log) == 9


def test_without_a_gpu_it_stops_before_downloading(log):
    sys.modules["torch"].cuda.is_available = lambda: False
    with pytest.raises(RuntimeError, match="BACKEND=space"):
        sdxl_engine.SdxlEngine().load()
    assert log == []
