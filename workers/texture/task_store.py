"""Task records: kept in memory, and written to storage so that a finished job
can still be polled after a restart or on another instance.

The record goes to ``textures/tasks/<task_id>.json`` when a job is accepted and when
it finishes. A poll that misses memory reads it from there.

Stdlib only. The bucket is anything with ``blob(name)`` returning an object
that has ``upload_from_string`` and ``download_as_bytes``: result_store's
LocalBucket, or a google-cloud-storage bucket.
"""

from __future__ import annotations

import json
import uuid

TASK_PREFIX = "textures/tasks/"

# Bookkeeping prune_tasks() reads; never stored or sent on the wire.
INTERNAL_FIELDS = ("finished_at",)

# How long a finished task stays in memory.
TASK_RETENTION_S = 3600.0


class TaskNotFound(KeyError):
    """No record exists for this id, or the id is not one this service issues."""


def _checked_id(task_id: str) -> str:
    """Task ids are UUIDs this service made. Refusing anything else keeps
    caller input out of object names."""
    try:
        return str(uuid.UUID(task_id))
    except (TypeError, ValueError, AttributeError) as exc:
        raise TaskNotFound(task_id) from exc


def task_blob_name(task_id: str) -> str:
    return f"{TASK_PREFIX}{_checked_id(task_id)}.json"


def public_view(task: dict) -> dict:
    """The documented response shape: everything except retention bookkeeping."""
    return {key: value for key, value in task.items() if key not in INTERNAL_FIELDS}


def persist_task(bucket, task: dict) -> None:
    """Write the task's public view to storage (blocking)."""
    body = json.dumps(public_view(task), separators=(",", ":"))
    bucket.blob(task_blob_name(task["task_id"])).upload_from_string(
        body, content_type="application/json"
    )


def load_task(bucket, task_id: str, not_found: tuple = ()) -> dict:
    """Read a task record another instance wrote (blocking).

    ``not_found`` lists the storage client's missing-object exception types;
    they surface as TaskNotFound so the route answers 404 without knowing which
    storage is in use.
    """
    name = task_blob_name(task_id)
    try:
        raw = bucket.blob(name).download_as_bytes()
    except not_found as exc:
        raise TaskNotFound(task_id) from exc
    return json.loads(raw)


def prune_tasks(tasks: dict, now: float, retention_s: float = TASK_RETENTION_S) -> None:
    """Drop finished tasks from memory after a while. Jobs that are waiting or
    running stay, however old they are."""
    for task_id, task in list(tasks.items()):
        if now - task.get("finished_at", now) >= retention_s:
            tasks.pop(task_id, None)
