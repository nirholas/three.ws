"""Run one check of an uploaded stage in a child process with hard limits.

A few kilobytes of USD can describe millions of prims, and a deeply nested file
can crash the parser. Neither must take the service down, so each request gets
its own process with a cap on memory and time.
"""

from __future__ import annotations

import multiprocessing as mp
import os
import shutil
import tempfile
from pathlib import Path

TIMEOUT_SECONDS = float(os.environ.get("CHECK_TIMEOUT_SECONDS", "60"))
MEMORY_BYTES = int(os.environ.get("CHECK_MEMORY_BYTES", str(4 * 1024 * 1024 * 1024)))

_CTX = mp.get_context("forkserver")
_CTX.set_forkserver_preload(["pxr.Usd", "validate", "inspect_stage", "omni.asset_validator"])


class CheckError(Exception):
    """kind: unreadable | outside | too_complex | failed"""

    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind = kind


def _limit(timeout: float) -> None:
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    # OpenUSD uses every core, so allow each of them the full time.
    cpu = int(timeout * (os.cpu_count() or 1)) + 5
    resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu))


def _scrub(value, folder: str):
    """Reports name the temp file the stage was written to; callers see only 'stage'."""
    if isinstance(value, str):
        return value.replace(folder + "/", "")
    if isinstance(value, list):
        return [_scrub(v, folder) for v in value]
    if isinstance(value, dict):
        return {k: _scrub(v, folder) for k, v in value.items()}
    return value


def _refuse_outside_files(path: str, folder: str) -> None:
    """A stage can name any file on this machine, and OpenUSD would open it."""
    from pxr import Usd

    stage = Usd.Stage.Open(path)  # held here, because the layers go when it goes
    for layer in stage.GetUsedLayers():
        real = layer.realPath
        if real and not os.path.realpath(real.split("[", 1)[0]).startswith(folder + os.sep):
            raise CheckError("outside", "The file refers to another file by its full path. Package the asset as USDZ first.")


def _child(conn, job: str, folder: str, name: str, timeout: float) -> None:
    os.environ.clear()
    try:
        _limit(timeout)
        from pxr import Tf

        path = os.path.join(folder, name)
        try:
            _refuse_outside_files(path, folder)
            if job == "validate":
                from validate import validate_file as work
            else:
                from inspect_stage import inspect_stage as work
            conn.send(("ok", _scrub(work(path), folder)))
        except Tf.ErrorException:
            conn.send(("unreadable", "OpenUSD could not open this file. It is damaged or not a USD file."))
    except CheckError as exc:
        conn.send((exc.kind, str(exc)))
    except MemoryError:
        conn.send(("too_complex", "This stage needs more memory to check than the limit allows."))
    except BaseException as exc:  # the parent must always get an answer
        conn.send(("failed", type(exc).__name__))
    finally:
        conn.close()


def run(job: str, data: bytes, extension: str, timeout: float | None = None) -> dict:
    """job is "validate" or "inspect". Raises CheckError."""
    timeout = TIMEOUT_SECONDS if timeout is None else timeout
    folder = os.path.realpath(tempfile.mkdtemp(prefix="usd-check-"))
    parent, child = _CTX.Pipe(duplex=False)
    try:
        name = "stage" + extension
        Path(folder, name).write_bytes(data)
        proc = _CTX.Process(target=_child, args=(child, job, folder, name, timeout), daemon=True)
        proc.start()
        child.close()
        try:
            if not parent.poll(timeout):
                raise CheckError("too_complex", f"Checking this stage took longer than {timeout:g} seconds.")
            try:
                kind, answer = parent.recv()
            except EOFError:
                raise CheckError("too_complex", "OpenUSD stopped while reading this stage. It may be nested too deeply or need too much memory.") from None
        finally:
            if proc.is_alive():
                proc.kill()
            proc.join(5)
    finally:
        parent.close()
        shutil.rmtree(folder, ignore_errors=True)
    if kind == "ok":
        return answer
    raise CheckError(kind, answer)
