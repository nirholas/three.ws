"""The acceptance script against the real front with a fake GPU behind it."""

import pytest
from fastapi.testclient import TestClient

import settings
import smoke
from front import create_front
from test_front import KEY, FakeBackend


class InstantGpu(FakeBackend):
    def __init__(self, outcome):
        super().__init__()
        self.outcome = outcome

    async def spawn(self, task_id, job):
        assert job["images"][0].startswith("data:image/png;base64,")
        record = {"task_id": task_id, "status": self.outcome, "elapsed_ms": 4000, "error": "no subject"}
        self.data[f"task:{task_id}"] = record
        self.files[task_id] = b"glTF" + b"\0" * 16
        return await super().spawn(task_id, job)


@pytest.mark.parametrize(("outcome", "ok"), [("done", True), ("failed", False), ("running", False)])
def test_one_photo(tmp_path, outcome, ok):
    photo = tmp_path / "a.png"
    photo.write_bytes(b"png")
    client = TestClient(create_front(InstantGpu(outcome), KEY), base_url="https://lane.modal.run")
    row = smoke.one(client, KEY, photo, "high", wait_s=0.2, sleep=lambda s: None)
    assert row["ok"] is ok and row["photo"] == "a.png"
    assert ("job_s" in row) is ok and ("error" in row) is not ok


def test_summary_counts_failures_and_the_idle_tail():
    rows = [{"ok": True, "job_s": 100.0}, {"ok": False, "error": "x"}]
    out = smoke.summarize(rows, 200.0)
    assert out["photos"] == 2 and out["finished"] == 1
    expected = (200 + settings.IDLE_BEFORE_SHUTDOWN_S) * settings.price_per_second()
    assert out["estimated_cost_usd"] == pytest.approx(expected, abs=0.001)
