"""Task records in storage, so any instance can answer a poll and a finished
job survives a restart.

Each record is a JSON file, ``triposg/tasks/<task_id>.json``. The bucket is
anything with ``blob(name)`` returning an object that has
``upload_from_string`` and ``download_as_bytes``: result_store's LocalBucket, or
a google-cloud-storage bucket. Stdlib only.
"""

from __future__ import annotations

import json
import time
import uuid

TASK_PREFIX = "triposg/tasks/"
TERMINAL_STATUSES = ("done", "failed")

# An unfinished record this old belongs to a process that has stopped.
PENDING_TTL_S = 1800.0
ORPHANED = "no progress for 30 minutes, the worker probably restarted; send the request again"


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


def persist_task(bucket, task: dict) -> None:
    """Write the record (blocking)."""
    blob = bucket.blob(task_blob_name(task["task_id"]))
    # Google caches objects of a public bucket for an hour unless told not to,
    # and a poll would then see an old status. Local files ignore this.
    blob.cache_control = "no-store"
    blob.upload_from_string(json.dumps(task), content_type="application/json")


def load_task(bucket, task_id: str, not_found: tuple = ()) -> dict:
    """Read a record another process wrote (blocking).

    ``not_found`` lists the storage client's missing-object exception types.
    An abandoned job is reported as failed but not rewritten, so a slow
    instance that is still working on it can finish it.
    """
    name = task_blob_name(task_id)
    try:
        raw = bucket.blob(name).download_as_bytes()
    except not_found as exc:
        raise TaskNotFound(task_id) from exc
    task = json.loads(raw)
    if task.get("status") not in TERMINAL_STATUSES:
        if time.time() - float(task.get("updated_at") or 0) > PENDING_TTL_S:
            task.update(status="failed", error=ORPHANED)
    return task
