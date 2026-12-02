"""A job that arrives while the model is still loading waits for the load, then runs.

On the RTX PRO 6000 instance the cold load (35 GB of weights over the gcsfuse mount) measured
1109.8 s on 2026-12-02. The worker used to give a queued job a fixed 900 s, so the first job
after every cold start failed with "generation ran past its time limit" before a single step
ran. These drive _run directly, with no model, to pin the wait budget and the two ways the wait
can end without a model: the load gives up (fail at once) or the budget runs out.
"""
import asyncio
import os

os.environ.setdefault("API_KEY", "test-key")
os.environ.pop("LOAD_WAIT_SECS", None)
os.environ.pop("TASK_BUCKET", None)

import pytest

import main
from generation_config import parse_request

MEASURED_COLD_LOAD_S = 1109.8


@pytest.fixture()
def worker(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "LOCAL_TASK_DIR", tmp_path)
    monkeypatch.setattr(main, "_load_error", None)
    monkeypatch.setattr(main, "_tasks", {})
    monkeypatch.setattr(main, "_queue", [])
    return main


def _start(worker, task_id: str):
    """Set up the worker state the lifespan would, with the model not yet loaded."""
    worker._ready = asyncio.Event()
    worker._load_failed = asyncio.Event()
    worker._gpu_lock = asyncio.Lock()
    worker._queue.append(task_id)
    return worker._run(task_id, parse_request({"prompt": "a lighthouse at dusk"}))


def test_queued_job_waits_longer_than_a_measured_cold_load(worker, monkeypatch):
    seen = []
    real_wait_for = asyncio.wait_for

    async def spy(aw, timeout):
        # The first bounded wait in _run is the model wait. Record its budget and end it as if
        # the budget ran out, so the test needs neither a model nor twenty minutes.
        if not seen:
            seen.append(timeout)
            aw.close()
            raise asyncio.TimeoutError
        return await real_wait_for(aw, timeout)

    async def scenario():
        monkeypatch.setattr(asyncio, "wait_for", spy)
        await _start(worker, "coldjob")

    asyncio.run(scenario())
    assert seen, "_run never waited for the model"
    assert seen[0] >= MEASURED_COLD_LOAD_S * 1.5, (
        f"a queued job gives up after {seen[0]} s, but a cold load measured {MEASURED_COLD_LOAD_S} s"
    )
    record = worker._tasks["coldjob"]
    assert record["status"] == "failed"
    assert record["error_code"] == "model_load_timeout"
    assert "loading" in record["error"]


def test_queued_job_fails_at_once_when_the_load_gives_up(worker):
    async def scenario():
        job = asyncio.create_task(_start(worker, "deadload"))
        await asyncio.sleep(0.05)
        worker._load_error = "internal error (ref test)"
        worker._load_failed.set()
        await asyncio.wait_for(job, timeout=5)

    asyncio.run(scenario())
    record = worker._tasks["deadload"]
    assert record["status"] == "failed"
    assert record["error_code"] == "model_unavailable"
    assert "deadload" not in worker._queue


def test_wait_budget_is_configurable(monkeypatch):
    monkeypatch.setenv("LOAD_WAIT_SECS", "60")
    assert main._load_wait_secs() == 60.0
    monkeypatch.delenv("LOAD_WAIT_SECS")
    assert main._load_wait_secs() >= MEASURED_COLD_LOAD_S * 1.5
