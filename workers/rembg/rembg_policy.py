"""Pure request policy for the rembg worker: model-name resolution, caller-error
typing, and in-memory task retention.

Deliberately stdlib-only (no FastAPI, no PIL, no onnxruntime, no google-cloud),
so every rule here can be exercised without the ONNX weights or GCP credentials:

    python3 workers/rembg/test_rembg_policy.py

The same file runs as a gate inside the Docker build (see Dockerfile).
"""

from __future__ import annotations

from typing import Iterable

# Canonical rembg model names. The friendly aliases keep the public API contract
# stable for callers that still send "rmbg2" / "isnet" (names this service
# advertised before it ran on rembg); both resolve to rembg's general-purpose
# model. api/forge-rembg.js still accepts and forwards them, and "birefnet" is
# the short name for the BiRefNet quality tier below.
CANONICAL_MODELS = (
    "u2net",
    "isnet-general-use",
    "u2net_human_seg",
    "silueta",
    "birefnet-general-lite",
)
DEFAULT_MODEL = "isnet-general-use"

# birefnet-general-lite is the quality tier, not the default. BiRefNet resolves
# hair strands and thin silhouette edges that the DIS/U2Net family smears into a
# halo, which is exactly what the image-to-3D lanes reconstruct geometry from.
# It costs real time on a CPU instance: measured on 4 threads with the pinned
# onnxruntime, one 677x1024 removal takes 6.0 s against isnet-general-use's
# 1.0 s, and its weights are 214 MB against isnet's 170 MB. Callers that care
# about the edge (a person, fur, foliage, anything with a soft boundary) ask for
# it by name; everything else keeps the fast default.
MODEL_ALIASES = {
    "rmbg2": DEFAULT_MODEL,
    "isnet": DEFAULT_MODEL,
    "birefnet": "birefnet-general-lite",
}

# A task is terminal once it reaches one of these; anything else is still in
# flight and is never evicted, however old it looks.
TERMINAL_STATUSES = ("done", "failed")

# How long a finished task stays pollable, and the hard ceiling on the task map.
# The service runs with min-instances=1, so an instance lives for weeks and an
# unbounded dict is a slow leak. Callers poll for seconds, so an hour is orders
# of magnitude more than any client needs.
TASK_RETENTION_S = 3600.0
MAX_TASKS = 2000


class SourceImageError(ValueError):
    """The caller's image could not be fetched or decoded.

    Carries a message that is safe and useful to hand back: the fault is in the
    submitted URL or file, not in this service, so answering with an opaque
    "internal error (ref ...)" would send the caller looking in the wrong place.
    """


def canonical_model(name: str, fallback: str = DEFAULT_MODEL) -> str:
    """Resolve a caller-supplied model name to a name rembg actually knows.

    Unknown names fall back rather than 400, because a background-removal call
    with a stale model name still has an obviously right thing to do.
    """
    resolved = (name or "").strip()
    resolved = MODEL_ALIASES.get(resolved, resolved)
    return resolved if resolved in CANONICAL_MODELS else fallback


def prune_tasks(
    tasks: dict,
    now: float,
    retention_s: float = TASK_RETENTION_S,
    max_tasks: int = MAX_TASKS,
) -> list:
    """Evict finished tasks from ``tasks`` in place. Returns the evicted ids.

    Two rules, in order: drop anything terminal that finished longer ago than
    ``retention_s``, then, if the map is still over ``max_tasks``, drop the
    oldest terminal tasks until it fits. Queued and running tasks are never
    dropped, so a burst of slow work can push the map past the ceiling rather
    than lose a job someone is still waiting on.
    """
    finished = [
        (task.get("finished_at", now), task_id)
        for task_id, task in tasks.items()
        if task.get("status") in TERMINAL_STATUSES
    ]
    finished.sort()

    expired = {task_id for finished_at, task_id in finished if now - finished_at >= retention_s}
    evictable = [task_id for _, task_id in finished if task_id not in expired]
    overflow = len(tasks) - len(expired) - max_tasks

    removed = [task_id for _, task_id in finished if task_id in expired]
    if overflow > 0:
        removed.extend(evictable[:overflow])
    for task_id in removed:
        tasks.pop(task_id, None)
    return removed


def gpu_providers(available: Iterable[str]) -> list:
    """The accelerated ONNX Runtime providers present in ``available``.

    rembg runs on ONNX Runtime, so the providers this build ships are the honest
    answer to "is this instance accelerated". The CPU build also advertises
    AzureExecutionProvider, which is not acceleration, so match by name.
    """
    accelerated = (
        "CUDAExecutionProvider",
        "TensorrtExecutionProvider",
        "ROCMExecutionProvider",
        "MIGraphXExecutionProvider",
        "DmlExecutionProvider",
        "CoreMLExecutionProvider",
    )
    return [name for name in available if name in accelerated]


# Result checks, the same limits the browser's photo check uses
# (THRESHOLDS in src/forge-photo-prep/core.js), so a removal judged failed on
# the device is judged failed here too. Calibrated on the ten-photo bench in
# docs/forge-photo-prep.md: real subjects cover 4% to 52% of the frame.
MASK_CUTOFF = 128
NO_SUBJECT_COVERAGE = 0.002
WHOLE_FRAME_COVERAGE = 0.96


def mask_verdict(alpha_histogram: list) -> tuple:
    """Did the removal produce a usable cut-out? Returns ``(ok, reason)``.

    ``alpha_histogram`` is the 256-bin histogram of the result's alpha channel
    (PIL's ``image.getchannel("A").histogram()``). A result with no subject
    (under 0.2% of the frame at alpha 128 or more) is ``"empty"``; one that kept
    96% or more of the frame cut nothing away and is ``"whole_frame"``. Either
    way the cut-out would only mislead the 3D lane, so the task fails and the
    caller goes on with the original photo.
    """
    total = sum(alpha_histogram)
    subject = sum(alpha_histogram[MASK_CUTOFF:])
    coverage = subject / total if total else 0.0
    if coverage < NO_SUBJECT_COVERAGE:
        return False, "empty"
    if coverage >= WHOLE_FRAME_COVERAGE:
        return False, "whole_frame"
    return True, None


def removal_failure_message(reason: str) -> str:
    """The task error for a failed removal: what happened and what to do."""
    if reason == "whole_frame":
        return (
            "background removal kept the whole picture, so nothing was cut away; "
            "use the original photo (the 3D engine separates the subject itself)"
        )
    return (
        "background removal found no subject; use the original photo, "
        "or retake it with one object against a plain background"
    )
