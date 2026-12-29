"""Request rules for the rembg worker: model names, caller errors, how long
finished tasks are kept, and whether a removal produced a usable cut-out.

Stdlib only, so the tests run without the models: python test_rembg_policy.py
"""

from __future__ import annotations

CANONICAL_MODELS = (
    "u2net",
    "isnet-general-use",
    "u2net_human_seg",
    "silueta",
    "birefnet-general-lite",
)
DEFAULT_MODEL = "isnet-general-use"

# birefnet-general-lite keeps hair and other soft edges that the rest blur, but
# is several times slower on a CPU, so callers ask for it by name.
MODEL_ALIASES = {
    "isnet": "isnet-general-use",
    "birefnet": "birefnet-general-lite",
}

# A task is terminal once it reaches one of these; anything else is still in
# flight and is never evicted, however old it looks.
TERMINAL_STATUSES = ("done", "failed")

# How long a finished task stays in memory, and the ceiling on the task map.
# Without them the map would grow for as long as the service runs.
TASK_RETENTION_S = 3600.0
MAX_TASKS = 2000


class SourceImageError(ValueError):
    """The caller's image could not be fetched or decoded.

    The message is returned to the caller, so it must be safe to show and say
    what is wrong with the image.
    """


def canonical_model(name: str, fallback: str = DEFAULT_MODEL) -> str:
    """Resolve a caller-supplied model name to a name rembg actually knows.

    Unknown names use the fallback instead of failing. The response names the
    model that ran.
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


# Limits for a usable result: the share of the frame that is still opaque.
MASK_CUTOFF = 128
NO_SUBJECT_COVERAGE = 0.002
WHOLE_FRAME_COVERAGE = 0.96


def mask_verdict(alpha_histogram: list) -> tuple:
    """Did the removal produce a usable cut-out? Returns ``(ok, reason)``.

    ``alpha_histogram`` is the 256-bin histogram of the result's alpha channel
    (PIL's ``image.getchannel("A").histogram()``). A result with no subject
    (under 0.2% of the frame at alpha 128 or more) is ``"empty"``; one that kept
    96% or more of the frame cut nothing away and is ``"whole_frame"``.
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
            "try a photo with more background around the subject"
        )
    return (
        "background removal found no subject; "
        "try a photo of one object against a plain background"
    )
