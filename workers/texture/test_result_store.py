"""Tests for result_store.py."""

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
            blob = bucket.blob("textures/abc.glb")
            blob.upload_from_string(b"glb-bytes", content_type="model/gltf-binary")
            assert blob.download_as_bytes() == b"glb-bytes"
            assert rs.public_url(bucket, "textures/abc.glb") == f"{BASE}/textures/abc.glb"
            bucket.blob("textures/tasks/t.json").upload_from_string('{"status":"done"}')
            assert bucket.blob("textures/tasks/t.json").download_as_bytes() == b'{"status":"done"}'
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
        for name in ("textures/a.glb", "textures/a.json", "textures/tasks/1.json", "textures/tasks/1.glb", "textures/a.py"):
            bucket.blob(name).upload_from_string(b"x")
        assert rs.servable_path(bucket, "textures/a.glb") is not None
        assert rs.servable_path(bucket, "textures/a.json") is None
        assert rs.servable_path(bucket, "textures/tasks/1.json") is None
        assert rs.servable_path(bucket, "textures/tasks/1.glb") is None
        assert rs.servable_path(bucket, "textures/a.py") is None
        assert rs.servable_path(bucket, "textures/missing.glb") is None


def test_prune_removes_only_old_files():
    with tempfile.TemporaryDirectory() as tmp:
        bucket = rs.LocalBucket(tmp, BASE)
        old = ("textures/old.glb", "textures/tasks/old.json", "tiles/id/old.png")
        kept = ("textures/new.glb", "thesis.docx", "other/old.glb")  # the last two are not the service's
        past = time.time() - 10_000
        for name in old + kept:
            bucket.blob(name).upload_from_string(b"x")
            if "new" not in name:
                os.utime(bucket.root / name, (past, past))
        assert rs.prune(bucket, 5_000) == len(old)
        assert not any((bucket.root / name).exists() for name in old)
        assert all((bucket.root / name).exists() for name in kept)


def test_files_route_serves_with_cors_and_hides_records():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    with tempfile.TemporaryDirectory() as tmp:
        bucket = rs.LocalBucket(tmp, BASE)
        bucket.blob("textures/m.glb").upload_from_string(b"glb")
        bucket.blob("textures/tasks/m.json").upload_from_string(b"{}")
        app = FastAPI()
        rs.mount_files_route(app, lambda: bucket)
        client = TestClient(app)
        r = client.get("/files/textures/m.glb")
        assert r.status_code == 200, r.status_code
        assert r.content == b"glb"
        assert r.headers["content-type"] == "model/gltf-binary"
        assert r.headers["access-control-allow-origin"] == "*"
        assert client.head("/files/textures/m.glb").status_code == 200
        assert client.get("/files/textures/tasks/m.json").status_code == 404
        assert client.get("/files/textures/none.glb").status_code == 404
        assert client.get("/files/%2e%2e/etc/passwd").status_code == 404
