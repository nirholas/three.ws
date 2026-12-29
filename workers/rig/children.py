"""Runs prepare.py and engine_worker.py as child processes that can be stopped."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import signal
import sys
import tempfile
from pathlib import Path

log = logging.getLogger("rig.children")

HERE = Path(__file__).resolve().parent
PREPARE_COMMAND = [sys.executable, str(HERE / "prepare.py")]
ENGINE_COMMAND = [sys.executable, str(HERE / "engine_worker.py")]
PREPARE_TIMEOUT_S = 240.0
ENGINE_START_TIMEOUT_S = 900.0

# prepare.py reads files from strangers and gets only these.
_PREPARE_ENV = (
    "PATH", "LANG", "LC_ALL", "GLTFPACK_BIN", "GLTFPACK_TIMEOUT_S", "MAX_VERTICES",
    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
    "SSL_CERT_FILE", "SSL_CERT_DIR", "PYTHONDONTWRITEBYTECODE",
)
# The engine needs whatever the GPU libraries read, but no keys.
_ENGINE_HIDDEN = ("API_KEY", "RIG_NONHUMAN_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "HF_TOKEN")


class JobError(Exception):
    """A job failed. The message is safe to show to the caller."""


def prepare_env(folder: str) -> dict[str, str]:
    env = {k: os.environ[k] for k in _PREPARE_ENV if k in os.environ}
    # Temporary files go into the job's folder, which is deleted even when the
    # process is killed. One thread each keeps the numeric libraries inside the
    # memory limit.
    return {**env, "TMPDIR": folder, "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"}


def engine_env(tmpdir: str) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if k not in _ENGINE_HIDDEN}
    return {**env, "TMPDIR": tmpdir}


async def _stop(proc) -> None:
    """Kill the child and everything it started."""
    if proc.returncode is None:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        await proc.wait()


async def _spawn(command: list[str], env: dict[str, str]):
    return await asyncio.create_subprocess_exec(
        *command, env=env, cwd=HERE, start_new_session=True,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
    )


def _result(answer: dict) -> dict:
    reason = answer.get("invalid") or answer.get("failed")
    if reason:
        raise JobError(reason)
    return answer


async def prepare(url: str, folder: str, allow_local: bool) -> str:
    """Fetch and check the model. Returns the silhouette label."""
    proc = await _spawn(PREPARE_COMMAND, prepare_env(folder))
    try:
        job = json.dumps({"url": url, "folder": folder, "allow_local": allow_local}).encode()
        out, _ = await asyncio.wait_for(proc.communicate(job), PREPARE_TIMEOUT_S)
    except asyncio.TimeoutError:
        raise JobError(f"fetching and checking the model took longer than {PREPARE_TIMEOUT_S:g}s") from None
    finally:
        await _stop(proc)
    try:
        answer = json.loads(out)
    except ValueError:
        raise JobError("the model could not be read; it may be damaged or too large") from None
    return _result(answer)["silhouette"]


class Engine:
    """The GPU process. One job at a time; the caller holds a lock around run()."""

    def __init__(self) -> None:
        self._proc = None
        self._tmpdir = ""
        self.device: str | None = None

    @property
    def ready(self) -> bool:
        return self._proc is not None and self._proc.returncode is None and self.device is not None

    async def start(self) -> None:
        await self.stop()
        self._tmpdir = tempfile.mkdtemp(prefix="rig-engine-")
        self._proc = await _spawn(ENGINE_COMMAND, engine_env(self._tmpdir))
        try:
            hello = await asyncio.wait_for(self._proc.stdout.readline(), ENGINE_START_TIMEOUT_S)
            self.device = json.loads(hello)["device"]
        except (asyncio.TimeoutError, ValueError, KeyError):
            await self.stop()
            raise RuntimeError("the rigging engine did not start; its log is above") from None
        except BaseException:
            await self.stop()
            raise
        log.info("engine ready on %s", self.device)

    async def stop(self) -> None:
        proc, self._proc, self.device = self._proc, None, None
        if proc is not None:
            await _stop(proc)
        # A killed job leaves its working files behind.
        shutil.rmtree(self._tmpdir, ignore_errors=True)

    async def run(self, folder: str, blendshapes: bool, timeout: float) -> None:
        """Rig the model in the folder. A job that times out takes the process
        with it, so it cannot keep using the GPU; the next job starts a new one."""
        if not self.ready:
            await self.start()
        try:
            self._proc.stdin.write(json.dumps({"folder": folder, "blendshapes": blendshapes}).encode() + b"\n")
            await self._proc.stdin.drain()
            line = await asyncio.wait_for(self._proc.stdout.readline(), timeout)
        except asyncio.TimeoutError:
            await self.stop()
            raise JobError(f"rigging timed out after {timeout:.0f}s") from None
        except ConnectionError:
            line = b""
        except BaseException:
            await self.stop()
            raise
        if not line:
            await self.stop()
            raise JobError("the rigging engine stopped while working on this model")
        _result(json.loads(line))
