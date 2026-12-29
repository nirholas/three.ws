"""
Where results are kept: a local directory this service serves itself, or a
Google Cloud Storage bucket.

    FILES_DIR          the directory (a Docker volume) results are written to
    PUBLIC_FILES_BASE  the URL callers reach GET /files at
                       (default http://localhost:8080/files)
    GCS_BUCKET         a bucket to use instead; wins when both are set

LocalBucket speaks the small part of the google-cloud-storage Bucket and Blob
API the service calls, so main.py does not care which one it has.

GET /files only ever serves finished GLB files. Task records stay private, and a
name that tries to leave the directory is refused before it touches the disk.
"""

from __future__ import annotations

import logging
import os
import re
import time
from pathlib import Path
from typing import Optional

log = logging.getLogger("result_store")

DEFAULT_PUBLIC_BASE = "http://localhost:8080/files"
NO_STORE = "set FILES_DIR to a directory for the results, or GCS_BUCKET"

# Anything else in FILES_DIR (task records, temporary files) is never served.
SERVED_TYPES = {".glb": "model/gltf-binary"}

# The files this service makes, and the only ones prune may delete.
_TASK_ID = r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"
OWN_FILES = {
    "triposg": re.compile(rf"{_TASK_ID}\.glb|\.{_TASK_ID}\.glb\.\d+\.\d+\.tmp"),
    "triposg/tasks": re.compile(rf"{_TASK_ID}\.json|\.{_TASK_ID}\.json\.\d+\.\d+\.tmp"),
}


class LocalNotFound(FileNotFoundError):
    """No file under this name. Plays the part of google.api_core's NotFound."""


def _clean_name(name: str) -> str:
    """A relative, forward-slash object name that cannot leave the root."""
    if not isinstance(name, str) or not name or len(name) > 512:
        raise ValueError("bad object name")
    if "\\" in name or "\x00" in name or name.startswith("/"):
        raise ValueError("bad object name")
    parts = name.split("/")
    if any(p in ("", ".", "..") for p in parts):
        raise ValueError("bad object name")
    return name


class LocalBlob:
    def __init__(self, root: Path, name: str):
        self.name = _clean_name(name)
        self._path = root / self.name

    def upload_from_string(self, data, content_type: Optional[str] = None) -> None:
        if isinstance(data, str):
            data = data.encode("utf-8")
        self._path.parent.mkdir(parents=True, exist_ok=True)
        # Write then rename, so a reader never sees half a file.
        tmp = self._path.parent / f".{self._path.name}.{os.getpid()}.{time.monotonic_ns()}.tmp"
        with open(tmp, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, self._path)

    def download_as_bytes(self) -> bytes:
        try:
            return self._path.read_bytes()
        except FileNotFoundError as exc:
            raise LocalNotFound(self.name) from exc


class LocalBucket:
    """A directory that answers the bucket calls the service makes."""

    def __init__(self, root, public_base: str):
        self.root = Path(root).resolve()
        self.public_base = public_base.rstrip("/")
        self.root.mkdir(parents=True, exist_ok=True)

    def blob(self, name: str) -> LocalBlob:
        return LocalBlob(self.root, name)


def local_config() -> Optional[tuple[str, str]]:
    """(FILES_DIR, PUBLIC_FILES_BASE) when results are kept locally."""
    if os.environ.get("GCS_BUCKET"):
        return None
    files_dir = os.environ.get("FILES_DIR", "").strip()
    if not files_dir:
        return None
    base = (os.environ.get("PUBLIC_FILES_BASE", "").strip() or DEFAULT_PUBLIC_BASE).rstrip("/")
    if not base.startswith(("https://", "http://")):
        raise RuntimeError("PUBLIC_FILES_BASE must be the http(s) URL of GET /files")
    return files_dir, base


def require_storage_config() -> None:
    """Fail at boot, with the fix in the message, when no store is configured."""
    if not os.environ.get("GCS_BUCKET") and local_config() is None:
        raise RuntimeError(NO_STORE)


def open_bucket(gcs_bucket_name: str = ""):
    """The local directory, or the GCS bucket when one is set. The Google
    library is imported only on that path."""
    cfg = local_config()
    if cfg is not None:
        files_dir, base = cfg
        log.info("results go to %s, served at %s", files_dir, base)
        return LocalBucket(files_dir, base)
    if not gcs_bucket_name:
        raise RuntimeError(NO_STORE)
    from google.cloud import storage

    return storage.Client().bucket(gcs_bucket_name)


def public_url(bucket, name: str) -> str:
    """The URL a caller fetches the object from."""
    if isinstance(bucket, LocalBucket):
        return f"{bucket.public_base}/{_clean_name(name)}"
    return f"https://storage.googleapis.com/{bucket.name}/{name}"


def servable_path(bucket, name: str) -> Optional[Path]:
    """The file GET /files/<name> may answer with, or None (a 404)."""
    if not isinstance(bucket, LocalBucket):
        return None
    try:
        name = _clean_name(name)
    except ValueError:
        return None
    leaf = name.rsplit("/", 1)[-1]
    if leaf.startswith(".") or "/tasks/" in f"/{name}":
        return None
    if Path(leaf).suffix.lower() not in SERVED_TYPES:
        return None
    path = (bucket.root / name).resolve()
    if bucket.root not in path.parents or not path.is_file():
        return None
    return path


def prune(bucket, max_age_s: float) -> int:
    """Delete our own files older than max_age_s, so the directory does not grow
    for ever. FILES_DIR may hold other things. Returns how many went."""
    if not isinstance(bucket, LocalBucket) or max_age_s <= 0:
        return 0
    cutoff = time.time() - max_age_s
    removed = 0
    for folder, own in OWN_FILES.items():
        for path in (bucket.root / folder).glob("*"):
            try:
                if own.fullmatch(path.name) and path.is_file() and path.stat().st_mtime < cutoff:
                    path.unlink()
                    removed += 1
            except OSError:
                continue
    return removed


def mount_files_route(app, get_bucket, prune_every_s: float = 3600.0) -> None:
    """GET/HEAD /files/<name>: serve a finished result from the local store.

    No auth, like a public bucket object: the name holds an unguessable task id.
    CORS is open so a web page can use the result. Files older than
    FILES_TTL_HOURS are pruned here, at most once per `prune_every_s`.
    """
    from fastapi import HTTPException
    from fastapi.responses import FileResponse

    ttl_s = float(os.environ.get("FILES_TTL_HOURS", "72")) * 3600.0
    state = {"last_prune": 0.0}

    def _maybe_prune(bucket) -> None:
        now = time.time()
        if now - state["last_prune"] < prune_every_s:
            return
        state["last_prune"] = now
        removed = prune(bucket, ttl_s)
        if removed:
            log.info("pruned %d result files older than %.0f h", removed, ttl_s / 3600)

    @app.api_route("/files/{name:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def get_file(name: str):
        bucket = get_bucket()
        if isinstance(bucket, LocalBucket):
            _maybe_prune(bucket)
        path = servable_path(bucket, name)
        if path is None:
            raise HTTPException(status_code=404, detail="not found")
        return FileResponse(
            path,
            media_type=SERVED_TYPES[path.suffix.lower()],
            headers={
                "access-control-allow-origin": "*",
                "cache-control": "public, max-age=86400, immutable",
                "x-content-type-options": "nosniff",
            },
        )
