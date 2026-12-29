"""Load the TripoSG pipelines and run them. Everything that needs the GPU is here.

torch and the TripoSG source are imported when first used, so the service and
its tests can be imported without them.
"""

from __future__ import annotations

import io
import logging
import os
import tempfile

import numpy as np
import trimesh
from PIL import Image

from decimate import decimate
from request_policy import SCRIBBLE_MODE, pipeline_settings, should_decimate

log = logging.getLogger("triposg.model")


class WeightsMissing(RuntimeError):
    """A weights folder is empty or not mounted. Safe to show to callers."""


class NoShapeFound(RuntimeError):
    """The model's output holds no surface. Safe to show to callers."""


def gpu_name() -> str | None:
    """None without a GPU, and when torch is broken: /health must still answer."""
    try:
        import torch

        return torch.cuda.get_device_name(0) if torch.cuda.is_available() else None
    except Exception:  # noqa: BLE001, the model load reports the cause
        return None


def _load(pipeline_cls, weights_dir: str, mode: str):
    import torch

    # Without this check diffusers takes a missing folder for a Hugging Face
    # model name, and the error does not mention the folder.
    if not os.path.isfile(os.path.join(weights_dir, "model_index.json")):
        log.error("no model_index.json in %s", weights_dir)
        raise WeightsMissing(f"the weights for {mode} mode are not installed on this server")
    log.info("loading %s weights from %s", mode, weights_dir)
    return pipeline_cls.from_pretrained(weights_dir).to("cuda", torch.float16)


def prepare_photo(img: Image.Image) -> Image.Image:
    """Upstream's preprocessing: crop to the subject, centre it, white
    background. It wants a file path. `img` must have a usable alpha channel
    (see matte.py), or upstream would call the background remover we do not load."""
    from image_process import prepare_image

    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "photo.png")
        img.save(path, format="PNG")
        return prepare_image(path, bg_color=np.array([1.0, 1.0, 1.0]), rmbg_net=None)


def simplify(mesh: trimesh.Trimesh, target_faces: int | None) -> trimesh.Trimesh:
    if not should_decimate(len(mesh.faces), target_faces):
        return mesh
    return trimesh.Trimesh(*decimate(mesh.vertices, mesh.faces, target_faces))


class TripoSG:
    """Not safe to call from two threads: a pipeline keeps the state of the
    current run on itself. main.py runs one job at a time."""

    def __init__(self, weights_dir: str, scribble_weights_dir: str):
        self._weights_dir = weights_dir
        self._scribble_weights_dir = scribble_weights_dir
        self._image_pipe = None
        self._scribble_pipe = None

    @property
    def scribble_loaded(self) -> bool:
        return self._scribble_pipe is not None

    def load(self) -> None:
        """Load the image pipeline. The scribble one loads on first use."""
        from triposg.pipelines.pipeline_triposg import TripoSGPipeline

        self._image_pipe = _load(TripoSGPipeline, self._weights_dir, "image")

    def _scribble(self):
        if self._scribble_pipe is None:
            from triposg.pipelines.pipeline_triposg_scribble import TripoSGScribblePipeline

            self._scribble_pipe = _load(
                TripoSGScribblePipeline, self._scribble_weights_dir, SCRIBBLE_MODE
            )
        return self._scribble_pipe

    def generate(
        self,
        mode: str,
        image: Image.Image,
        *,
        prompt: str,
        scribble_confidence: float,
        seed: int,
        target_faces: int | None,
    ) -> bytes:
        """One mesh as GLB bytes. `image` is a cutout in image mode and a
        drawing on white in scribble mode."""
        import torch

        if mode == SCRIBBLE_MODE:
            pipe = self._scribble()
        else:
            pipe = self._image_pipe
            image = prepare_photo(image)
        settings = pipeline_settings(mode, prompt=prompt, scribble_confidence=scribble_confidence)
        generator = torch.Generator(device="cuda").manual_seed(seed)
        try:
            with torch.no_grad():
                vertices, faces = pipe(image=image, generator=generator, **settings).samples[0]
        except AttributeError as exc:
            # Without a surface, upstream has None for the vertices and calls
            # None.astype.
            if exc.obj is None and exc.name == "astype":
                raise NoShapeFound("the model found no shape; try another picture or seed") from exc
            raise
        mesh = trimesh.Trimesh(vertices.astype(np.float32), np.ascontiguousarray(faces))
        buf = io.BytesIO()
        simplify(mesh, target_faces).export(buf, file_type="glb")
        return buf.getvalue()
