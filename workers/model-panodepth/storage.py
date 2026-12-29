"""Where results are kept: a local folder this service serves itself, or a
Google Cloud Storage bucket that hands out signed links.

Everything about a task lives under ``depth/<task_id>/``: the result files and
``task.json``, the task record, which lets a restarted or second instance answer
``GET /tasks/{id}``.
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import time
from datetime import timedelta
from pathlib import Path
from typing import Optional

log = logging.getLogger("storage")

PREFIX = "depth/"
CONTENT_TYPES = {
    ".glb": "model/gltf-binary",
    ".ply": "application/octet-stream",
    ".exr": "image/x-exr",
}
DEFAULT_PUBLIC_BASE = "http://localhost:8080/files"
# The only paths GET /files answers for. Task records are not among them.
SERVED = re.compile(r"depth/[0-9a-f]{32}/(scene\.glb|scene\.ply|depth\.exr)")
TASK_DIR = re.compile(r"[0-9a-f]{32}")
SIGNED_URL_TTL = timedelta(days=7)  # the longest a V4 signature may last


class LocalStore:
    def __init__(self, root: Path, public_base: str = DEFAULT_PUBLIC_BASE, ttl_hours: float = 72.0):
        self.root = Path(root).resolve()
        self.public_base = public_base.rstrip("/")
        self.ttl_s = ttl_hours * 3600.0
        self._last_prune = 0.0
        self.root.mkdir(parents=True, exist_ok=True)

    def _tmp(self, dst: Path) -> Path:
        dst.parent.mkdir(parents=True, exist_ok=True)
        return dst.parent / f".{dst.name}.{os.getpid()}.{time.monotonic_ns()}.tmp"

    # Both writers rename at the end, so a reader never sees half a file.
    def upload_file(self, key: str, path: Path) -> None:
        dst = self.root / key
        tmp = self._tmp(dst)
        shutil.copyfile(path, tmp)
        os.replace(tmp, dst)

    def write_json(self, key: str, obj: dict) -> None:
        dst = self.root / key
        tmp = self._tmp(dst)
        tmp.write_text(json.dumps(obj))
        os.replace(tmp, dst)

    def read_json(self, key: str) -> Optional[dict]:
        try:
            return json.loads((self.root / key).read_text())
        except FileNotFoundError:
            return None

    def url(self, key: str) -> str:
        return f"{self.public_base}/{key}"

    def servable_path(self, key: str) -> Optional[Path]:
        if not SERVED.fullmatch(key):
            return None
        path = self.root / key
        return path if path.is_file() else None

    def prune(self, every_s: float = 3600.0) -> int:
        """Delete task folders nothing was written to for ttl_hours. Looks at
        most once per ``every_s``. Returns how many went."""
        now = time.time()
        if self.ttl_s <= 0 or now - self._last_prune < every_s:
            return 0
        self._last_prune = now
        removed = 0
        for folder in (self.root / PREFIX).glob("*"):
            try:
                if TASK_DIR.fullmatch(folder.name) and folder.stat().st_mtime < now - self.ttl_s:
                    shutil.rmtree(folder)
                    removed += 1
            except OSError as exc:
                log.warning("could not delete %s: %s", folder.name, type(exc).__name__)
        return removed


class GcsStore:
    """Signs links with the service account the process runs as. Without a key
    file that goes through IAM, and the account needs the Service Account Token
    Creator role on itself."""

    def __init__(self, bucket_name: str):
        self.bucket_name = bucket_name
        self._client = None
        self._creds = None

    def _bucket(self):
        if self._client is None:
            import google.auth
            from google.cloud import storage

            self._creds, project = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
            self._client = storage.Client(project=project, credentials=self._creds)
        return self._client.bucket(self.bucket_name)

    def upload_file(self, key: str, path: Path) -> None:
        self._bucket().blob(key).upload_from_filename(str(path), content_type=CONTENT_TYPES[Path(key).suffix])

    def write_json(self, key: str, obj: dict) -> None:
        self._bucket().blob(key).upload_from_string(json.dumps(obj), content_type="application/json")

    def read_json(self, key: str) -> Optional[dict]:
        blob = self._bucket().blob(key)
        return json.loads(blob.download_as_bytes()) if blob.exists() else None

    def url(self, key: str) -> str:
        """A link that lasts 7 days, signed anew on every call."""
        from google.oauth2 import service_account

        blob = self._bucket().blob(key)
        how = {"version": "v4", "expiration": SIGNED_URL_TTL, "method": "GET"}
        if isinstance(self._creds, service_account.Credentials):
            return blob.generate_signed_url(**how)
        from google.auth.transport.requests import Request

        if not self._creds.valid:
            self._creds.refresh(Request())
        return blob.generate_signed_url(
            **how,
            service_account_email=self._creds.service_account_email,
            access_token=self._creds.token,
        )

    def servable_path(self, key: str) -> None:
        return None

    def prune(self, every_s: float = 0.0) -> int:
        return 0  # set a lifecycle rule on the bucket instead


def open_store():
    """The store the environment asks for. Fails at boot, with the fix in the
    message, when none is configured."""
    bucket = os.environ.get("GCS_BUCKET", "").strip()
    if bucket:
        return GcsStore(bucket)
    files_dir = os.environ.get("FILES_DIR", "").strip()
    if not files_dir:
        raise RuntimeError("set FILES_DIR to a folder for the results, or GCS_BUCKET")
    base = os.environ.get("PUBLIC_FILES_BASE", "").strip() or DEFAULT_PUBLIC_BASE
    if not base.startswith(("https://", "http://")):
        raise RuntimeError("PUBLIC_FILES_BASE must be the http(s) address of GET /files")
    return LocalStore(Path(files_dir), base, float(os.environ.get("FILES_TTL_HOURS", "72")))
