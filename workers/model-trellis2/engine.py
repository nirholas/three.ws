"""The GPU side of the service: load TRELLIS.2 once, then turn one image into a GLB.

torch and the TRELLIS.2 packages are imported inside the functions, so main.py
and the tests also run on a machine that has neither.

One job at a time: TRELLIS.2 moves its models between host and GPU memory while
it runs, so two jobs sharing the pipeline would pull models from under each other.
"""

from __future__ import annotations

import gc
import logging
import tempfile
from typing import NamedTuple, Optional

import glb_pack
import pipeline_config
from instance_health import trim_heap
from memory_probe import GIB, PhasePeaks
from request_policy import PIPELINE_TYPES, bake_params

log = logging.getLogger("trellis2")

# The largest face id that a float32 raster channel holds exactly.
MAX_RASTER_FACES = 16_777_216

# TRELLIS.2 pipeline methods, and the name each is logged under. The peak is
# logged as each stage ends, so if the kernel kills the process for using too
# much memory, the last line shows how far the job got.
PIPELINE_PHASES = {
    "preprocess_image": "preprocess",
    "get_cond": "condition",
    "sample_sparse_structure": "sample_structure",
    "sample_shape_slat": "sample_shape",
    "sample_shape_slat_cascade": "sample_shape",
    "sample_tex_slat": "sample_texture",
    "decode_shape_slat": "decode_shape",
    "decode_tex_slat": "decode_texture",
    "decode_latent": "decode",
}


class LoadError(RuntimeError):
    """The model cannot load for a reason the operator can fix. Safe to show."""


class OutOfGpuMemory(RuntimeError):
    """The GPU cannot hold a job of this size."""


class NoSubjectError(ValueError):
    """The picture has no subject to build a model from. Safe to show."""


class Result(NamedTuple):
    glb: bytes
    alpha_mode: str
    packed: bool
    grid: int  # the voxel grid really used; TRELLIS.2 lowers it for dense objects


_pipeline = None
gpu_name: Optional[str] = None
probe = PhasePeaks(
    on_exit=lambda name, peak: log.info("memory phase %s peaked at %.1f GiB", name, peak / GIB)
)


def load(weights_dir: str) -> None:
    """Load the pipeline from `weights_dir`. Blocking; takes minutes."""
    global _pipeline, gpu_name
    missing = pipeline_config.missing_weights(weights_dir)
    if missing:
        more = f" and {len(missing) - 3} more" if len(missing) > 3 else ""
        raise LoadError(
            f"model weights are missing: {', '.join(missing[:3])}{more}; see download_weights.sh"
        )
    import torch

    if not torch.cuda.is_available():
        raise LoadError("no NVIDIA GPU is visible; start the container with --gpus all")

    # First, because o_voxel imports nvdiffrast when it is loaded.
    import bake_raster

    bake_raster.install()
    import trellis2.models as t2_models
    from trellis2.pipelines import Trellis2ImageTo3DPipeline

    config_dir = tempfile.mkdtemp(prefix="trellis2-config-")
    pipeline_config.write_config_dir(weights_dir, config_dir)
    t2_models.from_pretrained = pipeline_config.local_only_loader(
        t2_models.from_pretrained, config_dir
    )
    log.info("loading TRELLIS.2 from %s", weights_dir)
    pipeline = Trellis2ImageTo3DPipeline.from_pretrained(config_dir)
    pipeline.cuda()
    for method, phase in PIPELINE_PHASES.items():
        probe.wrap(pipeline, method, phase)
    probe.start()
    gpu_name = torch.cuda.get_device_name(0)
    _pipeline = pipeline
    trim_heap()


def generate(
    image,
    resolution: int,
    seed: int,
    texture_size: Optional[int] = None,
    decimation_target: Optional[int] = None,
    sampler: Optional[dict] = None,
) -> Result:
    """Sample, bake to a PBR GLB, keep transparency, compress. Blocking."""
    import torch

    probe.reset()
    bake = bake_params(resolution, texture_size, decimation_target)
    try:
        with probe.phase("generate"):
            return _sample_and_bake(image, resolution, seed, bake, sampler or {})
    except torch.cuda.OutOfMemoryError:
        # Raised below, outside this block: until the block ends, the exception
        # keeps the failed job's tensors alive and nothing can be freed.
        pass
    finally:
        log.info(probe.describe())
        _park_models()
    release_memory()
    raise OutOfGpuMemory(f"not enough GPU memory at resolution {resolution}")


def _sample_and_bake(image, resolution: int, seed: int, bake: dict, sampler: dict) -> Result:
    import o_voxel

    prepared = _isolate_subject(image)
    outputs = _pipeline.run(
        prepared,
        seed=seed,
        pipeline_type=PIPELINE_TYPES[resolution],
        preprocess_image=False,
        # TRELLIS.2 merges these over the defaults in pipeline.json.
        sparse_structure_sampler_params=sampler.get("sparse_structure", {}),
        shape_slat_sampler_params=sampler.get("shape_slat", {}),
        tex_slat_sampler_params=sampler.get("tex_slat", {}),
    )
    mesh = outputs[0]
    del outputs
    grid = round(1 / float(mesh.voxel_size))
    log.info("decoded mesh: %d vertices, %d faces, grid %d",
             mesh.vertices.shape[0], mesh.faces.shape[0], grid)
    with probe.phase("simplify"):
        mesh.simplify(MAX_RASTER_FACES)
    with probe.phase("to_glb"):
        glb = o_voxel.postprocess.to_glb(
            vertices=mesh.vertices,
            faces=mesh.faces,
            attr_volume=mesh.attrs,
            coords=mesh.coords,
            attr_layout=mesh.layout,
            voxel_size=mesh.voxel_size,
            aabb=[[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]],
            decimation_target=bake["decimation_target"],
            texture_size=bake["texture_size"],
            remesh=True,
            remesh_band=1,
            remesh_project=0,
            verbose=False,
        )
    del mesh
    with probe.phase("export"):
        alpha_mode = glb_pack.blend_if_translucent(glb)
        raw = glb.export(file_type="glb", extension_webp=True)
    del glb
    with probe.phase("pack"):
        data, packed = glb_pack.compress(raw)
    return Result(data, alpha_mode, packed, grid)


def _isolate_subject(image):
    """Run TRELLIS.2's own crop and background removal.

    With nothing opaque in the picture it takes the minimum of an empty array
    and raises a ValueError, which would tell the caller nothing.
    """
    try:
        prepared = _pipeline.preprocess_image(image)
    except ValueError as exc:
        raise NoSubjectError("no subject was found in the image") from exc
    if 0 in prepared.size:
        raise NoSubjectError("the subject in the image is too small")
    return prepared


def _park_models() -> None:
    """Move every model back to host memory.

    TRELLIS.2 does this after each stage, but not when the stage raises, and a
    model left on the GPU takes memory from the next attempt.
    """
    if not getattr(_pipeline, "low_vram", False):
        return
    models = [*_pipeline.models.values(), _pipeline.image_cond_model, _pipeline.rembg_model]
    for model in models:
        if model is not None:
            model.cpu()


def gpu_works() -> bool:
    """Whether the GPU still runs a small job. After some CUDA errors, every
    later call in the process fails."""
    import torch

    try:
        return torch.ones(1, device="cuda").add(1).item() == 2
    except torch.cuda.OutOfMemoryError:
        return True
    except Exception as exc:  # noqa: BLE001 - whatever it is, no job can run
        log.error("the GPU check failed: %s", exc)
        return False


def release_memory() -> None:
    """Give a finished job's memory back to the GPU driver and the kernel."""
    gc.collect()
    try:
        import torch
    except ImportError:
        torch = None
    if torch is not None and torch.cuda.is_available():
        torch.cuda.empty_cache()
        torch.cuda.ipc_collect()
    trim_heap()
