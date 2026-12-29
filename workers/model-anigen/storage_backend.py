"""Where task records and results are kept: a local folder, or a Google Cloud
Storage bucket. Both classes have the same three methods.
"""

from __future__ import annotations

import json
import logging
import os
import time
import uuid
from pathlib import Path

log = logging.getLogger("model-anigen.storage")

PREFIX = "anigen"
PRUNE_EVERY_S = 3600.0


def checked_id(task_id: str) -> str:
    """Task ids are UUIDs this service made. Anything else never reaches a path
    or an object name."""
    canonical = str(uuid.UUID(task_id))
    if task_id != canonical:
        raise ValueError("task_id must be a canonical UUID")
    return canonical


class LocalStorage:
    """Files in one folder. Those older than `ttl_s` are deleted, checked at
    most once an hour when a result is written."""

    def __init__(self, root: str | os.PathLike[str], ttl_s: float = 0.0):
        self.tasks_dir = Path(root) / "tasks"
        self.results_dir = Path(root) / "results"
        self.tasks_dir.mkdir(parents=True, exist_ok=True)
        self.results_dir.mkdir(parents=True, exist_ok=True)
        self.ttl_s = ttl_s
        self._last_prune = 0.0

    def result_path(self, task_id: str) -> Path:
        return self.results_dir / f"{checked_id(task_id)}.glb"

    def _task_path(self, task_id: str) -> Path:
        return self.tasks_dir / f"{checked_id(task_id)}.json"

    @staticmethod
    def _write(path: Path, data: bytes) -> None:
        """Write then rename, so a reader never sees half a file."""
        temporary = path.with_suffix(path.suffix + ".tmp")
        with temporary.open("wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        temporary.replace(path)

    def write_task(self, task: dict) -> None:
        self._write(self._task_path(task["task_id"]), json.dumps(task).encode("utf-8"))

    def read_task(self, task_id: str) -> dict:
        """Raises FileNotFoundError when there is no such task."""
        return json.loads(self._task_path(task_id).read_bytes())

    def write_result(self, task_id: str, glb: bytes) -> str:
        """Store the GLB and return its result_url."""
        self.prune()
        self._write(self.result_path(task_id), glb)
        return f"/results/{task_id}.glb"

    def prune(self) -> int:
        now = time.time()
        if self.ttl_s <= 0 or now - self._last_prune < PRUNE_EVERY_S:
            return 0
        self._last_prune = now
        removed = 0
        for folder in (self.tasks_dir, self.results_dir):
            for path in folder.iterdir():
                try:
                    if path.stat().st_mtime < now - self.ttl_s:
                        path.unlink()
                        removed += 1
                except OSError:
                    continue
        if removed:
            log.info("deleted %d old files", removed)
        return removed


class GcsStorage:
    """A bucket. Needs requirements-gcs.txt and Google credentials."""

    def __init__(self, bucket_name: str, bucket=None):
        if bucket is None:
            from google.cloud import storage

            bucket = storage.Client().bucket(bucket_name)
        self.name = bucket_name
        self.bucket = bucket

    def _task_blob(self, task_id: str):
        return self.bucket.blob(f"{PREFIX}/tasks/{checked_id(task_id)}.json")

    def write_task(self, task: dict) -> None:
        self._task_blob(task["task_id"]).upload_from_string(json.dumps(task), content_type="application/json")

    def read_task(self, task_id: str) -> dict:
        try:
            return json.loads(self._task_blob(task_id).download_as_bytes())
        except Exception as exc:
            # By name, so this module does not import the Google library.
            if type(exc).__name__ == "NotFound":
                raise FileNotFoundError(task_id) from exc
            raise

    def write_result(self, task_id: str, glb: bytes) -> str:
        name = f"{PREFIX}/{checked_id(task_id)}.glb"
        self.bucket.blob(name).upload_from_string(glb, content_type="model/gltf-binary")
        return f"https://storage.googleapis.com/{self.name}/{name}"
