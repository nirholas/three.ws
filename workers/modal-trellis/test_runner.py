"""The runner around a stand-in for model-trellis main.py.

test_worker_still_has_what_we_use reads the real main.py, so a rename there
fails here instead of in production.
"""

import ast
import asyncio
import re
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest

from instance_health import MemorySample, should_recycle
from runner import ModelLoadError, Runner
from storage_backend import LocalStorage

TASK = "3f2c1f9e-6f0b-4b5e-9a51-0f1f5f7a1c11"
JOB = {"images": ["https://e.com/a.png"], "tier": "high", "seed": 7, "quality": {"ss_steps": 25}}


def make_worker(tmp_path, outcome="done", load_error=None):
    storage = LocalStorage(tmp_path / "local")
    worker = SimpleNamespace(
        app=object(), _tasks={}, _task_locks={}, _load_error=None, calls=[],
        _ready=None, _memory_baseline=None, _vram_baseline=None,
        VRAM_RECYCLE_FRACTION=0.9, VRAM_RECYCLE_MIN_GROWTH=0.1,
        should_recycle=should_recycle, read_memory=lambda: None, _read_vram=lambda: None,
        safe_error=lambda exc, context="": "error ref 123",
        _get_local_storage=lambda: storage,
    )

    @asynccontextmanager
    async def lifespan(app):
        worker._ready = asyncio.Event()

        async def load():
            await asyncio.sleep(0.01)
            if load_error:
                worker._load_error = load_error
            else:
                worker._ready.set()

        worker.loading = asyncio.create_task(load())
        yield

    async def run_job(task_id, *args):
        worker.calls.append(args)
        if outcome == "raise":
            raise RuntimeError("secret internal path")
        fields = {"status": outcome}
        if outcome == "done":
            path = storage.write_result(task_id, b"glTF-model")
            fields.update(result_url=f"/results/{task_id}.glb", result_path=str(path), elapsed_ms=5)
        if outcome == "failed":
            fields["error"] = "image source e.com returned HTTP 404"
        worker._tasks[task_id] = {"task_id": task_id, **fields}

    worker.lifespan, worker._run_job = lifespan, run_job
    return worker, storage


def run(worker, tmp_path):
    events = []

    async def go():
        runner = Runner(worker, str(tmp_path / "volume"))
        await runner.start(poll_s=0.001)

        async def put(key, record):
            events.append(record)

        async def commit():
            events.append("commit")

        return await runner.run(TASK, JOB, put, commit)

    return asyncio.run(go()), events


def test_finished_model_is_saved_before_the_job_reads_done(tmp_path):
    worker, storage = make_worker(tmp_path)
    record, events = run(worker, tmp_path)
    assert [e if e == "commit" else e["status"] for e in events] == ["running", "commit", "done"]
    assert (tmp_path / "volume" / f"{TASK}.glb").read_bytes() == b"glTF-model"
    # Paths inside the container mean nothing to the caller.
    assert "result_path" not in record and "result_url" not in record
    assert not storage.result_path(TASK).exists() and worker._tasks == {}
    assert worker.calls == [(JOB["images"], "neutral", JOB["quality"], 7, "high", None, None)]


def test_worker_failure_reason_is_kept(tmp_path):
    record, events = run(make_worker(tmp_path, "failed")[0], tmp_path)
    assert record["status"] == "failed" and "HTTP 404" in record["error"] and "commit" not in events


def test_crash_becomes_a_failed_record_without_internals(tmp_path):
    record, _ = run(make_worker(tmp_path, "raise")[0], tmp_path)
    assert record["status"] == "failed" and record["error"] == "error ref 123"


def test_job_that_never_finishes_is_not_left_running(tmp_path):
    record, _ = run(make_worker(tmp_path, "running")[0], tmp_path)
    assert record["status"] == "failed"


def test_spent_load_retries_raise(tmp_path):
    with pytest.raises(ModelLoadError):
        run(make_worker(tmp_path, load_error="no weights")[0], tmp_path)


def test_restart_only_when_memory_grew_near_the_limit(tmp_path):
    worker, _ = make_worker(tmp_path)
    runner = Runner(worker, str(tmp_path))
    assert runner.should_restart() is False
    worker._vram_baseline = MemorySample(40, 100, "cuda")
    worker._read_vram = lambda: MemorySample(95, 100, "cuda")
    assert runner.should_restart() is True


def test_worker_still_has_what_we_use():
    here = Path(__file__).resolve().parent
    source = (here.parent / "model-trellis" / "main.py").read_text(encoding="utf-8")
    tree = ast.parse(source)
    names = set()
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            names.add(node.name)
        elif isinstance(node, ast.ImportFrom):
            names.update(a.asname or a.name for a in node.names)
        elif isinstance(node, ast.Assign):
            names.update(t.id for t in node.targets if isinstance(t, ast.Name))
        elif isinstance(node, ast.AnnAssign):
            names.add(node.target.id)
    used = set(re.findall(r"(?:self\.worker|\bw)\.(\w+)", (here / "runner.py").read_text()))
    assert used and used <= names, used - names
    job = next(n for n in tree.body if getattr(n, "name", "") == "_run_job")
    assert [a.arg for a in job.args.args] == [
        "task_id", "images", "body_type", "quality", "seed", "tier", "matte", "rembg_model",
    ]
