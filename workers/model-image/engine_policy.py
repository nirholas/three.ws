"""Every decision that shapes a generation, kept free of torch, CUDA and GCP so
it is unit tested on any machine (test_engine_policy.py).

The engine serves one open-weights text-to-image model per deployment, picked
by IMAGE_MODEL. Both candidates are distilled few-step models that fit a 24 GB
NVIDIA L4 with room to spare; the evaluation that chose between them is
docs/nvidia/evals/image-engine-2026-12-08.md.
"""

from __future__ import annotations

import re
import secrets
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Optional


@dataclass(frozen=True)
class ModelSpec:
    key: str
    # The Hugging Face repo the weights are synced from (cloudbuild.weights.yaml)
    # and the diffusers pipeline class that loads the tree.
    hf_repo: str
    pipeline_class: str
    steps: int
    # None leaves the pipeline's own default (Sana Sprint's embedded guidance).
    guidance_scale: Optional[float]
    publisher: str
    license: str
    # Pipeline config flags model_index.json carries beside its components.
    # The streamed loader builds the pipeline from components only, so these
    # are re-registered after load (FLUX.2 klein marks itself step-distilled).
    pipeline_config: tuple[tuple[str, object], ...] = ()
    # The pinned upstream commit cloudbuild.weights.yaml syncs.
    hf_revision: str = ""


MODELS: dict[str, ModelSpec] = {
    # NVIDIA's own model: SANA-Sprint, a 1.6B linear-attention DiT distilled to
    # one to four steps. Code and weights Apache-2.0; the text encoder is
    # Gemma-2-2B-IT under the Gemma Terms of Use.
    "sana-sprint-1.6b": ModelSpec(
        key="sana-sprint-1.6b",
        hf_repo="Efficient-Large-Model/Sana_Sprint_1.6B_1024px_diffusers",
        pipeline_class="SanaSprintPipeline",
        steps=2,
        guidance_scale=None,
        publisher="NVIDIA",
        license="Apache-2.0 (text encoder: Gemma Terms of Use)",
        hf_revision="19683c58b7ea290e55cedd8950ae1d86ada7ef96",
    ),
    # Black Forest Labs FLUX.2 [klein] 4B, step-distilled to four steps,
    # Apache-2.0. The same model family the hosted NIM rung serves.
    "flux2-klein-4b": ModelSpec(
        key="flux2-klein-4b",
        hf_repo="black-forest-labs/FLUX.2-klein-4B",
        pipeline_class="Flux2KleinPipeline",
        steps=4,
        guidance_scale=1.0,
        publisher="Black Forest Labs",
        license="Apache-2.0",
        pipeline_config=(("is_distilled", True),),
        hf_revision="e7b7dc27f91deacad38e78976d1f2b499d76a294",
    ),
}

DEFAULT_MODEL = "sana-sprint-1.6b"


def weights_uri(bucket: str, spec: ModelSpec) -> str:
    """The tree in the shared weights bucket: never fetched from the Hub at
    request time or at boot, only by cloudbuild.weights.yaml."""
    return f"gs://{bucket}/image/{spec.key}"


def model_spec(key: Optional[str]) -> ModelSpec:
    """The spec for IMAGE_MODEL; an unknown key is a deploy error, raised loudly
    at boot rather than serving a model nobody evaluated."""
    k = (key or DEFAULT_MODEL).strip().lower()
    if k not in MODELS:
        raise ValueError(f"unknown IMAGE_MODEL {key!r}; expected one of {sorted(MODELS)}")
    return MODELS[k]


# Width x height per aspect ratio: about one megapixel, both sides multiples of
# 64, inside both models' trained resolution sets. The ratios are the ones the
# Forge reference ladder sends (api/_mcp3d/text-to-image.js).
ASPECT_DIMS: dict[str, tuple[int, int]] = {
    "1:1": (1024, 1024),
    "16:9": (1344, 768),
    "9:16": (768, 1344),
    "4:3": (1152, 896),
    "3:4": (896, 1152),
    "3:2": (1216, 832),
    "2:3": (832, 1216),
}


def dims_for(aspect_ratio: Optional[str]) -> tuple[int, int]:
    ar = (aspect_ratio or "1:1").strip()
    if ar not in ASPECT_DIMS:
        raise ValueError(f"aspect_ratio must be one of {', '.join(ASPECT_DIMS)}")
    return ASPECT_DIMS[ar]


SEED_MAX = 2**32 - 1


def resolve_seed(seed: Optional[int], rand=secrets.randbelow) -> int:
    """The caller's seed, or a fresh one. Always returned to the caller, so any
    image can be regenerated exactly."""
    if seed is None:
        return rand(SEED_MAX + 1)
    if isinstance(seed, bool) or not isinstance(seed, int) or seed < 0 or seed > SEED_MAX:
        raise ValueError(f"seed must be an integer from 0 to {SEED_MAX}")
    return seed


PROMPT_MAX = 2000
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def clean_prompt(prompt) -> str:
    if not isinstance(prompt, str):
        raise ValueError("prompt must be a string")
    text = _CONTROL.sub(" ", prompt).strip()
    if not text:
        raise ValueError("prompt is empty")
    if len(text) > PROMPT_MAX:
        raise ValueError(f"prompt is longer than {PROMPT_MAX} characters")
    return text


def object_key(now: datetime, uid: str, shadow: bool = False) -> str:
    """Where the PNG is stored. Shadow runs (measured, never served) live under
    their own prefix so a bucket lifecycle rule can expire them separately."""
    if not re.fullmatch(r"[0-9a-f]{32}", uid or ""):
        raise ValueError("uid must be 32 lowercase hex characters")
    day = now.astimezone(timezone.utc).strftime("%Y/%m/%d")
    lane = "shadow" if shadow else "served"
    return f"reference-images/selfhost/{lane}/{day}/{uid}.png"


def public_url(bucket: str, key: str) -> str:
    return f"https://storage.googleapis.com/{bucket}/{key}"
