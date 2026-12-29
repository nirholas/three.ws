"""Surface normals for AniGen from Marigold, in place of DSINE.

AniGen conditions on a normal map of the picture. Upstream makes it with DSINE,
whose licence allows only non-commercial use, and fetches that from an unpinned
GitHub branch at load time. patch_anigen.py replaces that one call with
load_normal_estimator(). The model here is Marigold normals
(prs-eth/marigold-normals-lcm-v0-1, Apache-2.0), read from ckpts/.

The axes must match what AniGen was trained on:
  Marigold  x right, y up, z toward the viewer.
  DSINE     OpenCV camera axes (x right, y down, z forward), each normal
            pointing along its view ray. That is (-x, y, z) in Marigold's axes.
AniGen's estimate_normal negates x of what infer_pil returns and maps [-1, 1]
to [0, 1]. So infer_pil returns DSINE's axes, and a surface facing the camera
ends up as (0.5, 0.5, 1.0), the colour AniGen itself uses for "no normals".
"""

from __future__ import annotations

import os

NORMALS_MODEL_PATH = os.path.join("ckpts", "marigold-normals-lcm-v0-1")
# The checkpoint is distilled for 1 to 4 steps. Four steps and an ensemble give
# a cleaner map than one pass.
DENOISING_STEPS = 4
ENSEMBLE_SIZE = 5
PROCESSING_RESOLUTION = 768
SEED = 0


def to_dsine_frame(normals):
    """Marigold's (x right, y up, z to viewer) to DSINE's (-x, y, z).

    `normals` is (B, 3, H, W), a torch tensor or a numpy array."""
    out = normals.clone() if hasattr(normals, "clone") else normals.copy()
    out[:, 0] = -out[:, 0]
    return out


class MarigoldNormalPredictor:
    """Stands in for the DSINE predictor AniGen calls: infer_pil(image) returns
    a (1, 3, H, W) float tensor in DSINE's axes at the image's own size."""

    def __init__(self, pipe, device: str):
        self.pipe = pipe
        self.device = device

    def infer_pil(self, image):
        import torch

        generator = torch.Generator(device=self.device).manual_seed(SEED)
        with torch.no_grad():
            out = self.pipe(
                image,
                num_inference_steps=DENOISING_STEPS,
                ensemble_size=ENSEMBLE_SIZE,
                processing_resolution=PROCESSING_RESOLUTION,
                match_input_resolution=True,
                generator=generator,
                output_type="pt",
            )
        return to_dsine_frame(out.prediction.float())


def load_normal_estimator(device: str = "cuda") -> MarigoldNormalPredictor:
    if not os.path.isdir(NORMALS_MODEL_PATH):
        raise FileNotFoundError(
            f"no normal estimator at {os.path.abspath(NORMALS_MODEL_PATH)}; run download_weights.py"
        )
    import torch
    from diffusers import MarigoldNormalsPipeline

    pipe = MarigoldNormalsPipeline.from_pretrained(
        NORMALS_MODEL_PATH, variant="fp16", torch_dtype=torch.float16, local_files_only=True
    )
    pipe.to(device)
    pipe.set_progress_bar_config(disable=True)
    return MarigoldNormalPredictor(pipe, device)
