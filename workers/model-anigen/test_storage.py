"""storage_backend.py: both stores, and ids that try to leave the folder."""

import os
import time
import uuid

import pytest

from storage_backend import GcsStorage, LocalStorage

ID = str(uuid.UUID(int=1))


def test_local_round_trip(tmp_path):
    store = LocalStorage(tmp_path)
    store.write_task({"task_id": ID, "status": "done"})
    assert store.read_task(ID)["status"] == "done"
    assert store.write_result(ID, b"glTF") == f"/results/{ID}.glb"
    assert store.result_path(ID).read_bytes() == b"glTF"
    assert not list(tmp_path.rglob("*.tmp"))
    with pytest.raises(FileNotFoundError):
        store.read_task(str(uuid.uuid4()))


@pytest.mark.parametrize("bad", ["", "..", "../../etc/passwd", f"../{ID}", f"{{{ID}}}", ID.replace("-", "")])
def test_only_uuids_become_paths(tmp_path, bad):
    store = LocalStorage(tmp_path)
    for call in (store.result_path, store.read_task):
        with pytest.raises(ValueError):
            call(bad)


def test_old_files_are_deleted(tmp_path):
    store = LocalStorage(tmp_path, ttl_s=3600)
    old, new = ID, str(uuid.UUID(int=2))
    store.write_task({"task_id": old})
    store.write_result(old, b"old")
    for path in (store.result_path(old), store.tasks_dir / f"{old}.json"):
        os.utime(path, (time.time() - 7200,) * 2)
    store._last_prune = 0.0
    store.write_result(new, b"new")
    assert [p.name for p in tmp_path.rglob("*.*")] == [f"{new}.glb"]


def test_old_files_are_looked_for_once_an_hour(tmp_path):
    store = LocalStorage(tmp_path, ttl_s=3600)
    store.write_result(ID, b"old")
    os.utime(store.result_path(ID), (time.time() - 7200,) * 2)
    store.write_result(str(uuid.UUID(int=2)), b"new")
    assert store.result_path(ID).exists()


class NotFound(Exception):
    pass


class FakeBucket:
    def __init__(self):
        self.objects = {}

    def blob(self, name):
        bucket = self

        class Blob:
            def upload_from_string(self, data, content_type):
                bucket.objects[name] = data

            def download_as_bytes(self):
                if name not in bucket.objects:
                    raise NotFound(name)
                return bucket.objects[name]

        return Blob()


def test_bucket_round_trip():
    store = GcsStorage("my-bucket", FakeBucket())
    store.write_task({"task_id": ID, "status": "done"})
    assert store.read_task(ID)["status"] == "done"
    assert store.write_result(ID, b"glTF") == f"https://storage.googleapis.com/my-bucket/anigen/{ID}.glb"
    with pytest.raises(FileNotFoundError):
        store.read_task(str(uuid.uuid4()))
