"""/health: what this machine can run, checked rather than assumed.

``ok`` only says that the service answers. Whether a splat can be trained here is
in ``gpu_available``, ``gsplat_version`` and ``stages``.
"""

from __future__ import annotations

import shutil
import subprocess
import threading
import time
from typing import Optional

import stages
from stages import STAGE_MODULES, stage_env, stage_installed

CACHE_TTL_S = 300.0
# What each stage needs loaded to work. Importing only the package would pass
# with every dependency missing.
STAGE_IMPORTS = {
    "pano_stitch": "pano_stitch.video, cv2, PIL",
    "pano_sfm": "pano_sfm.pipeline, torchvision",
    "splat_train": "splat_train.dataset, splat_train.trainer, gsplat, spz",
}

_lock = threading.Lock()
_cache: dict = {}


def _run(cmd: list[str], timeout: float = 30.0, **kw) -> Optional[subprocess.CompletedProcess]:
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, **kw)
    except (OSError, subprocess.TimeoutExpired):
        return None


def gpu_available() -> bool:
    if not shutil.which("nvidia-smi"):
        return False
    out = _run(["nvidia-smi", "-L"], timeout=10)
    return bool(out and out.returncode == 0 and "GPU" in out.stdout)


def package_version(stage: str, package: str) -> Optional[str]:
    """Version of a package in the environment a stage runs in, without importing it."""
    code = f"import importlib.metadata as m; print(m.version('{package}'))"
    out = _run([stages.stage_python(stage), "-c", code], env=stage_env())
    return (out.stdout.strip() or None) if out and out.returncode == 0 else None


def ffmpeg_info() -> dict:
    out = _run(["ffmpeg", "-hide_banner", "-encoders"]) if shutil.which("ffmpeg") else None
    if out is None:
        return {"present": False, "nvenc": False}
    return {"present": True, "nvenc": "h264_nvenc" in out.stdout and "hevc_nvenc" in out.stdout}


def stage_status() -> dict:
    """Per stage: is the package on disk, and do its dependencies import."""
    status = {}
    for module in STAGE_MODULES:
        present = stage_installed(module)
        res = None
        if present:
            res = _run([stages.stage_python(module), "-c", f"import {STAGE_IMPORTS[module]}"], timeout=120,
                       env=stage_env(), cwd=str(stages.STAGES_DIR))
        status[module] = {"present": present, "imports": bool(res and res.returncode == 0)}
    return status


def report(max_source_bytes: int) -> dict:
    with _lock:
        if _cache.get("at", 0) <= time.time() - CACHE_TTL_S:
            _cache["body"] = {
                "gpu_available": gpu_available(),
                "pycolmap_version": package_version("pano_sfm", "pycolmap"),
                "gsplat_version": package_version("splat_train", "gsplat"),
                "ffmpeg": ffmpeg_info(),
                "stages": stage_status(),
            }
            _cache["at"] = time.time()
        body = dict(_cache["body"])
    return {"ok": True, "service": "model-pano2splat", **body, "max_source_bytes": max_source_bytes}
