"""Runs the unmodified model-trellis worker as one blocking job per call.

`main` is workers/model-trellis/main.py, baked into the image and imported as
is. Its HTTP routes are not served. We start its lifespan (the model load, with
its own retries), then await its `_run_job` directly, so the GPU call lasts
exactly as long as the job.
"""

from __future__ import annotations

import asyncio
import logging
import time
from pathlib import Path
from typing import Any, Awaitable, Callable, Optional

log = logging.getLogger("modal-trellis.runner")

PutRecord = Callable[[str, dict], Awaitable[None]]


class ModelLoadError(RuntimeError):
    pass


class Runner:
    def __init__(self, worker: Any, results_dir: str, clock: Callable[[], float] = time.time):
        self.worker = worker
        self.results_dir = Path(results_dir)
        self.clock = clock
        self._lifespan: Optional[Any] = None

    async def start(self, poll_s: float = 0.5) -> None:
        """Load the model, or raise once the worker has spent its load retries."""
        self._lifespan = self.worker.lifespan(self.worker.app)
        await self._lifespan.__aenter__()
        while not self.worker._ready.is_set():
            if self.worker._load_error:
                raise ModelLoadError(self.worker._load_error)
            await asyncio.sleep(poll_s)

    async def run(
        self,
        task_id: str,
        job: dict,
        put_record: PutRecord,
        commit_results: Callable[[], Awaitable[None]],
    ) -> dict:
        base = {"task_id": task_id, "model": "trellis-large"}
        await put_record(task_id, {**base, "status": "running", "updated_at": self.clock()})
        try:
            await self.worker._run_job(
                task_id,
                job["images"],
                job.get("body_type") or "neutral",
                job.get("quality"),
                job.get("seed"),
                job.get("tier"),
                job.get("matte"),
                job.get("rembg_model"),
            )
            record = {**base, **self.worker._tasks.get(task_id, {})}
            if record.get("status") == "done":
                local = Path(record.pop("result_path"))
                record.pop("result_url", None)
                self.results_dir.mkdir(parents=True, exist_ok=True)
                target = self.results_dir / f"{task_id}.glb"
                await asyncio.to_thread(_copy, local, target)
                # "done" is only written once the model is readable elsewhere.
                await commit_results()
            elif record.get("status") != "failed":
                record.update(status="failed", error="the job ended without a result")
        except Exception as exc:  # noqa: BLE001 - every job must end with a record
            log.exception("[%s] job failed", task_id)
            record = {
                **base,
                "status": "failed",
                "error": self.worker.safe_error(exc, context=f"[{task_id}] modal job"),
            }
        finally:
            self._forget(task_id)
        record["updated_at"] = self.clock()
        await put_record(task_id, record)
        return record

    def _forget(self, task_id: str) -> None:
        """Drop the job from the worker's memory and local disk."""
        self.worker._tasks.pop(task_id, None)
        self.worker._task_locks.pop(task_id, None)
        storage = self.worker._get_local_storage()
        for path in (storage.result_path(task_id), storage.task_path(task_id)):
            path.unlink(missing_ok=True)

    def should_restart(self) -> bool:
        """The worker's own memory rule, minus its SIGTERM: Modal stops the container."""
        w = self.worker
        return w.should_recycle(w.read_memory(), w._memory_baseline) or w.should_recycle(
            w._read_vram(), w._vram_baseline, w.VRAM_RECYCLE_FRACTION, w.VRAM_RECYCLE_MIN_GROWTH
        )


def _copy(source: Path, target: Path) -> None:
    temporary = target.with_suffix(".tmp")
    temporary.write_bytes(source.read_bytes())
    temporary.replace(target)
