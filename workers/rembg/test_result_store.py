"""
Tests for result_store.py (vendored: byte-identical in every worker that has it).

Runs with plain `python test_result_store.py` (the Docker build gate), and under
pytest. Needs fastapi + httpx for the /files route test, which every worker that
vendors this module already installs.
"""

from __future__ import annotations

import os
import tempfile
import time
from pathlib import Path

import result_store as rs


def _with_env(**values):
    saved = {k: os.environ.get(k) for k in ("GCS_BUCKET", "FILES_DIR", "PUBLIC_FILES_BASE", "FILES_TTL_HOURS")}
    for k in saved:
        os.environ.pop(k, None)
    os.environ.update({k: v for k, v in values.items() if v is not None})
    return saved


def _restore(saved):
    for k, v in saved.items():
        if v is None:
            os.environ.pop(k, None)
        else:
            os.environ[k] = v


def test_local_round_trip_and_url():
    with tempfile.TemporaryDirectory() as tmp:
        saved = _with_env(FILES_DIR=tmp, PUBLIC_FILES_BASE="https://w.example/files/")
        try:
            bucket = rs.open_bucket("")
            assert isinstance(bucket, rs.LocalBucket)
            blob = bucket.blob("remesh/abc.glb")
            blob.upload_from_string(b"glTF-bytes", content_type="model/gltf-binary", retry=object(), timeout=5)
            assert blob.exists()
            assert blob.download_as_bytes() == b"glTF-bytes"
            assert rs.public_url(bucket, "remesh/abc.glb") == "https://w.example/files/remesh/abc.glb"
            bucket.blob("seg/t.task.json").upload_from_string('{"status":"done"}')
            assert bucket.blob("seg/t.task.json").download_as_bytes() == b'{"status":"done"}'
            # No temp files are left behind by the atomic write.
            assert not [p for p in Path(tmp).rglob(".*.tmp")]
        finally:
            _restore(saved)


def test_missing_object_reads_as_not_found():
    with tempfile.TemporaryDirectory() as tmp:
        bucket = rs.LocalBucket(tmp, "https://w.example/files")
        try:
            bucket.blob("x/missing.json").download_as_bytes()
            raise AssertionError("expected LocalNotFound")
        except rs.LocalNotFound as exc:
            assert rs.is_not_found(exc)


def test_gcs_bucket_wins_and_needs_no_files_dir():
    saved = _with_env(GCS_BUCKET="b", FILES_DIR="/nonexistent", PUBLIC_FILES_BASE="https://x")
    try:
        assert rs.local_config() is None
        rs.require_storage_config()
    finally:
        _restore(saved)


def test_config_errors_name_the_fix():
    saved = _with_env()
    try:
        try:
            rs.require_storage_config()
            raise AssertionError("expected RuntimeError")
        except RuntimeError as exc:
            assert "FILES_DIR" in str(exc) and "GCS_BUCKET" in str(exc)
        os.environ["FILES_DIR"] = "/tmp/x"
        os.environ["PUBLIC_FILES_BASE"] = "http://plain.example/files"
        try:
            rs.local_config()
            raise AssertionError("expected RuntimeError for a non-https base")
        except RuntimeError as exc:
            assert "https" in str(exc)
    finally:
        _restore(saved)


def test_names_cannot_escape_the_root():
    with tempfile.TemporaryDirectory() as tmp:
        bucket = rs.LocalBucket(tmp, "https://w.example/files")
        for bad in ("../etc/passwd", "/abs.glb", "a/../../b.glb", "a//b.glb", "a\\b.glb", "", "a/./b.glb"):
            try:
                bucket.blob(bad)
                raise AssertionError(f"accepted {bad!r}")
            except ValueError:
                pass
            assert rs.servable_path(bucket, bad) is None


def test_only_artifacts_are_served():
    with tempfile.TemporaryDirectory() as tmp:
        bucket = rs.LocalBucket(tmp, "https://w.example/files")
        bucket.blob("seg/a.glb").upload_from_string(b"g")
        bucket.blob("seg/a.parts.json").upload_from_string(b"{}")
        bucket.blob("seg/a.task.json").upload_from_string(b"{}")
        bucket.blob("rembg/tasks/1.json").upload_from_string(b"{}")
        bucket.blob("seg/a.py").upload_from_string(b"x")
        assert rs.servable_path(bucket, "seg/a.glb") is not None
        assert rs.servable_path(bucket, "seg/a.parts.json") is not None
        assert rs.servable_path(bucket, "seg/a.task.json") is None
        assert rs.servable_path(bucket, "rembg/tasks/1.json") is None
        assert rs.servable_path(bucket, "seg/a.py") is None
        assert rs.servable_path(bucket, "seg/missing.glb") is None


def test_prune_removes_only_old_files():
    with tempfile.TemporaryDirectory() as tmp:
        bucket = rs.LocalBucket(tmp, "https://w.example/files")
        bucket.blob("a/old.glb").upload_from_string(b"o")
        bucket.blob("a/new.glb").upload_from_string(b"n")
        old = bucket.root / "a" / "old.glb"
        past = time.time() - 10_000
        os.utime(old, (past, past))
        assert rs.prune(bucket, 5_000) == 1
        assert not old.exists()
        assert (bucket.root / "a" / "new.glb").exists()


def test_files_route_serves_with_cors_and_hides_records():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    with tempfile.TemporaryDirectory() as tmp:
        bucket = rs.LocalBucket(tmp, "https://w.example/files")
        bucket.blob("remesh/m.glb").upload_from_string(b"glTF")
        bucket.blob("remesh/m.task.json").upload_from_string(b"{}")
        app = FastAPI()
        rs.mount_files_route(app, lambda: bucket)
        client = TestClient(app)
        r = client.get("/files/remesh/m.glb")
        assert r.status_code == 200, r.status_code
        assert r.content == b"glTF"
        assert r.headers["content-type"] == "model/gltf-binary"
        assert r.headers["access-control-allow-origin"] == "*"
        assert client.head("/files/remesh/m.glb").status_code == 200
        assert client.get("/files/remesh/m.task.json").status_code == 404
        assert client.get("/files/remesh/none.glb").status_code == 404
        assert client.get("/files/%2e%2e/etc/passwd").status_code == 404


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print(f"ok {name}")
    print("result_store: all tests pass")
