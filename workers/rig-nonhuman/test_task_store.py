"""Tests for task_store.py: a job accepted by one instance can be polled on
another. Stdlib only: python test_task_store.py

The bucket is a dict-backed stand-in with the two blob calls the module uses.
"""

from __future__ import annotations

import json
import sys

from task_store import TaskNotFound, load_task, persist_task, prune_tasks, task_blob_name

PASS = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


class NotFound(Exception):
    """Same role as google.api_core.exceptions.NotFound."""


class _Blob:
    def __init__(self, store: dict, name: str):
        self._store, self.name = store, name

    def upload_from_string(self, data, content_type=None):
        self._store[self.name] = (data if isinstance(data, bytes) else data.encode(), content_type)

    def download_as_bytes(self):
        if self.name not in self._store:
            raise NotFound(self.name)
        return self._store[self.name][0]


class SharedBucket:
    def __init__(self):
        self.objects: dict = {}

    def blob(self, name: str) -> _Blob:
        return _Blob(self.objects, name)


TASK_ID = "3f2c6a8e-1b7d-4c55-9a0e-5d1f2b3c4d5e"
bucket = SharedBucket()

# Instance A accepts the job; instance B has never heard of it.
instance_a = {TASK_ID: {"task_id": TASK_ID, "status": "queued"}}
persist_task(bucket, instance_a[TASK_ID])

seen_by_b = load_task(bucket, TASK_ID, not_found=(NotFound,))
check("a task accepted on one instance is visible on another", seen_by_b["status"] == "queued",
      str(seen_by_b))

instance_a[TASK_ID].update({"status": "done", "result_url": "https://storage.googleapis.com/b/rigs/x.glb", "elapsed_ms": 812, "finished_at": 101.0})
persist_task(bucket, instance_a[TASK_ID])
seen_by_b = load_task(bucket, TASK_ID, not_found=(NotFound,))
check("the terminal state reaches the other instance", seen_by_b["status"] == "done", str(seen_by_b))
check("the result URL reaches the other instance",
      seen_by_b["result_url"].endswith("/rigs/x.glb"))

stored = json.loads(bucket.objects[task_blob_name(TASK_ID)][0])
check("the retention timestamp stays server-side",
      "finished_at" not in stored, str(sorted(stored)))
check("records are written as JSON", bucket.objects[task_blob_name(TASK_ID)][1] == "application/json")
check("records live under the rigs/tasks/ prefix",
      task_blob_name(TASK_ID) == f"rigs/tasks/{TASK_ID}.json")

try:
    load_task(bucket, "8a1d2c3b-0000-4000-8000-000000000000", not_found=(NotFound,))
    check("an unknown id is reported as not found", False, "no error raised")
except TaskNotFound:
    check("an unknown id is reported as not found", True)

for hostile in ("../../secrets", "rigs/tasks/x", "", "not-a-uuid"):
    try:
        load_task(bucket, hostile, not_found=(NotFound,))
        check(f"non-UUID id {hostile!r} is refused", False, "no error raised")
    except TaskNotFound:
        check(f"non-UUID id {hostile!r} is refused before touching the bucket", True)

tasks = {
    "old": {"status": "done", "finished_at": 0.0},
    "new": {"status": "failed", "finished_at": 9_000.0},
    "waiting": {"status": "queued"},
    "running": {"status": "running"},
}
prune_tasks(tasks, now=10_000.0, retention_s=3600.0)
check("only old finished tasks leave memory; a waiting job never does",
      sorted(tasks) == ["new", "running", "waiting"], str(sorted(tasks)))

print(f"\n{PASS} checks passed")
