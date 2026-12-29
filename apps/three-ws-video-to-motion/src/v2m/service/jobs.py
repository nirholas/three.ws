"""What each job kind does. Runs inside the worker's per-job child process."""

from __future__ import annotations

import json
import os
import shutil
from collections.abc import Callable

from .. import outputs
from ..io.gltf import GLB, GLTFError
from ..media import MediaError
from ..motion.clip import Motion
from ..motion.loop import make_loop
from ..pipeline import CaptureError, CaptureOptions, capture
from ..rigs.humanoid import RigError
from ..rigs.retarget import Rig, retarget, write_animation
from ..util import read_json
from .store import Store

Progress = Callable[[float, str], None]
Cancelled = Callable[[], bool]


class JobFailure(Exception):
    """A permanent failure with a stable code and a message that is safe to show users."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _write(path: str, data: bytes | str) -> None:
    mode = "w" if isinstance(data, str) else "wb"
    with open(path, mode) as f:
        f.write(data)


def write_motion_outputs(motion: Motion, rig_key: str, out_dir: str, report: dict, *, preview_video: str | None,
                         video_offset: float = 0.0, kind: str = "capture", source_job: str | None = None,
                         root_motion: bool = True, extra: dict[str, bytes] | None = None) -> dict:
    """All downloadable files for a motion + the preview manifest. Returns the file list.

    ``extra`` holds additional named downloads (the loop files of a capture made with loop=true)."""
    os.makedirs(out_dir, exist_ok=True)
    g, rig = outputs.bundled_rig(rig_key)
    char_bytes, posed = outputs.animated_glb(motion, g, rig, root_motion=root_motion)
    _write(os.path.join(out_dir, "character.glb"), char_bytes)
    std = outputs.standard_posed(motion, root_motion=root_motion)
    sg, _ = outputs.bundled_rig("skeleton")
    _write(os.path.join(out_dir, "animation.glb"), write_animation(std, sg, "capture").to_bytes())
    _write(os.path.join(out_dir, "motion.bvh"), outputs.bvh_text(std))
    _write(os.path.join(out_dir, "motion.npz"), motion.to_bytes())
    _write(os.path.join(out_dir, "thumbnail.png"), outputs.thumbnail_png(motion))
    report = dict(report)
    report["retarget"] = {"rig": rig_key, **posed.report}
    report["foot_slip_mm_s"] = std.report.get("foot_slip_mm_s")
    _write(os.path.join(out_dir, "report.json"), json.dumps(report, indent=2))
    files = ["character.glb", "animation.glb", "motion.bvh", "report.json", "thumbnail.png"]
    for name, data in (extra or {}).items():
        _write(os.path.join(out_dir, name), data)
        files.append(name)
    if preview_video and os.path.exists(preview_video):
        dst = os.path.join(out_dir, "preview.webm")
        if os.path.abspath(preview_video) != os.path.abspath(dst):
            try:
                os.link(preview_video, dst)
            except OSError:
                shutil.copyfile(preview_video, dst)
        files.append("preview.webm")
    manifest = {
        "kind": kind, "rig": rig_key, "rig_title": outputs.RIG_INFO[rig_key]["title"], "fps": motion.fps,
        "frames": motion.frames, "duration_s": round(motion.duration, 3), "video_offset_s": round(video_offset, 3),
        "loop": kind == "loop", "files": files, "source_job": source_job, "character": "character.glb",
        "report": {k: report.get(k) for k in ("tracked_share", "low_confidence_share", "jitter_mm", "foot_slip_mm_s",
                                              "foot_contact_share", "warnings", "loop") if k in report},
    }
    _write(os.path.join(out_dir, "manifest.json"), json.dumps(manifest))
    return {"files": files, "report": report}


def model_for(quality: str | None, default: str) -> str:
    """Pose model for a capture: ``fast`` asks for the lighter full model, anything else gets the server default
    (V2M_MODEL, heavy unless configured otherwise). Jobs queued before ``quality`` existed carry no value."""
    return "full" if quality == "fast" else default


def run_capture(store: Store, job_id: str, params: dict, model: str, progress: Progress, cancelled: Cancelled) -> dict:
    src = store.inbox_path(job_id, "video")
    out = store.job_dir(job_id)
    os.makedirs(out, exist_ok=True)
    trim = params.get("trim") or {}
    opts = CaptureOptions(person=params.get("person"), trim_start=float(trim.get("start", 0.0) or 0.0),
                          trim_end=trim.get("end"), fps=float(params.get("fps") or 30.0),
                          model=model_for(params.get("quality"), model))
    # The source video is deleted the moment capture ends: here on a definite failure, or once the files are
    # written. After an unexpected error it stays for the automatic retry, and the worker deletes it when the job
    # ends for good.
    try:
        res = capture(src, opts, out, progress=progress, cancelled=cancelled)
    except (MediaError, CaptureError) as e:
        store.delete_inputs(job_id)
        raise JobFailure(e.code, str(e)) from e
    report = dict(res.report)
    report["people"] = res.people
    report["timings"] = res.timings
    motion = res.motion
    progress(0.95, "writing files")
    rig_key = params.get("rig", "mannequin")
    # loop=true adds a seamless in-place loop as extra files; the capture's own files, motion_id and preview keep the
    # whole performance, so retarget_motion and make_loop still work on all of it.
    extra: dict[str, bytes] = {}
    if params.get("loop"):
        try:
            looped, loop_info = make_loop(motion, in_place=True)
            report["loop"] = loop_info
            extra = outputs.loop_files(looped, rig_key)
        except ValueError as e:
            report["warnings"].append(f"No loop was made: {e}.")
    files = write_motion_outputs(motion, rig_key, out, report, preview_video=res.preview_path, kind="capture",
                                 extra=extra)
    if res.preview_path and os.path.exists(res.preview_path) and os.path.basename(res.preview_path) != "preview.webm":
        os.remove(res.preview_path)
    store.delete_inputs(job_id)
    return {"motion_id": job_id, **files, "person": res.person_index, "people": res.people,
            "duration_s": round(motion.duration, 3), "fps": motion.fps,
            "processed_s": float(res.timings.get("video_s") or res.motion.duration)}


def _load_motion(store: Store, motion_id: str) -> Motion:
    if motion_id.startswith("sample_"):
        from .samples import sample_dir

        path = os.path.join(sample_dir(motion_id), "motion.npz")
        if not os.path.exists(path):
            raise JobFailure("motion_not_found", "Unknown sample motion.")
        with open(path, "rb") as f:
            return Motion.from_bytes(f.read())
    job = store.get(motion_id)
    if job is None or job.status != "done" or job.kind not in ("capture", "loop"):
        raise JobFailure("motion_not_found", "That motion does not exist, has expired, or is not finished.")
    path = os.path.join(store.job_dir(motion_id), "motion.npz")
    if not os.path.exists(path):
        raise JobFailure("motion_not_found", "That motion's files have expired.")
    with open(path, "rb") as f:
        return Motion.from_bytes(f.read())


def _motion_dir(store: Store, motion_id: str) -> str:
    if motion_id.startswith("sample_"):
        from .samples import sample_dir

        return sample_dir(motion_id)
    return store.job_dir(motion_id)


def run_loop(store: Store, job_id: str, params: dict, progress: Progress) -> dict:
    src_id = params["motion_id"]
    motion = _load_motion(store, src_id)
    progress(0.2, "finding loop")
    try:
        looped, info = make_loop(motion, params.get("start"), params.get("end"), in_place=bool(params.get("in_place", True)),
                                 min_seconds=float(params.get("min_seconds", 0.8)))
    except ValueError as e:
        raise JobFailure("bad_window", str(e)) from e
    src_dir = _motion_dir(store, src_id)
    report = read_json(os.path.join(src_dir, "report.json"))
    src_manifest = read_json(os.path.join(src_dir, "manifest.json"))
    report["loop"] = info
    out = store.job_dir(job_id)
    progress(0.6, "writing files")
    rig = params.get("rig") or src_manifest.get("rig", "mannequin")
    files = write_motion_outputs(looped, rig, out, report, preview_video=os.path.join(src_dir, "preview.webm"),
                                 video_offset=src_manifest.get("video_offset_s", 0.0) + info["start_s"], kind="loop",
                                 source_job=src_id, root_motion=not params.get("in_place", True))
    return {"motion_id": job_id, "source_motion_id": src_id, "loop": info, **files}


def run_retarget(store: Store, job_id: str, params: dict, progress: Progress) -> dict:
    motion = _load_motion(store, params["motion_id"])
    out = store.job_dir(job_id)
    os.makedirs(out, exist_ok=True)
    if params.get("rig"):
        g, rig = outputs.bundled_rig(params["rig"])
    else:
        path = store.inbox_path(job_id, "avatar")
        if not os.path.exists(path):
            raise JobFailure("bad_avatar", "The avatar file is missing; upload or link it again.")
        with open(path, "rb") as f:
            data = f.read()
        try:
            g = GLB.parse(data)
            rig = Rig.from_glb(g)
        except (GLTFError, RigError) as e:
            store.delete_inputs(job_id)
            raise JobFailure("bad_avatar", str(e)) from e
        except (ValueError, KeyError, IndexError, TypeError, AttributeError, RecursionError) as e:
            store.delete_inputs(job_id)
            raise JobFailure("bad_avatar", "The avatar file could not be read as a humanoid glTF/VRM model.") from e
        # The avatar is in memory now; the uploaded or downloaded copy goes once the result is written (below), so an
        # unexpected error before then can still be retried.
    progress(0.4, "retargeting")
    posed = retarget(motion, rig, root_motion=bool(params.get("root_motion", True)))
    data = write_animation(posed, g, "capture").to_bytes()
    _write(os.path.join(out, "avatar.glb"), data)
    report = {"mapping_source": rig.map_source, "mapped_bones": sorted(rig.mapping), **posed.report}
    _write(os.path.join(out, "report.json"), json.dumps(report, indent=2))
    src_dir = _motion_dir(store, params["motion_id"])
    manifest = read_json(os.path.join(src_dir, "manifest.json"))
    rig_key = params.get("rig")
    title = outputs.RIG_INFO[rig_key]["title"] if rig_key in outputs.RIG_INFO else "Your avatar"
    manifest.update({"kind": "retarget", "rig": rig_key or "avatar", "rig_title": title, "files": ["avatar.glb", "report.json"],
                     "source_job": params["motion_id"], "character": "avatar.glb"})
    if _link_or_copy(os.path.join(src_dir, "preview.webm"), os.path.join(out, "preview.webm")):
        manifest["files"].append("preview.webm")
    _write(os.path.join(out, "manifest.json"), json.dumps(manifest))
    store.delete_inputs(job_id)
    return {"motion_id": params["motion_id"], "files": manifest["files"], "report": report}


def _link_or_copy(src: str, dst: str) -> bool:
    """Hard-link (same volume) or copy (samples live in the image, results on the data volume)."""
    if not os.path.exists(src):
        return False
    if os.path.exists(dst):
        return True
    try:
        os.link(src, dst)
    except OSError:
        shutil.copyfile(src, dst)
    return True
