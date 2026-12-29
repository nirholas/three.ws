"""Task records in storage and in memory."""

import json

import pytest

from result_store import LocalBucket, LocalNotFound
from task_store import TaskNotFound, load_task, persist_task, prune_tasks

TASK_ID = "3f2c6a8e-1b7d-4c55-9a0e-5d1f2b3c4d5e"


def test_a_record_can_be_read_back_without_its_bookkeeping(tmp_path):
    bucket = LocalBucket(tmp_path, "http://x")
    persist_task(bucket, {"task_id": TASK_ID, "status": "done", "finished_at": 1.0})
    assert load_task(bucket, TASK_ID, (LocalNotFound,)) == {"task_id": TASK_ID, "status": "done"}
    assert json.loads((tmp_path / "textures" / "tasks" / f"{TASK_ID}.json").read_text())["status"] == "done"


@pytest.mark.parametrize("task_id", ["8a1d2c3b-0000-4000-8000-000000000000", "../../secrets", "", "not-a-uuid"])
def test_unknown_and_odd_ids(tmp_path, task_id):
    with pytest.raises(TaskNotFound):
        load_task(LocalBucket(tmp_path, "http://x"), task_id, (LocalNotFound,))


def test_only_finished_tasks_are_dropped():
    tasks = {"old": {"finished_at": 0.0}, "new": {"finished_at": 9_000.0}, "waiting": {"status": "queued"}}
    prune_tasks(tasks, now=10_000.0)
    assert set(tasks) == {"new", "waiting"}
