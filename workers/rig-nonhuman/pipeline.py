"""Runs UniRig and SkinTokens one after the other on a GLB.

Neither project has a Python API, so both are run as commands, the way their
own READMEs do:

  1. UniRig's generate_skeleton.sh predicts a skeleton and writes an .fbx.
  2. UniRig's merge.sh puts that skeleton into the original .glb, without
     weights. skeleton_roots.py then leaves one root joint, and skin_seed.py
     gives every joint a starting weight so that SkinTokens keeps it.
  3. SkinTokens' demo.py predicts the skin weights and writes the final .glb
     with the original textures and scale.

Run one job at a time: demo.py starts a helper on a fixed port.
"""

from __future__ import annotations

import logging
import os
import re
import signal
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Optional

from skeleton_roots import SkeletonNormalizeError, single_root_skeleton
from skin_seed import seed_skin_weights, skin_joint_count

log = logging.getLogger("rig-nonhuman.pipeline")

STEP_TIMEOUT_S = 600.0

# One joint cannot move anything, so a rig with fewer than this has failed.
MIN_RIG_JOINTS = 2

TAIL_LINES = 20
TAIL_CHARS = 2000
LOG_BYTES = 64 * 1024

# What the engines inherit of this service's environment. API_KEY, cloud
# credentials and proxy addresses are not on the list. This is no sandbox: the
# engines run as the same user, so code that took one over could still read them
# from this process.
PASSED_ENV = (
    "PATH", "HOME", "LANG", "LC_ALL", "TZ", "LD_LIBRARY_PATH",
    "CUDA_HOME", "CUDA_VISIBLE_DEVICES", "CUDA_DEVICE_ORDER",
    "NVIDIA_VISIBLE_DEVICES", "NVIDIA_DRIVER_CAPABILITIES",
    "PYTORCH_CUDA_ALLOC_CONF", "OMP_NUM_THREADS", "PYTHONDONTWRITEBYTECODE",
)
JOB_MARK = "RIG_STEP_MARK"

_ABS_PATH = re.compile(r"(?<![\w.])/(?:[\w.\-]+/)+([\w.\-]+)")


class PipelineStepError(RuntimeError):
    """A step failed, ran out of time or wrote no file.

    The message names the step and carries the end of its output, because UniRig
    prints its errors on stdout and still exits 0. It is returned to the caller,
    so folders are cut from the paths in it. The log has more of the output.
    """


def build_skeleton_cmd(mesh_glb: Path, skeleton_fbx: Path) -> list[str]:
    """UniRig: predict a skeleton for `mesh_glb`."""
    return [
        "bash", "launch/inference/generate_skeleton.sh",
        "--input", str(mesh_glb),
        "--output", str(skeleton_fbx),
    ]


def build_merge_cmd(skeleton_fbx: Path, mesh_glb: Path, merged_glb: Path) -> list[str]:
    """UniRig: put `skeleton_fbx` into `mesh_glb`."""
    return [
        "bash", "launch/inference/merge.sh",
        "--source", str(skeleton_fbx),
        "--target", str(mesh_glb),
        "--output", str(merged_glb),
    ]


def build_skin_cmd(merged_glb: Path, rigged_glb: Path) -> list[str]:
    """SkinTokens: predict weights for the skeleton that is in `merged_glb`."""
    return [
        "python3", "demo.py",
        "--input", str(merged_glb),
        "--output", str(rigged_glb),
        "--use_skeleton",
        "--use_transfer",
    ]


def _child_env(tmp: Path, mark: str) -> dict[str, str]:
    env = {name: os.environ[name] for name in PASSED_ENV if name in os.environ}
    env.update({
        JOB_MARK: mark,
        "TMPDIR": str(tmp),
        # The model files are in place (download_models.py), so nothing has to
        # reach the internet. extract.sh calls pip on every run.
        "HF_HUB_OFFLINE": "1",
        "PIP_NO_INDEX": "1",
        "GRADIO_ANALYTICS_ENABLED": "False",
        "WANDB_MODE": "disabled",
    })
    return env


def _marked_processes(mark: str) -> list[int]:
    needle = f"{JOB_MARK}={mark}".encode()
    found = []
    for entry in Path("/proc").glob("[0-9]*"):
        try:
            if needle in (entry / "environ").read_bytes().split(b"\0"):
                found.append(int(entry.name))
        except OSError:
            continue
    return found


def _kill_all(proc: subprocess.Popen, mark: str) -> None:
    """End everything the step started.

    The scripts put their work in the background, and demo.py's helper has its
    own process group, so neither killing `proc` nor its group is enough. A
    helper that lives on would hold the GPU and the port the next job needs.
    """
    if proc.poll() is None:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    for _ in range(100):
        pids = _marked_processes(mark)
        if not pids:
            break
        for pid in pids:
            try:
                os.kill(pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
        time.sleep(0.02)
    proc.wait()


def _read_end(path: Path) -> str:
    with open(path, "rb") as fh:
        fh.seek(0, os.SEEK_END)
        fh.seek(max(0, fh.tell() - LOG_BYTES))
        return fh.read().decode("utf-8", "replace").strip()


def _tail(text: str) -> str:
    lines = [line for line in re.split(r"[\r\n]+", text) if line.strip()]
    return _ABS_PATH.sub(r"\1", "\n".join(lines[-TAIL_LINES:]))[-TAIL_CHARS:]


def _run_step(
    cmd: list[str], cwd: Path, step: str, output: Path,
    deadline: float, stop: threading.Event,
) -> None:
    workdir = output.parent
    tmp = workdir / "tmp"
    tmp.mkdir(exist_ok=True)
    out_path, err_path = workdir / f"{step}.out", workdir / f"{step}.err"
    allowed = min(STEP_TIMEOUT_S, deadline - time.monotonic())
    if allowed <= 0:
        raise PipelineStepError(f"no time left for {step}")
    ends = time.monotonic() + allowed
    mark = uuid.uuid4().hex
    log.info("[%s] started", step)
    # Files, not pipes: a leftover background process would keep a pipe open and
    # block this thread long after the command itself has ended.
    with open(out_path, "wb") as out, open(err_path, "wb") as err:
        proc = subprocess.Popen(
            cmd, cwd=str(cwd), env=_child_env(tmp, mark), start_new_session=True,
            stdin=subprocess.DEVNULL, stdout=out, stderr=err,
        )
        try:
            while proc.poll() is None:
                if stop.is_set():
                    raise PipelineStepError(f"{step} was stopped because the service is shutting down")
                if time.monotonic() >= ends:
                    raise PipelineStepError(f"{step} timed out after {allowed:.0f}s")
                time.sleep(0.05)
        finally:
            _kill_all(proc, mark)
    if proc.returncode == 0 and output.is_file():
        return
    stdout, stderr = _read_end(out_path), _read_end(err_path)
    log.error("[%s] exit %s\nstdout:\n%s\nstderr:\n%s", step, proc.returncode, stdout, stderr)
    parts = [f"{name} tail:\n{_tail(text)}" for name, text in (("stdout", stdout), ("stderr", stderr)) if text]
    detail = "\n".join(parts) or "(no output captured)"
    if proc.returncode != 0:
        raise PipelineStepError(f"{step} failed (exit {proc.returncode}): {detail}")
    raise PipelineStepError(f"{step} reported success but wrote no output file: {detail}")


def run_pipeline(
    mesh_glb: Path, workdir: Path, unirig_dir: Path, skintokens_dir: Path,
    timeout_s: float = 3 * STEP_TIMEOUT_S, stop: Optional[threading.Event] = None,
) -> Path:
    """Rig `mesh_glb` and return the path of the result, inside `workdir`.

    Use absolute paths without spaces: UniRig's scripts do not quote them, and
    its intermediate files land next to an absolute input path. When this
    returns or raises, nothing it started is still running."""
    deadline = time.monotonic() + timeout_s
    stop = stop or threading.Event()
    skeleton_fbx = workdir / "skeleton.fbx"
    merged_glb = workdir / "merged.glb"
    rigged_glb = workdir / "rigged.glb"

    _run_step(build_skeleton_cmd(mesh_glb, skeleton_fbx), unirig_dir,
              "unirig-skeleton", skeleton_fbx, deadline, stop)
    _run_step(build_merge_cmd(skeleton_fbx, mesh_glb, merged_glb), unirig_dir,
              "unirig-merge", merged_glb, deadline, stop)
    try:
        moved = single_root_skeleton(merged_glb)
        seeded = seed_skin_weights(merged_glb)
    except SkeletonNormalizeError as exc:
        raise PipelineStepError(f"unirig-merge wrote an unusable file: {exc}") from exc
    log.info("[unirig-merge] moved %d extra root joint(s), gave %d joint(s) a starting weight", moved, seeded)

    _run_step(build_skin_cmd(merged_glb, rigged_glb), skintokens_dir,
              "skintokens-skin", rigged_glb, deadline, stop)
    try:
        joints = skin_joint_count(rigged_glb)
    except SkeletonNormalizeError as exc:
        raise PipelineStepError(f"skintokens-skin wrote an unusable file: {exc}") from exc
    if joints < MIN_RIG_JOINTS:
        raise PipelineStepError(
            f"skintokens-skin returned a rig with {joints} joint{'' if joints == 1 else 's'} "
            f"(the UniRig skeleton had {seeded}); a rig needs at least {MIN_RIG_JOINTS} joints to move"
        )
    log.info("[skintokens-skin] the rig has %d of %d predicted joint(s)", joints, seeded)
    return rigged_glb
