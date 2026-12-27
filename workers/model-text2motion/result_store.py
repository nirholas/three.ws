"""
Where a worker keeps the files it makes: a Cloud Storage bucket, or a local
directory the worker serves itself.

Vendored: the same canonical file lives in every worker that uses it (remesh,
stylize, segment, rembg); keep the copies byte-identical
(scripts/check-vendored-workers.mjs enforces it).

On Cloud Run every worker wrote its results to GCS_BUCKET and handed back the
object's public storage.googleapis.com URL. That bucket went with the Google
Cloud billing account on 2026-12-10, and with it every editing tool. A
self-hosted worker (deploy/oracle/cpu-workers.sh runs these next to the site)
has no bucket, so it sets

    FILES_DIR          a directory (a Docker volume) the results are written to
    PUBLIC_FILES_BASE  the https URL GET /files is reachable at from browsers,
                       e.g. https://remesh.three.ws/files

and serves the directory itself at GET /files/<name>, the same arrangement the
OpenUSD export worker has run in production since 2026-12-15. GCS_BUCKET, when
set, still wins, so a Cloud Run deploy behaves exactly as before.

The local backend speaks the small subset of the google.cloud.storage Bucket and
Blob API the workers call (blob(), upload_from_string(), download_as_bytes(),
exists()), so a worker swaps `storage.Client().bucket(name)` for
`open_bucket(name)` and `https://storage.googleapis.com/...` for
`public_url(bucket, name)` and nothing else changes.

Only finished artifacts are served. Task records (`*.task.json`, `*/tasks/*`)
and anything that is not a model, texture, image or manifest stay private, and
a name that tries to leave the directory is refused before it touches the disk.
"""

from __future__ import annotations

import logging
import os
import time
from pathlib import Path
from typing import Optional

log = logging.getLogger("result_store")

# The artifact types a browser or the API reads back. Anything else (task
# records, temporary files) is never served, even if it sits in FILES_DIR.
SERVED_TYPES = {
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".bin": "application/octet-stream",
    ".obj": "text/plain; charset=utf-8",
    ".mtl": "text/plain; charset=utf-8",
    ".stl": "model/stl",
    ".ply": "application/octet-stream",
    ".fbx": "application/octet-stream",
    ".usdz": "model/vnd.usdz+zip",
    ".3mf": "model/3mf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".json": "application/json",
    ".zip": "application/zip",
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
        # Set by callers that copy GCS idioms; meaningless on a local disk.
        self.cache_control = None
        self.content_type = None

    @property
    def path(self) -> Path:
        return self._path

    def upload_from_string(self, data, content_type: Optional[str] = None, **_gcs_kwargs) -> None:
        if isinstance(data, str):
            data = data.encode("utf-8")
        self._path.parent.mkdir(parents=True, exist_ok=True)
        # Write then rename, so a reader never sees half a file and a crash
        # mid-write leaves the previous version (or nothing) in place.
        tmp = self._path.parent / f".{self._path.name}.{os.getpid()}.{time.monotonic_ns()}.tmp"
        with open(tmp, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, self._path)

    def upload_from_filename(self, filename, content_type: Optional[str] = None, **_gcs_kwargs) -> None:
        self.upload_from_string(Path(filename).read_bytes(), content_type=content_type)

    def download_as_bytes(self, **_gcs_kwargs) -> bytes:
        try:
            return self._path.read_bytes()
        except FileNotFoundError as exc:
            raise LocalNotFound(self.name) from exc

    def exists(self, **_gcs_kwargs) -> bool:
        return self._path.is_file()


class LocalBucket:
    """A directory that answers the bucket calls the workers make."""

    def __init__(self, root, public_base: str):
        self.root = Path(root).resolve()
        self.public_base = public_base.rstrip("/")
        self.name = "local"
        self.root.mkdir(parents=True, exist_ok=True)

    def blob(self, name: str) -> LocalBlob:
        return LocalBlob(self.root, name)


def local_config() -> Optional[tuple[str, str]]:
    """(FILES_DIR, PUBLIC_FILES_BASE) when this worker keeps results locally."""
    if os.environ.get("GCS_BUCKET"):
        return None
    files_dir = os.environ.get("FILES_DIR", "").strip()
    if not files_dir:
        return None
    base = os.environ.get("PUBLIC_FILES_BASE", "").strip().rstrip("/")
    if not base.startswith("https://"):
        raise RuntimeError("FILES_DIR needs PUBLIC_FILES_BASE, the https URL of GET /files")
    return files_dir, base


def require_storage_config() -> None:
    """Fail at boot, with the fix in the message, when no store is configured."""
    if not os.environ.get("GCS_BUCKET") and local_config() is None:
        raise RuntimeError("set GCS_BUCKET, or FILES_DIR with PUBLIC_FILES_BASE")


def open_bucket(gcs_bucket_name: str = ""):
    """The local directory when FILES_DIR is set (and GCS_BUCKET is not), else
    the GCS bucket. google.cloud.storage is imported only on that path."""
    cfg = local_config()
    if cfg is not None:
        files_dir, base = cfg
        log.info("results go to %s, served at %s", files_dir, base)
        return LocalBucket(files_dir, base)
    if not gcs_bucket_name:
        raise RuntimeError("set GCS_BUCKET, or FILES_DIR with PUBLIC_FILES_BASE")
    from google.cloud import storage

    return storage.Client().bucket(gcs_bucket_name)


def public_url(bucket, name: str) -> str:
    """The URL a browser fetches the object from."""
    if isinstance(bucket, LocalBucket):
        return f"{bucket.public_base}/{_clean_name(name)}"
    # A stand-in bucket (a test double) may carry no name; GCS_BUCKET is what
    # every worker built this URL from before this module existed.
    bucket_name = getattr(bucket, "name", None) or os.environ.get("GCS_BUCKET", "")
    return f"https://storage.googleapis.com/{bucket_name}/{name}"


def is_not_found(exc: BaseException) -> bool:
    return isinstance(exc, LocalNotFound) or exc.__class__.__name__ == "NotFound"


def servable_path(bucket, name: str) -> Optional[Path]:
    """The file GET /files/<name> may answer with, or None (a 404)."""
    if not isinstance(bucket, LocalBucket):
        return None
    try:
        name = _clean_name(name)
    except ValueError:
        return None
    leaf = name.rsplit("/", 1)[-1]
    if leaf.startswith(".") or leaf.endswith(".task.json") or "/tasks/" in f"/{name}":
        return None
    suffix = Path(leaf).suffix.lower()
    if suffix not in SERVED_TYPES:
        return None
    path = (bucket.root / name).resolve()
    if bucket.root not in path.parents or not path.is_file():
        return None
    return path


def prune(bucket, max_age_s: float) -> int:
    """Delete files older than max_age_s. Returns how many went.

    Callers mirror anything they keep (the Game-Ready export copies its result
    into first-party storage), so a worker's own copy only has to outlive the
    poll and the first download. Without this the volume grows forever.
    """
    if not isinstance(bucket, LocalBucket) or max_age_s <= 0:
        return 0
    cutoff = time.time() - max_age_s
    removed = 0
    for path in bucket.root.rglob("*"):
        try:
            if path.is_file() and path.stat().st_mtime < cutoff:
                path.unlink()
                removed += 1
        except OSError:
            continue
    return removed


def mount_files_route(app, get_bucket, prune_every_s: float = 3600.0) -> None:
    """GET/HEAD /files/<name>: serve a finished artifact from the local store.

    No auth, like a public bucket object: names carry an unguessable task id.
    CORS is open so the Forge viewer can load a GLB cross-origin, exactly as it
    did from the public bucket. Files older than FILES_TTL_HOURS (default 72)
    are pruned at most once per `prune_every_s`.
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
