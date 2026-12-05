"""Where the posed-mesh GLBs go.

Production writes to GCS because a caller may fetch a mesh from a different
Cloud Run instance than the one that made it. A single container with a mounted
volume (or a developer machine) uses the local backend. Both validate the
artifact name, so a request can never name a path outside the store.
"""

from __future__ import annotations

import os
import re
import uuid
from pathlib import Path
from typing import Optional, Protocol

GCS_PREFIX = "raw-meshes/sam3d-body"
_NAME = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-p[0-9]{1,2}\.glb$")


def artifact_name(request_id: str, person_index: int) -> str:
    """The canonical name of one person's GLB. Raises ValueError for a bad id."""
    canonical = str(uuid.UUID(request_id))
    if request_id != canonical:
        raise ValueError("request_id must be a canonical UUID")
    return f"{canonical}-p{person_index}.glb"


def validate_artifact_name(name: str) -> str:
    if not _NAME.match(name):
        raise ValueError("not a mesh artifact name")
    return name


class ArtifactStore(Protocol):
    backend: str

    def put(self, name: str, data: bytes) -> Optional[str]:
        """Store the GLB; return a gs:// style URL when the backend has one."""

    def get(self, name: str) -> Optional[bytes]:
        """Return the stored bytes, or None when there is no such artifact."""


class LocalStorage:
    backend = "local"

    def __init__(self, output_dir: str | os.PathLike[str]):
        self.dir = Path(output_dir).expanduser().resolve() / "results"
        self.dir.mkdir(parents=True, exist_ok=True)

    def path(self, name: str) -> Path:
        return self.dir / validate_artifact_name(name)

    def put(self, name: str, data: bytes) -> Optional[str]:
        target = self.path(name)
        temporary = target.with_suffix(target.suffix + ".tmp")
        with temporary.open("wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        temporary.replace(target)
        return None

    def get(self, name: str) -> Optional[bytes]:
        target = self.path(name)
        return target.read_bytes() if target.is_file() else None


class GcsStorage:
    backend = "gcs"

    def __init__(self, bucket_name: str, client=None):
        if client is None:
            from google.cloud import storage

            client = storage.Client()
        self.bucket_name = bucket_name
        self.bucket = client.bucket(bucket_name)

    def _blob_name(self, name: str) -> str:
        return f"{GCS_PREFIX}/{validate_artifact_name(name)}"

    def put(self, name: str, data: bytes) -> Optional[str]:
        blob_name = self._blob_name(name)
        self.bucket.blob(blob_name).upload_from_string(data, content_type="model/gltf-binary")
        return f"gs://{self.bucket_name}/{blob_name}"

    def get(self, name: str) -> Optional[bytes]:
        from google.api_core.exceptions import NotFound

        try:
            return self.bucket.blob(self._blob_name(name)).download_as_bytes()
        except NotFound:
            return None


def make_store(gcs_bucket: str, output_dir: str) -> ArtifactStore:
    return GcsStorage(gcs_bucket) if gcs_bucket else LocalStorage(output_dir)
