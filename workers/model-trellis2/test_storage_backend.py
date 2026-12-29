import json
import threading
import uuid

import pytest

from storage_backend import GcsStorage, LocalStorage, TaskNotFound, normalize_task_id

TASK_ID = "8a1d2c3b-0000-4000-8000-000000000000"


def test_task_and_result_round_trip(tmp_path):
    storage = LocalStorage(tmp_path)
    task = {"task_id": TASK_ID, "status": "done", "updated_at": 123.0}
    storage.write_task(task)
    assert LocalStorage(tmp_path).read_task(TASK_ID) == task
    assert storage.write_result(TASK_ID, b"glTF") == f"/results/{TASK_ID}.glb"
    assert storage.result_path(TASK_ID).read_bytes() == b"glTF"


@pytest.mark.parametrize(
    "task_id", ["../escape", "not-a-uuid", "{" + TASK_ID + "}", TASK_ID + "/mesh", TASK_ID.replace("-", "")]
)
def test_task_ids_cannot_leave_the_folder(tmp_path, task_id):
    with pytest.raises(ValueError):
        normalize_task_id(task_id)
    with pytest.raises(ValueError):
        LocalStorage(tmp_path).read_task(task_id)
    with pytest.raises(ValueError):
        LocalStorage(tmp_path).result_path(task_id)


def test_an_unknown_task_is_not_found(tmp_path):
    with pytest.raises(TaskNotFound):
        LocalStorage(tmp_path).read_task(TASK_ID)


def test_overlapping_writes_of_one_record_leave_a_whole_one(tmp_path):
    storage = LocalStorage(tmp_path)
    errors = []

    def write(n):
        try:
            for _ in range(30):
                storage.write_task({"task_id": TASK_ID, "n": n, "pad": "x" * 20_000 * n})
        except Exception as exc:
            errors.append(exc)

    threads = [threading.Thread(target=write, args=(n,)) for n in (1, 2, 3)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    task = storage.read_task(TASK_ID)
    assert not errors and len(task["pad"]) == 20_000 * task["n"]
    assert list(tmp_path.rglob("*.tmp")) == []


class NotFound(Exception):
    """Named like google.api_core.exceptions.NotFound."""


class FakeBlob:
    cache_control = None

    def __init__(self, objects, name):
        self.objects, self.name = objects, name

    def upload_from_string(self, data, content_type):
        self.objects[self.name] = (data, content_type, self.cache_control)

    def download_as_bytes(self):
        if self.name not in self.objects:
            raise NotFound(self.name)
        return self.objects[self.name][0].encode()


class FakeBucket:
    def __init__(self):
        self.objects = {}

    def blob(self, name):
        return FakeBlob(self.objects, name)


def test_bucket_round_trip():
    bucket = FakeBucket()
    storage = GcsStorage("models", bucket)
    storage.write_task({"task_id": TASK_ID, "status": "running"})
    assert storage.read_task(TASK_ID)["status"] == "running"
    # A cached record would make a running job look dead.
    data, content_type, cache_control = bucket.objects[f"tasks/{TASK_ID}.json"]
    assert (json.loads(data)["status"], content_type, cache_control) == ("running", "application/json", "no-store")
    url = storage.write_result(TASK_ID, b"glTF")
    assert url == f"https://storage.googleapis.com/models/trellis2/{TASK_ID}.glb"
    assert bucket.objects[f"trellis2/{TASK_ID}.glb"][:2] == (b"glTF", "model/gltf-binary")
    with pytest.raises(TaskNotFound):
        storage.read_task(str(uuid.uuid4()))
    with pytest.raises(ValueError):
        storage.read_task("../x")


def test_a_bucket_outage_is_not_a_missing_task():
    class BrokenBlob:
        def download_as_bytes(self):
            raise ConnectionError("storage is down")

    class Broken:
        def blob(self, name):
            return BrokenBlob()

    with pytest.raises(ConnectionError):
        GcsStorage("models", Broken()).read_task(TASK_ID)
