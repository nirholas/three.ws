"""Where results and task records are kept: a local folder, or a bucket.

    FILES_DIR          the folder (a Docker volume)
    PUBLIC_FILES_BASE  the URL callers reach GET /files at
    GCS_BUCKET         a Google Cloud Storage bucket to use instead

The record (``<task_id>/task.json``) outlives the process, so a finished task can
still be read after a restart. Links are made on every read, never stored.
"""

from __future__ import annotations

import json
import os
import shutil
import threading
from datetime import timedelta
from pathlib import Path
from typing import Optional

SIGNED_URL_TTL = timedelta(days=7)
DEFAULT_PUBLIC_BASE = "http://localhost:8080/files"

CONTENT_TYPES = {".mp4": "video/mp4", ".jpg": "image/jpeg", ".json": "application/json"}


class _Store:
    @staticmethod
    def content_type(key: str) -> str:
        return CONTENT_TYPES.get(os.path.splitext(key)[1].lower(), "application/octet-stream")


class GcsStore(_Store):
    """A private bucket. Results are handed out as signed links that last 7 days."""

    def __init__(self, bucket_name: str):
        self.bucket_name = bucket_name
        self._client = None
        self._creds = None

    def describe(self) -> str:
        return f"bucket {self.bucket_name}"

    def _bucket(self):
        if self._client is None:
            import google.auth
            from google.cloud import storage

            self._creds, project = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
            self._client = storage.Client(project=project, credentials=self._creds)
        return self._client.bucket(self.bucket_name)

    def upload_file(self, key: str, path: Path) -> None:
        self._bucket().blob(key).upload_from_filename(str(path), content_type=self.content_type(key))

    def write_json(self, key: str, obj: dict) -> None:
        self._bucket().blob(key).upload_from_string(
            json.dumps(obj, separators=(",", ":")), content_type="application/json"
        )

    def read_json(self, key: str) -> Optional[dict]:
        blob = self._bucket().blob(key)
        if not blob.exists():
            return None
        return json.loads(blob.download_as_bytes())

    def url(self, key: str) -> str:
        """A service account key file signs locally. Credentials from a metadata
        server hold no key, so the library signs through the IAM API instead,
        which needs roles/iam.serviceAccountTokenCreator on the account itself."""
        from google.oauth2 import service_account

        blob = self._bucket().blob(key)
        creds = self._creds
        if isinstance(creds, service_account.Credentials):
            return blob.generate_signed_url(version="v4", expiration=SIGNED_URL_TTL, method="GET")
        from google.auth.transport.requests import Request

        if not creds.valid:
            creds.refresh(Request())
        return blob.generate_signed_url(
            version="v4",
            expiration=SIGNED_URL_TTL,
            method="GET",
            service_account_email=os.environ.get("SIGNING_SA") or creds.service_account_email,
            access_token=creds.token,
        )


class LocalStore(_Store):
    """A folder with the same interface. GET /files serves the results in it."""

    def __init__(self, root: Path, public_base: str = DEFAULT_PUBLIC_BASE):
        self.root = Path(root).resolve()
        self.public_base = public_base.rstrip("/")
        self.root.mkdir(parents=True, exist_ok=True)

    def describe(self) -> str:
        return str(self.root)

    def upload_file(self, key: str, path: Path) -> None:
        dst = self.root / key
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, dst)

    def write_json(self, key: str, obj: dict) -> None:
        # Write then rename, so a reader never sees half a record.
        dst = self.root / key
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_name(f".{dst.name}.{os.getpid()}.{threading.get_ident()}.tmp")
        tmp.write_text(json.dumps(obj))
        os.replace(tmp, dst)

    def read_json(self, key: str) -> Optional[dict]:
        src = self.root / key
        if not src.is_file():
            return None
        return json.loads(src.read_text())

    def url(self, key: str) -> str:
        return f"{self.public_base}/{key}"


def make_store():
    bucket = os.environ.get("GCS_BUCKET", "")
    if bucket:
        return GcsStore(bucket)
    files_dir = os.environ.get("FILES_DIR", "")
    if not files_dir:
        raise RuntimeError("set FILES_DIR to a folder for the results, or GCS_BUCKET")
    return LocalStore(Path(files_dir), os.environ.get("PUBLIC_FILES_BASE") or DEFAULT_PUBLIC_BASE)
