"""Where task records and finished models are kept: a local folder or a bucket.

Both classes have the same four methods. The Google library is imported only
when a bucket is used.
"""

from __future__ import annotations

import json
import os
import uuid
from pathlib import Path


class TaskNotFound(LookupError):
    """There is no record for this task id."""


def normalize_task_id(task_id: str) -> str:
    """Return a canonical UUID, or raise ValueError. Ids become file names."""
    canonical = str(uuid.UUID(task_id))
    if task_id.lower() != canonical:
        raise ValueError("task_id must be a canonical UUID")
    return canonical


class LocalStorage:
    name = "local"

    def __init__(self, output_dir: str | os.PathLike[str]):
        root = Path(output_dir).expanduser().resolve()
        self.tasks_dir = root / "tasks"
        self.results_dir = root / "results"
        self.tasks_dir.mkdir(parents=True, exist_ok=True)
        self.results_dir.mkdir(parents=True, exist_ok=True)

    def result_path(self, task_id: str) -> Path:
        return self.results_dir / f"{normalize_task_id(task_id)}.glb"

    def _task_path(self, task_id: str) -> Path:
        return self.tasks_dir / f"{normalize_task_id(task_id)}.json"

    @staticmethod
    def _atomic_write(path: Path, data: bytes) -> None:
        # A unique name, because two writes of one record can overlap.
        temporary = path.with_name(f"{path.name}.{uuid.uuid4().hex}.tmp")
        try:
            with temporary.open("wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)

    def write_task(self, task: dict) -> None:
        self._atomic_write(self._task_path(task["task_id"]), json.dumps(task).encode("utf-8"))

    def read_task(self, task_id: str) -> dict:
        try:
            return json.loads(self._task_path(task_id).read_bytes())
        except FileNotFoundError as exc:
            raise TaskNotFound(task_id) from exc

    def write_result(self, task_id: str, glb: bytes) -> str:
        """Store a finished GLB and return the address callers download it from."""
        path = self.result_path(task_id)
        self._atomic_write(path, glb)
        return f"/results/{path.name}"


class GcsStorage:
    name = "gcs"

    def __init__(self, bucket_name: str, bucket=None):
        if bucket is None:
            from google.cloud import storage

            bucket = storage.Client().bucket(bucket_name)
        self._bucket_name = bucket_name
        self._bucket = bucket

    def _task_blob(self, task_id: str):
        return self._bucket.blob(f"tasks/{normalize_task_id(task_id)}.json")

    def write_task(self, task: dict) -> None:
        blob = self._task_blob(task["task_id"])
        # Objects in a public bucket are cached for an hour by default. A poll
        # that reads an old record would take a running job for a dead one.
        blob.cache_control = "no-store"
        blob.upload_from_string(json.dumps(task), content_type="application/json")

    def read_task(self, task_id: str) -> dict:
        blob = self._task_blob(task_id)
        try:
            return json.loads(blob.download_as_bytes())
        except Exception as exc:
            if type(exc).__name__ == "NotFound":
                raise TaskNotFound(task_id) from exc
            raise

    def write_result(self, task_id: str, glb: bytes) -> str:
        name = f"trellis2/{normalize_task_id(task_id)}.glb"
        self._bucket.blob(name).upload_from_string(glb, content_type="model/gltf-binary")
        return f"https://storage.googleapis.com/{self._bucket_name}/{name}"

    def result_path(self, task_id: str) -> None:
        return None  # served by the bucket


def open_storage(bucket_name: str, output_dir: str) -> LocalStorage | GcsStorage:
    return GcsStorage(bucket_name) if bucket_name else LocalStorage(output_dir)
