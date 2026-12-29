"""Request rules: mode, prompt, sampler settings, seed and decimation.

Stdlib only, so the tests need no GPU, weights or TripoSG source.

  image     one photo, 50 sampler steps at guidance 7.0
  scribble  a drawing and a prompt, 16 steps at guidance 0

The numbers are TripoSG's own defaults, from scripts/inference_triposg.py and
scripts/inference_triposg_scribble.py.
"""

from __future__ import annotations

IMAGE_MODE = "image"
SCRIBBLE_MODE = "scribble"
MODES = (IMAGE_MODE, SCRIBBLE_MODE)

# The flash decoder has licences that forbid commercial use and use in some
# countries. The Dockerfile leaves it out, so it must stay off.
USE_FLASH_DECODER = False

IMAGE_STEPS = 50
IMAGE_GUIDANCE = 7.0

# The scribble checkpoint is CFG-distilled: guidance is built in, so the scale
# must stay 0.
SCRIBBLE_STEPS = 16
SCRIBBLE_GUIDANCE = 0.0
DEFAULT_SCRIBBLE_CONFIDENCE = 0.4
# Upstream uses a 256 grid (depth 8) for this checkpoint.
SCRIBBLE_OCTREE_DEPTH = 8


class PromptRequired(ValueError):
    """Scribble mode was requested with no prompt."""


def resolve_mode(raw) -> str:
    """The mode to run. Anything unknown runs image mode; the response names
    the mode used."""
    if isinstance(raw, str) and raw.strip().lower() in MODES:
        return raw.strip().lower()
    return IMAGE_MODE


def resolve_prompt(mode: str, raw) -> str:
    """The trimmed prompt. Scribble mode needs one; the image pipeline takes no
    text, so image mode drops it."""
    prompt = raw.strip() if isinstance(raw, str) else ""
    if mode == SCRIBBLE_MODE:
        if not prompt:
            raise PromptRequired(
                "scribble mode is prompt-conditioned: supply a prompt naming what the sketch depicts"
            )
        return prompt
    return ""


def pipeline_settings(
    mode: str,
    *,
    prompt: str = "",
    scribble_confidence: float = DEFAULT_SCRIBBLE_CONFIDENCE,
) -> dict:
    """Keyword arguments for the pipeline call, without the image and the
    random generator."""
    if mode == SCRIBBLE_MODE:
        return {
            "prompt": prompt,
            "num_inference_steps": SCRIBBLE_STEPS,
            "guidance_scale": SCRIBBLE_GUIDANCE,
            "attention_kwargs": {
                "cross_attention_scale": 1.0,
                "cross_attention_2_scale": scribble_confidence,
            },
            "use_flash_decoder": USE_FLASH_DECODER,
            "dense_octree_depth": SCRIBBLE_OCTREE_DEPTH,
            "hierarchical_octree_depth": SCRIBBLE_OCTREE_DEPTH,
        }
    return {
        "num_inference_steps": IMAGE_STEPS,
        "guidance_scale": IMAGE_GUIDANCE,
        "use_flash_decoder": USE_FLASH_DECODER,
    }


DEFAULT_SEED = 0
SEED_MAX = 4_294_967_295


def should_decimate(face_count: int, target_faces: int | None) -> bool:
    """Reduce only a mesh that is over the budget the caller asked for."""
    return bool(target_faces) and face_count > target_faces
