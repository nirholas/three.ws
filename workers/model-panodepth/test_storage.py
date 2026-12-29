"""Local result storage: python -m pytest test_storage.py"""

import os
import time

import pytest

import storage

TASK = "0123456789abcdef0123456789abcdef"


@pytest.fixture
def store(tmp_path):
    return storage.LocalStore(tmp_path / "files", "https://depth.example/files/", ttl_hours=1)


def test_round_trip(store, tmp_path):
    src = tmp_path / "a.glb"
    src.write_bytes(b"glb")
    key = f"depth/{TASK}/scene.glb"
    store.upload_file(key, src)
    store.write_json(f"depth/{TASK}/task.json", {"status": "succeeded"})
    assert store.read_json(f"depth/{TASK}/task.json") == {"status": "succeeded"}
    assert store.read_json("depth/none/task.json") is None
    assert store.url(key) == f"https://depth.example/files/{key}"
    assert store.servable_path(key).read_bytes() == b"glb"
    assert sorted(p.name for p in (store.root / "depth" / TASK).iterdir()) == ["scene.glb", "task.json"]


def test_only_results_are_served(store):
    store.write_json(f"depth/{TASK}/task.json", {})
    (store.root / "secret").write_text("x")
    for key in (f"depth/{TASK}/task.json", "secret", f"depth/{TASK}/../../secret", "/etc/passwd", "",
                f"depth/{TASK}/scene.glb\n", f"depth/{TASK}/depth.exr"):
        assert store.servable_path(key) is None, key


def test_old_results_go_and_nothing_else_does(store):
    old, new = store.root / "depth" / TASK, store.root / "depth" / ("f" * 32)
    other = store.root / "depth" / "my-notes"
    for folder in (old, new, other):
        folder.mkdir(parents=True)
        (folder / "scene.glb").write_bytes(b"x")
    for folder in (old, other):
        os.utime(folder, (time.time() - 7200,) * 2)
    assert store.prune() == 1
    assert not old.exists() and new.exists() and other.exists()
    os.utime(new, (time.time() - 7200,) * 2)
    assert store.prune() == 0  # at most once an hour


def test_settings(monkeypatch, tmp_path):
    monkeypatch.delenv("FILES_DIR")
    with pytest.raises(RuntimeError, match="FILES_DIR"):
        storage.open_store()
    monkeypatch.setenv("FILES_DIR", str(tmp_path))
    assert isinstance(storage.open_store(), storage.LocalStore)
    monkeypatch.setenv("PUBLIC_FILES_BASE", "depth.example")
    with pytest.raises(RuntimeError, match="PUBLIC_FILES_BASE"):
        storage.open_store()
    monkeypatch.setenv("GCS_BUCKET", "a-bucket")
    assert isinstance(storage.open_store(), storage.GcsStore)  # nothing is contacted yet
