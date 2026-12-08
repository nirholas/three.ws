"""NVIDIA Kimodo sampler: text prompt -> SOMA global joint positions.

Wraps nv-tlabs/kimodo (code Apache-2.0) with the one checkpoint this platform
may serve: `Kimodo-SOMA-SEED-v1.1` (NVIDIA Open Model License, "Models are
commercially usable"). Kimodo's own default is a different checkpoint
(`kimodo-soma-rp`), so the model is always named explicitly and the name is
checked before load.

Everything torch/kimodo-specific is imported inside the methods, so this module
imports cleanly where the GPU stack is absent (the worker's tests).

Weights come from the GCS FUSE mount, never the network: the tree that
stage_weights.py builds (layout in kimodo_weights.py). Before loading, the
sampler proves the tree matches this code's pins (kimodo_weights.verify_tree)
and streams the large files into the page cache sequentially
(kimodo_weights.warm_page_cache), then loads with HF_HUB_OFFLINE set, so a
missing file is a loud load error rather than a download at request time.
"""

from __future__ import annotations

import logging
import os

import numpy as np

from kimodo_weights import verify_tree, warm_page_cache

log = logging.getLogger("kimodo.sampler")

# The one Kimodo checkpoint work order 872 cleared for hosting. Kimodo-SMPLX-RP-v1
# is under NVIDIA's research-only R&D license and is never loaded; every other
# variant (the RP and G1 checkpoints) stays out until it is evaluated on its own.
KIMODO_MODEL = "Kimodo-SOMA-SEED-v1.1"
ALLOWED_MODELS = frozenset({KIMODO_MODEL})

# Generation settings, the same as the defaults of kimodo's own generate.py for
# a SOMA model: 100 DDIM steps, separated classifier-free guidance at [2, 2]
# (text, constraint), foot-skate post-processing on.
DENOISING_STEPS = int(os.environ.get("KIMODO_DENOISING_STEPS", "100"))
CFG_WEIGHT = [2.0, 2.0]
CFG_TYPE = "separated"


def _silent(iterable, *args, **kwargs):
    """A no-op progress bar: kimodo's tqdm default would write to the logs per step."""
    return iterable


class KimodoSampler:
    def __init__(self, weights_dir: str, device: str = "cuda", model_name: str = KIMODO_MODEL):
        if model_name not in ALLOWED_MODELS:
            raise ValueError(f"{model_name} is not cleared for hosting; only {KIMODO_MODEL} may be served")
        self.weights_dir = weights_dir
        self.checkpoint_dir = os.path.join(weights_dir, "checkpoints")
        self.text_encoders_dir = os.path.join(weights_dir, "text-encoders")
        self.device = device
        self.model_name = model_name
        self._model = None
        self.fps = 30
        self._load()

    def _load(self) -> None:
        # kimodo reads its loader settings from the environment. Pin them to the
        # mounted weights, a local text encoder (its "auto" mode would probe a
        # text-encoder HTTP service first), and no network.
        os.environ["CHECKPOINT_DIR"] = self.checkpoint_dir
        os.environ["TEXT_ENCODERS_DIR"] = self.text_encoders_dir
        os.environ["TEXT_ENCODER_MODE"] = "local"
        os.environ["LOCAL_CACHE"] = "true"
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
        manifest = verify_tree(self.weights_dir)
        warm = warm_page_cache(self.weights_dir, manifest)
        log.info(
            "weights ok (%d files); warmed %d files, %.1f GB in %.0f s",
            len(manifest["files"]), warm["files"], warm["bytes"] / 1e9, warm["seconds"],
        )

        from kimodo import load_model
        from kimodo.tools import disable_tf32

        # NGC PyTorch images turn TF32 on for Ampere+ GPUs; kimodo's benchmark
        # scripts turn it off because its rounding adds frame-to-frame jitter
        # that reads as foot skate. Same here, and it keeps seeded runs stable.
        disable_tf32()
        model, resolved = load_model(
            self.model_name,
            device=self.device,
            default_family="Kimodo",
            return_resolved_name=True,
        )
        self._model = model
        self.fps = int(getattr(model, "fps", 30))
        log.info("%s ready on %s (resolved %s, fps=%d, steps=%d)", self.model_name, self.device, resolved, self.fps, DENOISING_STEPS)

    def sample(self, prompt: str, n_frames: int, seed: int | None = None) -> np.ndarray:
        """Text -> (n_frames, J, 3) global joint positions at `self.fps`.

        J is 77 (somaskel77, what kimodo returns for SOMA models) or 30.
        A `seed` makes the result reproducible for the same prompt and length.
        """
        import torch
        from kimodo.tools import seed_everything

        if seed is not None:
            # deterministic=True also pins cuDNN's algorithm choice, so the same
            # prompt, length and seed reproduce the same motion on one GPU type.
            seed_everything(int(seed), deterministic=True)
        with torch.no_grad():
            output = self._model(
                prompt,
                int(n_frames),
                num_denoising_steps=DENOISING_STEPS,
                cfg_weight=CFG_WEIGHT,
                cfg_type=CFG_TYPE,
                post_processing=True,
                return_numpy=True,
                progress_bar=_silent,
            )
        return first_sample_positions(output["posed_joints"])


def first_sample_positions(posed_joints) -> np.ndarray:
    """Kimodo returns `posed_joints` as (B, T, J, 3) for a batch or (T, J, 3)
    for one motion; the worker generates one motion per request."""
    arr = np.asarray(posed_joints, dtype=np.float64)
    if arr.ndim == 4:
        if arr.shape[0] < 1:
            raise ValueError("Kimodo returned an empty batch")
        arr = arr[0]
    if arr.ndim != 3 or arr.shape[-1] != 3:
        raise ValueError(f"unexpected Kimodo posed_joints shape {np.shape(posed_joints)}")
    return arr
