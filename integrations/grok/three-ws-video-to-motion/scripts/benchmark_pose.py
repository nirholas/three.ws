"""Phase 1 gate: pose runtime CPU cost and quality across model sizes and frame rates.

For every clip and every (model, fps) configuration it decodes at <=720p, runs
discovery + tracking exactly as the service does, and records:

* cpu_s:          process CPU seconds (inference + numpy) plus ffmpeg child CPU
* cpu_per_video_s: cpu_s divided by the processed clip length
* tracked:        share of frames with a pose
* low_conf:       share of tracked frames whose mean key-joint visibility < 0.5
* jitter_mm:      RMS distance of hip-relative world joints from a Gaussian-smoothed
                  copy (sigma = 40 ms), i.e. frame-to-frame noise, in millimetres
* vs_heavy_mm:    mean per-joint distance from the heavy model at 30 fps on the same
                  instants (hip-relative world joints), in millimetres

Usage: python scripts/benchmark_pose.py CLIPS.json MODELS_DIR OUT.json [--configs heavy:30,full:30,...]
"""

from __future__ import annotations

import argparse
import json
import os
import resource
import sys
import time

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
from v2m import media  # noqa: E402
from v2m.pose.blazepose import BlazePose  # noqa: E402
from v2m.pose.track import choose, discover, track  # noqa: E402

KEY = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]


def child_cpu() -> float:
    r = resource.getrusage(resource.RUSAGE_CHILDREN)
    return r.ru_utime + r.ru_stime


def gaussian_smooth(x: np.ndarray, sigma: float) -> np.ndarray:
    r = max(1, int(np.ceil(sigma * 3)))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    pad = np.concatenate([np.repeat(x[:1], r, 0), x, np.repeat(x[-1:], r, 0)], 0)
    out = np.zeros_like(x)
    for i, w in enumerate(k):
        out += w * pad[i:i + len(x)]
    return out


def run(path: str, model: str, fps: float, max_seconds: float) -> dict:
    info = media.probe(path)
    dur = min(info.duration, max_seconds)
    size = media.processing_size(info, 1280 if info.width >= info.height else 720)
    if max(size) > 1280:
        size = media.processing_size(info, 1280)
    bp = BlazePose(model, threads=1)
    c0, k0, t0 = time.process_time(), child_cpu(), time.time()
    people, n, fsize = discover(media.decode(path, info, fps=4.0, size=size, duration=dur), 4.0, bp)
    if not people:
        return {"error": "no person found"}
    person = choose(people, n, fsize, None)
    tr = track(media.decode(path, info, fps=fps, size=size, duration=dur), fps, bp, person)
    cpu = (time.process_time() - c0) + (child_cpu() - k0)
    wall = time.time() - t0
    rel = tr.world - 0.5 * (tr.world[:, 23:24] + tr.world[:, 24:25])
    ok = tr.tracked
    jitter = float("nan")
    if ok.sum() > 10:
        seg = rel[ok][:, KEY]
        sm = gaussian_smooth(seg, sigma=0.04 * fps)
        jitter = float(np.sqrt(np.mean(np.sum((seg - sm) ** 2, axis=-1))) * 1000)
    vis = tr.visibility[:, KEY].mean(axis=1)
    return {
        "frames": int(len(ok)), "size": list(size), "seconds": round(len(ok) / fps, 3),
        "people": len(people), "cpu_s": round(cpu, 2), "wall_s": round(wall, 2),
        "cpu_per_video_s": round(cpu / max(len(ok) / fps, 1e-6), 2),
        "tracked": round(float(ok.mean()), 4),
        "low_conf": round(float((vis[ok] < 0.5).mean()) if ok.any() else 1.0, 4),
        "jitter_mm": round(jitter, 1), "reseeds": tr.reseeds,
        "_rel": rel, "_ok": ok,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("clips")
    ap.add_argument("models")
    ap.add_argument("out")
    ap.add_argument("--configs", default="heavy:30,full:30,lite:30,heavy:15,full:15")
    ap.add_argument("--max-seconds", type=float, default=12.0)
    ap.add_argument("--clip-dir", default=None)
    a = ap.parse_args()
    clips = json.load(open(a.clips))
    configs = [(c.split(":")[0], float(c.split(":")[1])) for c in a.configs.split(",")]
    results = []
    for clip in clips:
        path = os.path.join(a.clip_dir or os.path.dirname(a.clips), clip["file"])
        if not os.path.exists(path):
            print("missing", path, file=sys.stderr)
            continue
        ref = None
        for model, fps in configs:
            load = os.getloadavg()[0]
            try:
                r = run(path, os.path.join(a.models, f"pose_landmarker_{model}.task"), fps, a.max_seconds)
            except media.MediaError as e:
                r = {"error": str(e)}
            r.update({"clip": clip["file"], "model": model, "fps": fps, "load1": round(load, 1)})
            if "_rel" in r:
                if model == "heavy" and fps == 30:
                    ref = (r["_rel"], r["_ok"])
                elif ref is not None:
                    step = int(round(30 / fps))
                    rr, rok = ref[0][::step], ref[1][::step]
                    m = min(len(rr), len(r["_rel"]))
                    both = rok[:m] & r["_ok"][:m]
                    if both.any():
                        d = np.linalg.norm(rr[:m][both][:, KEY] - r["_rel"][:m][both][:, KEY], axis=-1)
                        r["vs_heavy_mm"] = round(float(d.mean()) * 1000, 1)
                del r["_rel"], r["_ok"]
            print(json.dumps(r), flush=True)
            results.append(r)
            json.dump(results, open(a.out, "w"), indent=1)


if __name__ == "__main__":
    main()
