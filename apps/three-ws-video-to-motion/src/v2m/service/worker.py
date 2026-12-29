"""The capture worker: claims jobs from the queue and runs each in a child process.

Production runs this container with NO network (``network_mode: none``): every
input has already been downloaded by the API's fetcher into the shared volume.

Per job, the parent process:
* forks a child with an address-space limit, so one hostile video cannot take
  the worker down;
* renews the job's lease every few seconds and relays the child's progress;
* passes cancellation to the child and kills it after a grace period;
* kills the child at the job timeout;
* records the outcome: done, failed (permanent), retried with backoff
  (unexpected errors), or cancelled.

``V2M_WORKERS`` loops run side by side (default 1).
"""

from __future__ import annotations

import json
import logging
import multiprocessing as mp
import os
import resource
import signal
import socket
import sys
import time
import traceback

from .config import Settings
from .jobs import JobFailure, run_capture, run_loop, run_retarget
from .store import Job, Store

LEASE_S = 60.0
HEARTBEAT_S = 3.0
CANCEL_GRACE_S = 10.0

log = logging.getLogger("v2m.worker")


def _log(event: str, **kw) -> None:
    print(json.dumps({"ts": round(time.time(), 3), "svc": "worker", "event": event, **kw}), flush=True)


def _touch_alive(settings: Settings) -> None:
    """Readiness signal for the API: the mtime of this file says the worker loop is alive."""
    with open(os.path.join(settings.data_dir, "worker.alive"), "w") as f:
        f.write(str(time.time()))


def _child(job: Job, settings: Settings, conn, cancel_flag) -> None:
    """Runs one job. Sends ('progress', f, stage) messages, then ('done', result) or ('error', code, msg, retryable)."""
    try:
        resource.setrlimit(resource.RLIMIT_AS, (settings.worker_mem_bytes, settings.worker_mem_bytes))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    except (ValueError, OSError):
        pass
    signal.signal(signal.SIGTERM, signal.SIG_DFL)
    store = Store(settings.data_dir, settings.result_ttl_s)
    last = [0.0]

    def progress(f: float, stage: str) -> None:
        now = time.time()
        if now - last[0] > 0.5 or f >= 0.99:
            last[0] = now
            conn.send(("progress", float(f), stage))

    def cancelled() -> bool:
        return cancel_flag.is_set()

    try:
        if job.kind == "capture":
            result = run_capture(store, job.id, job.params, settings.model, progress, cancelled)
        elif job.kind == "loop":
            result = run_loop(store, job.id, job.params, progress)
        elif job.kind == "retarget":
            result = run_retarget(store, job.id, job.params, progress)
        else:
            raise JobFailure("bad_kind", f"Unknown job kind {job.kind}.")
        conn.send(("done", result))
    except JobFailure as e:
        conn.send(("error", e.code, str(e), False))
    except MemoryError:
        conn.send(("error", "too_complex", "The video needed more memory than this service allows. Try a shorter or smaller clip.", False))
    except Exception as e:  # unexpected: retry with backoff
        conn.send(("error", "internal", f"Internal error ({type(e).__name__}).", True))
        traceback.print_exc(file=sys.stderr)
    finally:
        conn.close()


def run_one(store: Store, settings: Settings, job: Job, worker_id: str) -> str:
    ctx = mp.get_context("fork")
    parent, child = ctx.Pipe(duplex=False)
    cancel_flag = ctx.Event()
    p = ctx.Process(target=_child, args=(job, settings, child, cancel_flag), daemon=True)
    t0 = time.time()
    _log("job_start", job=job.id, kind=job.kind, attempt=job.attempts)
    p.start()
    child.close()
    outcome: tuple | None = None
    progress, stage = 0.0, "starting"
    cancel_at: float | None = None
    last_beat = 0.0
    while True:
        if parent.poll(0.5):
            try:
                msg = parent.recv()
            except EOFError:
                break
            if msg[0] == "progress":
                progress, stage = msg[1], msg[2]
            else:
                outcome = msg
                break
        if not p.is_alive() and not parent.poll(0):
            break
        now = time.time()
        if now - last_beat >= HEARTBEAT_S:
            last_beat = now
            alive = store.heartbeat(job.id, worker_id, LEASE_S, progress, stage)
            _touch_alive(settings)
            if not alive and cancel_at is None:
                cancel_flag.set()
                cancel_at = now
        if cancel_at is not None and now - cancel_at > CANCEL_GRACE_S:
            p.kill()
            outcome = ("error", "cancelled", "The job was cancelled.", False)
            break
        if now - t0 > settings.job_timeout_s:
            p.kill()
            outcome = ("error", "timeout", f"The job took longer than {settings.job_timeout_s:.0f} s and was stopped.", False)
            break
    p.join(timeout=5)
    if p.is_alive():
        p.kill()
        p.join()
    secs = time.time() - t0
    if outcome is None:
        code = -p.exitcode if p.exitcode and p.exitcode < 0 else p.exitcode
        outcome = ("error", "crashed", f"The worker process stopped unexpectedly (code {code}).", True)
    fresh = store.get(job.id)
    if outcome[0] == "done":
        store.set_status(job.id, "done", result=outcome[1], error_code=None, error_message=None)
        status = "done"
    elif outcome[1] == "cancelled" or (fresh is not None and fresh.cancel_requested):
        store.set_status(job.id, "cancelled", error_code="cancelled", error_message="The job was cancelled.")
        status = "cancelled"
    elif outcome[3]:
        status = "retry" if store.retry_later(fresh or job, outcome[1], outcome[2]) else "failed"
    else:
        store.set_status(job.id, "failed", error_code=outcome[1], error_message=outcome[2])
        status = "failed"
    if status != "retry":
        store.delete_inputs(job.id)
    store.metric_add("v2m_jobs_finished_total", 1, kind=job.kind, status=status)
    if status == "done":
        store.metric_add("v2m_job_seconds_sum", secs, kind=job.kind)
        store.metric_add("v2m_job_seconds_count", 1, kind=job.kind)
    _log("job_end", job=job.id, kind=job.kind, status=status, code=None if status == "done" else outcome[1], seconds=round(secs, 2))
    return status


def loop(settings: Settings, index: int, stop: mp.synchronize.Event) -> None:
    store = Store(settings.data_dir, settings.result_ttl_s)
    worker_id = f"{socket.gethostname()}-{os.getpid()}-{index}"
    last_maint = 0.0
    _log("worker_ready", worker=worker_id)
    while not stop.is_set():
        now = time.time()
        if now - last_maint > 30:
            last_maint = now
            try:
                store.recover_expired_leases()
                if index == 0:
                    store.sweep()
                _touch_alive(settings)
            except Exception:  # never let maintenance kill the loop
                traceback.print_exc()
        job = store.claim(worker_id, LEASE_S)
        if job is None:
            stop.wait(1.0)
            continue
        try:
            run_one(store, settings, job, worker_id)
        except Exception:
            traceback.print_exc()
            store.retry_later(job, "internal", "Internal error.")


def main() -> None:
    settings = Settings.from_env()
    ctx = mp.get_context("fork")
    stop = ctx.Event()

    def handle(_sig, _frm):
        stop.set()

    signal.signal(signal.SIGTERM, handle)
    signal.signal(signal.SIGINT, handle)
    procs = [ctx.Process(target=loop, args=(settings, i, stop)) for i in range(max(1, settings.workers))]
    for p in procs:
        p.start()
    for p in procs:
        p.join()


if __name__ == "__main__":
    main()
