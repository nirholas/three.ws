"""TensorRT engine cache for the Audio2Face-3D model.

The network ships as ONNX. TensorRT turns it into an engine that runs only on
the GPU model and TensorRT version it was built with, so engines are cached
under a key of exactly those and the model version:

    <gpu>-trt<tensorrt-version>-<model-version>
    e.g. nvidia-l4-trt10.13.3-james-v2.3.1

prepare() fills a run folder: links to the model files, and network.trt from
the cache. Without a usable cached engine, trtexec builds one with the flags
in the model's own trt_info.json, and the result goes back into the cache. A
failed cache write is logged and never fatal.
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import string
import subprocess
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

from native_proc import child_env

log = logging.getLogger("a2f.engine")

MODEL_VERSION = "james-v2.3.1"
ENGINE_FILE = "network.trt"
ONNX_FILE = "network.onnx"
TRT_INFO_FILE = "trt_info.json"
MODEL_JSON = "model.json"
# trt_info.json estimates 150 s; the ceiling leaves room for a slower GPU.
BUILD_TIMEOUT_S = int(os.environ.get("A2F_TRT_BUILD_TIMEOUT_S", "1800"))


class WeightsMissing(RuntimeError):
    """The weights folder lacks a file the model needs."""


class EngineBuildFailed(RuntimeError):
    """trtexec could not produce an engine."""


def slug(text: str) -> str:
    s = re.sub(r"[^a-z0-9.]+", "-", str(text or "").lower()).strip("-")
    return s or "unknown"


def engine_key(gpu_name: str, trt_version: str, model_version: str = MODEL_VERSION) -> str:
    return f"{slug(gpu_name)}-trt{slug(trt_version)}-{slug(model_version)}"


def parse_trt_version(raw: str) -> str:
    """'10.13.3.9-1+cuda12.9' (a dpkg version) or '10.13.3' -> '10.13.3'."""
    m = re.match(r"\s*(\d+)\.(\d+)\.(\d+)", str(raw or ""))
    if not m:
        return ""
    return ".".join(m.groups())


def detect_gpu_name(run: Callable = subprocess.run) -> str:
    try:
        out = run(
            ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
            capture_output=True,
            text=True,
            timeout=20,
            check=True,
            env=child_env(),
        ).stdout
    except (OSError, subprocess.SubprocessError) as exc:
        log.warning("nvidia-smi failed: %s", exc)
        return ""
    first = out.strip().splitlines()[0] if out.strip() else ""
    return first.strip()


def detect_trt_version(run: Callable = subprocess.run) -> str:
    """The installed libnvinfer version, read from the package database.

    Set TENSORRT_VERSION yourself when TensorRT was not installed with apt.
    """
    try:
        raw = run(
            ["dpkg-query", "-W", "-f=${Version}", "libnvinfer10"],
            capture_output=True,
            text=True,
            timeout=20,
            check=True,
            env=child_env(),
        ).stdout
        v = parse_trt_version(raw)
        if v:
            return v
    except (OSError, subprocess.SubprocessError) as exc:
        log.warning("dpkg-query libnvinfer10 failed: %s", exc)
    return parse_trt_version(os.environ.get("TENSORRT_VERSION", ""))


def trtexec_args(trt_info_path: Path, onnx_path: Path, engine_path: Path, device: int = 0) -> list[str]:
    """The trtexec command the SDK's own audio2x.trt helper would run.

    Every list under trt_build_param is flattened into flags, and {NAME}
    placeholders are filled from the file's "defaults" block, exactly as
    audio2x.trt.load_default_trt_command_param does.
    """
    info = json.loads(Path(trt_info_path).read_text())
    params = [arg for args in info.get("trt_build_param", {}).values() for arg in args]
    names = {f for p in params for _, f, _, _ in string.Formatter().parse(p) if f}
    if names:
        defaults = info.get("defaults", {})
        missing = names - set(defaults)
        if missing:
            raise ValueError(f"trt_info.json has no defaults for {sorted(missing)}")
        params = [p.format(**defaults) for p in params]
    return [
        "trtexec",
        f"--onnx={onnx_path}",
        f"--saveEngine={engine_path}",
        f"--device={device}",
        *params,
    ]


def required_files(weights_dir: Path) -> list[str]:
    """Every file model.json references, plus what an engine build needs."""
    model_path = Path(weights_dir) / MODEL_JSON
    if not model_path.is_file():
        raise WeightsMissing(f"{model_path} not found; fetch the model with download_weights.py")
    model = json.loads(model_path.read_text())
    files = [MODEL_JSON, ONNX_FILE, TRT_INFO_FILE]
    for key, value in model.items():
        if key == "networkPath":
            continue
        if isinstance(value, str):
            files.append(value)
        elif key == "blendshapePaths" and isinstance(value, dict):
            for part in value.values():
                files.extend(v for v in part.values() if isinstance(v, str))
    # prepare() replaces these names in the run folder, so none may point out of it.
    for name in files:
        if name in ("", ".", "..") or "/" in name or "\\" in name:
            raise WeightsMissing(f"{model_path} names a file outside its folder: {name!r}")
    return files


def build_engine(weights_dir: Path, engine_path: Path, run: Callable = subprocess.run) -> int:
    """Build an engine with trtexec. Returns the build time in ms."""
    tmp = engine_path.with_suffix(".building")
    if tmp.exists():
        tmp.unlink()
    cmd = trtexec_args(Path(weights_dir) / TRT_INFO_FILE, Path(weights_dir) / ONNX_FILE, tmp)
    log.info("building TensorRT engine: %s", " ".join(cmd))
    started = time.monotonic()
    try:
        proc = run(cmd, capture_output=True, text=True, timeout=BUILD_TIMEOUT_S, env=child_env())
    except (OSError, subprocess.SubprocessError) as exc:
        tmp.unlink(missing_ok=True)
        raise EngineBuildFailed(f"trtexec did not run: {exc}") from exc
    if proc.returncode != 0 or not tmp.is_file() or tmp.stat().st_size == 0:
        if tmp.exists():
            tmp.unlink()
        tail = (proc.stdout or "")[-1500:] + (proc.stderr or "")[-1500:]
        raise EngineBuildFailed(f"trtexec exited {proc.returncode}: {tail.strip()}")
    os.replace(tmp, engine_path)
    return int((time.monotonic() - started) * 1000)


def write_cache(engine_path: Path, cache_path: Path) -> Optional[str]:
    """Copy a built engine into the cache. Returns an error string or None.

    The copy lands under a temporary name first and is renamed into place, so
    another instance never loads a half-written engine.
    """
    # Not the process id: that is the same in every container.
    partial = cache_path.with_name(f"{cache_path.name}.partial-{uuid.uuid4().hex}")
    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(engine_path, partial)
        os.replace(partial, cache_path)
        return None
    except OSError as exc:
        log.warning("engine cache write to %s failed: %s", cache_path, exc)
        try:
            partial.unlink(missing_ok=True)
        except OSError:
            pass
        return f"{type(exc).__name__}: {exc}"


@dataclass
class EngineState:
    key: str
    source: str  # "cache" or "built" (built on this instance)
    model_json: Path
    gpu: str
    tensorrt: str
    build_ms: Optional[int] = None
    cache_write_error: Optional[str] = None
    notes: list[str] = field(default_factory=list)

    def public(self) -> dict:
        return {
            "key": self.key,
            "source": self.source,
            "buildMs": self.build_ms,
            "cacheWrite": None if self.source == "cache" else ("failed" if self.cache_write_error else "ok"),
        }


def prepare(
    weights_dir: Path,
    cache_dir: Path,
    run_dir: Path,
    *,
    gpu_name: Optional[str] = None,
    trt_version: Optional[str] = None,
    force_build: bool = False,
    run: Callable = subprocess.run,
) -> EngineState:
    """Assemble the run folder and put a loadable engine in it.

    force_build skips the cache read: the caller passes it when the cached
    engine failed to load, and the rebuilt engine replaces the bad cache entry.
    """
    # Absolute, because the links in the run folder point at the weights.
    weights_dir, cache_dir, run_dir = (Path(p).resolve() for p in (weights_dir, cache_dir, run_dir))
    if run_dir == weights_dir:
        # The links would replace the model files.
        raise ValueError(f"the run folder and the weights folder are both {run_dir}")
    files = required_files(weights_dir)
    missing = [f for f in files if not (weights_dir / f).is_file()]
    if missing:
        raise WeightsMissing(f"weights folder {weights_dir} is missing {missing}")

    gpu = gpu_name if gpu_name is not None else detect_gpu_name(run)
    trt = trt_version if trt_version is not None else detect_trt_version(run)
    if not gpu or not trt:
        raise EngineBuildFailed(f"cannot key the engine cache: gpu={gpu!r} tensorrt={trt!r}")
    key = engine_key(gpu, trt)

    run_dir.mkdir(parents=True, exist_ok=True)
    for name in files:
        if name == MODEL_JSON:
            continue
        link = run_dir / name
        if link.is_symlink() or link.exists():
            link.unlink()
        link.symlink_to(weights_dir / name)
    model = json.loads((weights_dir / MODEL_JSON).read_text())
    model["networkPath"] = ENGINE_FILE
    model_json = run_dir / MODEL_JSON
    model_json.write_text(json.dumps(model, indent=2))

    engine_path = run_dir / ENGINE_FILE
    cache_path = cache_dir / key / ENGINE_FILE
    state = EngineState(key=key, source="cache", model_json=model_json, gpu=gpu, tensorrt=trt)

    if not force_build:
        try:
            if cache_path.is_file() and cache_path.stat().st_size > 0:
                shutil.copyfile(cache_path, engine_path)
                log.info("engine cache hit: %s", cache_path)
                return state
        except OSError as exc:
            # An unreadable cache is a miss, not a failure.
            state.notes.append(f"cache read failed: {exc}")
            log.warning("engine cache read %s failed: %s", cache_path, exc)
        log.info("engine cache miss: %s", cache_path)

    state.source = "built"
    state.build_ms = build_engine(weights_dir, engine_path, run)
    state.cache_write_error = write_cache(engine_path, cache_path)
    return state
