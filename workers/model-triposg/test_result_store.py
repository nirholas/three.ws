import os
import time
import uuid

import pytest

import result_store


def test_names_cannot_leave_the_directory(tmp_path):
    bucket = result_store.LocalBucket(tmp_path / "files", "http://x/files/")
    (tmp_path / "secret.glb").write_bytes(b"x")
    for bad in ("../secret.glb", "/etc/passwd", "a//b.glb", "a\\b.glb", "", "./a.glb"):
        with pytest.raises(ValueError):
            bucket.blob(bad)
        assert result_store.servable_path(bucket, bad) is None
    (bucket.root / "link.glb").symlink_to(tmp_path / "secret.glb")
    assert result_store.servable_path(bucket, "link.glb") is None


def test_only_finished_glb_files_are_served(tmp_path):
    bucket = result_store.LocalBucket(tmp_path, "http://x/files/")
    for name in ("triposg/a.glb", "triposg/a.json", "triposg/tasks/a.glb", "triposg/.a.glb"):
        bucket.blob(name).upload_from_string("x")
    assert result_store.servable_path(bucket, "triposg/a.glb").name == "a.glb"
    for name in ("triposg/a.json", "triposg/tasks/a.glb", "triposg/.a.glb", "triposg/b.glb"):
        assert result_store.servable_path(bucket, name) is None
    assert result_store.public_url(bucket, "triposg/a.glb") == "http://x/files/triposg/a.glb"


def test_only_our_own_old_files_are_deleted(tmp_path):
    bucket = result_store.LocalBucket(tmp_path, "http://x/files")
    old, new = str(uuid.uuid4()), str(uuid.uuid4())
    ours = [f"triposg/{old}.glb", f"triposg/tasks/{old}.json", f"triposg/.{old}.glb.7.123.tmp"]
    others = [
        "someone/thesis.docx",
        f"{old}.glb",
        "triposg/model_index.json",
        "triposg/chair.glb",
        f"triposg/vae/{old}.glb",
        f"triposg/tasks/{old}.txt",
    ]
    recent = [f"triposg/{new}.glb", f"triposg/tasks/{new}.json"]
    for name in ours + others + recent:
        bucket.blob(name).upload_from_string(b"x")
    for name in ours + others:
        os.utime(tmp_path / name, (time.time() - 7200,) * 2)
    assert result_store.prune(bucket, 3600) == len(ours)
    left = {str(p.relative_to(tmp_path)) for p in tmp_path.rglob("*") if p.is_file()}
    assert left == set(others + recent)


def test_a_store_must_be_set(monkeypatch):
    monkeypatch.delenv("FILES_DIR", raising=False)
    monkeypatch.delenv("GCS_BUCKET", raising=False)
    with pytest.raises(RuntimeError, match="FILES_DIR"):
        result_store.require_storage_config()
