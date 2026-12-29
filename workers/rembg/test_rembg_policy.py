"""Tests for rembg_policy.py. Stdlib only, no models: python test_rembg_policy.py"""

from __future__ import annotations

import sys

from rembg_policy import (
    CANONICAL_MODELS,
    DEFAULT_MODEL,
    MAX_TASKS,
    SourceImageError,
    canonical_model,
    mask_verdict,
    prune_tasks,
    removal_failure_message,
)

PASS = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


def task(status: str, finished_at: float = None, created_at: float = 0.0) -> dict:
    entry = {"status": status, "created_at": created_at}
    if finished_at is not None:
        entry["finished_at"] = finished_at
    return entry


# ── model resolution ────────────────────────────────────────────────────────

for name in CANONICAL_MODELS:
    check(f"canonical name survives: {name}", canonical_model(name) == name)

check("short name isnet resolves", canonical_model("isnet") == "isnet-general-use")
check("short name birefnet resolves to the lite weights",
      canonical_model("birefnet") == "birefnet-general-lite")
# BiRefNet is several times slower, so it must not become the default by accident.
check("the default stays the fast model", DEFAULT_MODEL == "isnet-general-use")
check("birefnet is reachable but not the default",
      "birefnet-general-lite" in CANONICAL_MODELS and DEFAULT_MODEL != "birefnet-general-lite")
check("whitespace is trimmed", canonical_model("  u2net  ") == "u2net")
check("unknown name falls back", canonical_model("segment-anything") == DEFAULT_MODEL)
check("empty name falls back", canonical_model("") == DEFAULT_MODEL)
check("None falls back", canonical_model(None) == DEFAULT_MODEL)
check("caller fallback is honored", canonical_model("nope", fallback="silueta") == "silueta")
# rmbg2 is a different model with a non-commercial licence; never claim to run it.
check("rmbg2 is not an alias for another model",
      canonical_model("rmbg2", fallback="u2net") == "u2net")

# ── task retention ──────────────────────────────────────────────────────────

tasks = {
    "fresh-done": task("done", finished_at=1000.0),
    "old-done": task("done", finished_at=100.0),
    "old-failed": task("failed", finished_at=90.0),
    "running": task("running"),
    "queued": task("queued"),
}
removed = prune_tasks(tasks, now=1010.0, retention_s=600.0, max_tasks=100)
check("expired terminal tasks are dropped", set(removed) == {"old-done", "old-failed"}, str(removed))
check("recent terminal task is retained", "fresh-done" in tasks)
check("running task is never dropped", "running" in tasks)
check("queued task is never dropped", "queued" in tasks)

# A finished task stays in memory for the whole retention window.
tasks = {"done-1": task("done", finished_at=1000.0)}
check("nothing evicted inside the window", prune_tasks(tasks, now=1599.0, retention_s=600.0) == [])
check("evicted at the window edge", prune_tasks(tasks, now=1600.0, retention_s=600.0) == ["done-1"])

# Overflow: oldest finished first, and only as many as the ceiling requires.
tasks = {f"done-{i}": task("done", finished_at=float(i)) for i in range(10)}
removed = prune_tasks(tasks, now=10.0, retention_s=10_000.0, max_tasks=6)
check("overflow drops exactly the excess", len(removed) == 4, str(removed))
check("overflow drops the oldest", set(removed) == {"done-0", "done-1", "done-2", "done-3"}, str(removed))
check("survivors are the newest", set(tasks) == {f"done-{i}" for i in range(4, 10)})

# In-flight work outweighs the ceiling: better a temporarily larger map than a
# job that vanishes from under a poller.
tasks = {f"run-{i}": task("running") for i in range(5)}
check("in-flight work is never evicted for the cap",
      prune_tasks(tasks, now=10.0, retention_s=1.0, max_tasks=2) == [])
check("in-flight tasks all survive", len(tasks) == 5)

# A terminal task without finished_at counts as finished now, not infinitely old.
tasks = {"no-time": {"status": "done"}}
check("missing finished_at is not treated as expired",
      prune_tasks(tasks, now=10_000.0, retention_s=600.0) == [])

check("default ceiling is a real number", isinstance(MAX_TASKS, int) and MAX_TASKS > 0)

# ── caller-error typing ─────────────────────────────────────────────────────

check("SourceImageError is a ValueError", issubclass(SourceImageError, ValueError))
check("SourceImageError carries its message",
      str(SourceImageError("the image URL returned HTTP 403")) == "the image URL returned HTTP 403")

# ── result checks: an empty or whole-frame mask is a failed removal ─────────
# mask_verdict reads the alpha histogram (256 counts).


def histogram(subject: int, total: int, alpha: int = 255) -> list:
    counts = [0] * 256
    counts[alpha] += subject
    counts[0] += total - subject
    return counts


TOTAL = 320 * 320
check("an all-transparent result is an empty removal",
      mask_verdict(histogram(0, TOTAL)) == (False, "empty"))
check("a few stray specks are an empty removal",
      mask_verdict(histogram(int(TOTAL * 0.001), TOTAL)) == (False, "empty"))
check("an untouched opaque result kept the whole frame",
      mask_verdict(histogram(TOTAL, TOTAL)) == (False, "whole_frame"))
check("all but a thin rim kept is the whole frame",
      mask_verdict(histogram(int(TOTAL * 0.97), TOTAL)) == (False, "whole_frame"))
check("faint alpha below the cutoff does not count as subject",
      mask_verdict(histogram(TOTAL, TOTAL, alpha=40)) == (False, "empty"))
check("a subject filling half the frame passes",
      mask_verdict(histogram(TOTAL // 2, TOTAL)) == (True, None))
check("a small subject (4%) passes",
      mask_verdict(histogram(int(TOTAL * 0.04), TOTAL)) == (True, None))
check("an empty histogram is an empty removal", mask_verdict([0] * 256) == (False, "empty"))
check("each failure has a sentence a person can act on",
      "no subject" in removal_failure_message("empty")
      and "whole picture" in removal_failure_message("whole_frame"))

print(f"\n{PASS} checks passed")
