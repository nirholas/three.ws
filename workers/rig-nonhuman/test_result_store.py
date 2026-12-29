"""Tests for result_store.py: python test_result_store.py"""

from __future__ import annotations

import os
import tempfile
import time
from pathlib import Path

import result_store as rs

BASE = "https://w.example/files"


def _with_env(**values):
    saved = {k: os.environ.get(k) for k in ("GCS_BUCKET", "FILES_DIR", "PUBLIC_FILES_BASE", "FILES_TTL_HOURS")}
    for k in saved:
        os.environ.pop(k, None)
    os.environ.update(values)
    return saved


def _restore(saved):
    for k, v in saved.items():
        if v is None:
            os.environ.pop(k, None)
        else:
            os.environ[k] = v


def test_local_round_trip_and_url():
    with tempfile.TemporaryDirectory() as tmp:
        saved = _with_env(FILES_DIR=tmp, PUBLIC_FILES_BASE=BASE + "/")
        try:
            bucket = rs.open_bucket("")
            assert isinstance(bucket, rs.LocalBucket)
            blob = bucket.blob("rigs/abc.glb")
            blob.upload_from_string(b"glb-bytes", content_type="model/gltf-binary")
            assert blob.download_as_bytes() == b"glb-bytes"
            assert rs.public_url(bucket, "rigs/abc.glb") == f"{BASE}/rigs/abc.glb"
            bucket.blob("rigs/tasks/t.json").upload_from_string('{"status":"done"}')
            assert bucket.blob("rigs/tasks/t.json").download_as_bytes() == b'{"status":"done"}'
            # The atomic write leaves no temporary files behind.
            assert not [p for p in Path(tmp).rglob(".*.tmp")]
        finally:
            _restore(saved)


def test_missing_object_reads_as_not_found():
    with tempfile.TemporaryDirectory() as tmp:
        bucket = rs.LocalBucket(tmp, BASE)
        try:
            bucket.blob("x/missing.json").download_as_bytes()
        except rs.LocalNotFound:
            return
        raise AssertionError("expected LocalNotFound")


def test_gcs_bucket_wins_and_needs_no_files_dir():
    saved = _with_env(GCS_BUCKET="b", FILES_DIR="/nonexistent")
    try:
        assert rs.local_config() is None
        rs.require_storage_config()
    finally:
        _restore(saved)


def test_files_dir_alone_is_enough():
    saved = _with_env(FILES_DIR="/tmp/x")
    try:
        assert rs.local_config() == ("/tmp/x", "http://localhost:8080/files")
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
        os.environ["PUBLIC_FILES_BASE"] = "plain.example/files"
        try:
            rs.local_config()
            raise AssertionError("expected RuntimeError for a base without a scheme")
        except RuntimeError as exc:
            assert "PUBLIC_FILES_BASE" in str(exc)
    finally:
        _restore(saved)


def test_names_cannot_escape_the_root():
    with tempfile.TemporaryDirectory() as tmp:
        bucket = rs.LocalBucket(tmp, BASE)
        for bad in ("../etc/passwd", "/abs.glb", "a/../../b.glb", "a//b.glb", "a\\b.glb", "", "a/./b.glb"):
            try:
                bucket.blob(bad)
                raise AssertionError(f"accepted {bad!r}")
            except ValueError:
                pass
            assert rs.servable_path(bucket, bad) is None


def test_only_finished_models_are_served():
    with tempfile.TemporaryDirectory() as tmp:
        bucket = rs.LocalBucket(tmp, BASE)
        for name in ("rigs/a.glb", "rigs/a.json", "rigs/tasks/1.json", "rigs/tasks/1.glb", "rigs/a.py"):
            bucket.blob(name).upload_from_string(b"x")
        assert rs.servable_path(bucket, "rigs/a.glb") is not None
        assert rs.servable_path(bucket, "rigs/a.json") is None
        assert rs.servable_path(bucket, "rigs/tasks/1.json") is None
        assert rs.servable_path(bucket, "rigs/tasks/1.glb") is None
        assert rs.servable_path(bucket, "rigs/a.py") is None
        assert rs.servable_path(bucket, "rigs/missing.glb") is None


def test_prune_removes_only_old_files():
    with tempfile.TemporaryDirectory() as tmp:
        bucket = rs.LocalBucket(tmp, BASE)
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
        bucket = rs.LocalBucket(tmp, BASE)
        bucket.blob("rigs/m.glb").upload_from_string(b"glb")
        bucket.blob("rigs/tasks/m.json").upload_from_string(b"{}")
        app = FastAPI()
        rs.mount_files_route(app, lambda: bucket)
        client = TestClient(app)
        r = client.get("/files/rigs/m.glb")
        assert r.status_code == 200, r.status_code
        assert r.content == b"glb"
        assert r.headers["content-type"] == "model/gltf-binary"
        assert r.headers["access-control-allow-origin"] == "*"
        assert client.head("/files/rigs/m.glb").status_code == 200
        assert client.get("/files/rigs/tasks/m.json").status_code == 404
        assert client.get("/files/rigs/none.glb").status_code == 404
        assert client.get("/files/%2e%2e/etc/passwd").status_code == 404


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print(f"ok {name}")
    print("result_store: all tests pass")
