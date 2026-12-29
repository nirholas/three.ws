"""Command line: capture a local video to files, no server needed.

    python -m v2m.cli VIDEO OUT_DIR [--rig mannequin|blocky] [--person N] [--fps 30]
                      [--trim START END] [--model lite|full|heavy] [--loop] [--avatar FILE.glb]
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import tempfile

from . import outputs
from .io.gltf import GLB
from .pipeline import CaptureOptions, capture
from .rigs.retarget import Rig
from .util import read_bytes, write_bytes, write_text


def main() -> None:
    ap = argparse.ArgumentParser(prog="v2m")
    ap.add_argument("video")
    ap.add_argument("out")
    ap.add_argument("--rig", default="mannequin", choices=sorted(outputs.RIG_INFO))
    ap.add_argument("--person", type=int)
    ap.add_argument("--fps", type=float, default=30.0)
    ap.add_argument("--trim", type=float, nargs=2)
    ap.add_argument("--model", default="full", choices=["lite", "full", "heavy"])
    ap.add_argument("--loop", action="store_true")
    ap.add_argument("--avatar")
    ap.add_argument("--no-preview", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    opts = CaptureOptions(person=a.person, fps=a.fps, model=a.model, preview_video=not a.no_preview)
    if a.trim:
        opts.trim_start, opts.trim_end = a.trim
    with tempfile.TemporaryDirectory() as work:
        res = capture(a.video, opts, work, progress=lambda f, s: print(f"{f:5.0%} {s}", flush=True))
        if res.preview_path:
            shutil.move(res.preview_path, os.path.join(a.out, "preview.webm"))  # the output may be on another disk
    motion = res.motion
    if a.loop:  # extra loop files; the other outputs keep the whole capture
        from .motion.loop import make_loop
        looped, info = make_loop(motion)
        res.report["loop"] = info
        for name, data in outputs.loop_files(looped, a.rig).items():
            write_bytes(os.path.join(a.out, name), data)
    g, rig = outputs.bundled_rig(a.rig)
    data, posed = outputs.animated_glb(motion, g, rig)
    write_bytes(os.path.join(a.out, f"{a.rig}.glb"), data)
    std = outputs.standard_posed(motion)
    sg, srig = outputs.bundled_rig("skeleton")
    from .rigs.retarget import write_animation
    write_bytes(os.path.join(a.out, "animation.glb"), write_animation(std, sg, "capture").to_bytes())
    write_text(os.path.join(a.out, "motion.bvh"), outputs.bvh_text(std))
    write_bytes(os.path.join(a.out, "thumbnail.png"), outputs.thumbnail_png(motion))
    write_bytes(os.path.join(a.out, "motion.npz"), motion.to_bytes())
    if a.avatar:
        ug = GLB.parse(read_bytes(a.avatar))
        urig = Rig.from_glb(ug)
        udata, uposed = outputs.animated_glb(motion, ug, urig)
        write_bytes(os.path.join(a.out, "avatar.glb"), udata)
        res.report["avatar"] = {"mapping_source": urig.map_source, **uposed.report}
    res.report["retarget"] = {a.rig: posed.report, "skeleton": std.report}
    res.report["people"] = res.people
    res.report["timings"] = res.timings
    write_text(os.path.join(a.out, "report.json"), json.dumps(res.report, indent=2))
    print(json.dumps({k: v for k, v in res.report.items() if k != "low_confidence_frames"}, indent=2))


if __name__ == "__main__":
    main()
