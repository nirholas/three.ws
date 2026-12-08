#!/usr/bin/env python3
"""
Measure MHR's pose correctives on the template's own animation.

MHR deforms its rest mesh with learned pose correctives before skinning;
templates/mhr.glb is a glTF, which has no pose-space deformers of its own. This
reads the clip poses scripts/capture-mhr-clip-poses.mjs recorded (the local
rotation of all 52 canonical bones as src/animation-manager.js drives them,
sampled evenly over each clip), maps each pose onto MHR's joint parameters
(the pose-corrective section of scripts/build-mhr-template-data.py), runs MHR's
corrective network, and reports per clip how far the correctives move the mesh.
It then fits a K-component corrective basis to the pooled poses and reports how
much of the correction K morph targets reproduce, on the poses it was fitted to
and on each clip held out of the fit.

    node scripts/capture-mhr-clip-poses.mjs [--out=<file>]
    <cache>/venv/bin/python -s scripts/measure-mhr-pose-correctives.py [--poses <file>] [--cache <dir>]

Millimetres throughout, per vertex over LOD1.
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_data_module():
    path = ROOT / "scripts" / "build-mhr-template-data.py"
    spec = importlib.util.spec_from_file_location("mhr_template_data", path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules["mhr_template_data"] = mod
    spec.loader.exec_module(mod)  # sets the numeric pins before numpy loads
    return mod


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--poses", default=str(ROOT / "scripts" / "data" / "mhr-clip-poses.json"),
                    help="the file capture-mhr-clip-poses.mjs wrote")
    ap.add_argument("--cache", default=os.environ.get("MHR_CACHE") or str(ROOT / ".cache" / "mhr"))
    ap.add_argument("--ks", default="8,16,24,32,48", help="basis sizes to evaluate")
    args = ap.parse_args()

    bd = load_data_module()
    import numpy as np

    assets = Path(args.cache).resolve() / "src" / "assets"
    mhr = bd.load_mhr(assets)
    bones, parent_idx, _, Wc, owner = bd.canonical_rig(mhr)
    if any(p >= b for b, p in enumerate(parent_idx)):
        raise RuntimeError("canonical bones must list every parent before its children")
    joints = bd.corrective_joints(mhr, owner)
    W1, W2 = bd.load_correctives(assets)
    clips = bd.load_clip_poses(Path(args.poses), bones)
    region = np.asarray(bones)[Wc.argmax(1)]

    print(f"{len(joints)} of MHR's 125 local joints turn on the template; "
          f"{int((np.abs(W1[:, [6 * j['slot'] + k for j in joints for k in range(6)]]).sum(1) > 0).sum())} "
          f"of 3000 hidden units can fire")
    offsets = {}
    print("\nclip            poses  max   p99   mean  >3mm   worst region")
    for clip, quats in clips.items():
        h = np.maximum(bd.pose_features(quats, parent_idx, joints) @ W1.T, 0.0)
        x = (h.astype(np.float32) @ W2).astype(np.float64)  # (N, V*3) cm
        offsets[clip] = x
        mm = np.linalg.norm(x.reshape(len(x), -1, 3), axis=2) * 10
        worst = mm.max(0)
        top = np.argsort(-worst)[:200]
        names, counts = np.unique(region[top], return_counts=True)
        lead = ", ".join(n for n in names[np.argsort(-counts)][:3])
        print(f"{clip:15s} {len(x):5d} {worst.max():5.1f} {np.percentile(worst, 99):5.1f} "
              f"{mm.mean():5.2f} {(worst > 3).mean() * 100:4.1f}%  {lead}")

    ks = [int(k) for k in args.ks.split(",")]
    kmax = max(ks)
    pooled = np.vstack(list(offsets.values()))
    full = bd.corrective_basis(pooled, kmax)
    held_bases = {clip: bd.corrective_basis(np.vstack([v for c, v in offsets.items() if c != clip]), kmax)
                  for clip in offsets}

    def residual_mm(x, basis):
        r = x - (x @ basis.T) @ basis
        return np.linalg.norm(r.reshape(len(r), -1, 3), axis=2) * 10

    print("\nK   fitted: max   p99 residual   held-out clip: worst max residual (clip)")
    for k in ks:
        rmm = residual_mm(pooled, full[:k])
        held = max((float(residual_mm(offsets[c], b[:k]).max()), c) for c, b in held_bases.items())
        print(f"{k:3d} {rmm.max():12.2f} {np.percentile(rmm.max(0), 99):6.2f}   {held[0]:12.2f} ({held[1]})")

if __name__ == "__main__":
    main()
