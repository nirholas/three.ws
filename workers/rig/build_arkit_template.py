"""
Turn the ICT-FaceKit expression models into arkit_template.npz for blendshapes.py.

ICT-FaceKit (https://github.com/ICT-VGL/ICT-FaceKit, MIT) ships a generic
neutral head (FaceXModel/generic_neutral_mesh.obj) plus one OBJ per FACS
expression shape following Apple ARKit naming with _L/_R suffixes
(e.g. browDown_L.obj). This script maps them onto the canonical ARKit-52 list
(combining the _L/_R pairs ARKit treats as a single shape, like browInnerUp)
and writes a single npz. download_assets.py runs it for the service. By hand:

  git clone --depth 1 https://github.com/ICT-VGL/ICT-FaceKit /tmp/ict-facekit
  python build_arkit_template.py --facekit /tmp/ict-facekit --out arkit_template.npz

Output npz: names [K] (ARKit-52 order), verts (V,3) neutral head centered on
its centroid (Y-up, +Z facing, ICT's native orientation), deltas (K,V,3).
ICT has no tongueOut, so that shape is written as zeros to keep all 52 names.
"""

from __future__ import annotations

import argparse
import os
import sys

import numpy as np

# ARKit-52 name -> ICT-FaceKit source shape(s). Multi-source entries are
# summed (the regions are disjoint halves of one ARKit shape).
ICT_SOURCES = {
    "browDownLeft": ["browDown_L"],
    "browDownRight": ["browDown_R"],
    "browInnerUp": ["browInnerUp_L", "browInnerUp_R"],
    "browOuterUpLeft": ["browOuterUp_L"],
    "browOuterUpRight": ["browOuterUp_R"],
    "cheekPuff": ["cheekPuff_L", "cheekPuff_R"],
    "cheekSquintLeft": ["cheekSquint_L"],
    "cheekSquintRight": ["cheekSquint_R"],
    "eyeBlinkLeft": ["eyeBlink_L"],
    "eyeBlinkRight": ["eyeBlink_R"],
    "eyeLookDownLeft": ["eyeLookDown_L"],
    "eyeLookDownRight": ["eyeLookDown_R"],
    "eyeLookInLeft": ["eyeLookIn_L"],
    "eyeLookInRight": ["eyeLookIn_R"],
    "eyeLookOutLeft": ["eyeLookOut_L"],
    "eyeLookOutRight": ["eyeLookOut_R"],
    "eyeLookUpLeft": ["eyeLookUp_L"],
    "eyeLookUpRight": ["eyeLookUp_R"],
    "eyeSquintLeft": ["eyeSquint_L"],
    "eyeSquintRight": ["eyeSquint_R"],
    "eyeWideLeft": ["eyeWide_L"],
    "eyeWideRight": ["eyeWide_R"],
    "jawForward": ["jawForward"],
    "jawLeft": ["jawLeft"],
    "jawOpen": ["jawOpen"],
    "jawRight": ["jawRight"],
    "mouthClose": ["mouthClose"],
    "mouthDimpleLeft": ["mouthDimple_L"],
    "mouthDimpleRight": ["mouthDimple_R"],
    "mouthFrownLeft": ["mouthFrown_L"],
    "mouthFrownRight": ["mouthFrown_R"],
    "mouthFunnel": ["mouthFunnel"],
    "mouthLeft": ["mouthLeft"],
    "mouthLowerDownLeft": ["mouthLowerDown_L"],
    "mouthLowerDownRight": ["mouthLowerDown_R"],
    "mouthPressLeft": ["mouthPress_L"],
    "mouthPressRight": ["mouthPress_R"],
    "mouthPucker": ["mouthPucker"],
    "mouthRight": ["mouthRight"],
    "mouthRollLower": ["mouthRollLower"],
    "mouthRollUpper": ["mouthRollUpper"],
    "mouthShrugLower": ["mouthShrugLower"],
    "mouthShrugUpper": ["mouthShrugUpper"],
    "mouthSmileLeft": ["mouthSmile_L"],
    "mouthSmileRight": ["mouthSmile_R"],
    "mouthStretchLeft": ["mouthStretch_L"],
    "mouthStretchRight": ["mouthStretch_R"],
    "mouthUpperUpLeft": ["mouthUpperUp_L"],
    "mouthUpperUpRight": ["mouthUpperUp_R"],
    "noseSneerLeft": ["noseSneer_L"],
    "noseSneerRight": ["noseSneer_R"],
    "tongueOut": ["tongueOut"],
}


def _load_obj_vertices(path: str) -> np.ndarray:
    """Minimal OBJ vertex reader; ICT shapes share the neutral's topology so
    only the `v` lines matter and vertex order is the correspondence."""
    verts = []
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            if line.startswith("v "):
                parts = line.split()
                verts.append((float(parts[1]), float(parts[2]), float(parts[3])))
    if not verts:
        raise RuntimeError(f"no vertices in {path}")
    return np.asarray(verts, dtype=np.float32)


def build(facekit: str, out: str) -> list[str]:
    """Write the template. Returns the shapes that have no ICT-FaceKit source."""
    model_dir = os.path.join(facekit, "FaceXModel")
    neutral_path = os.path.join(model_dir, "generic_neutral_mesh.obj")
    if not os.path.isfile(neutral_path):
        raise RuntimeError(f"{neutral_path} not found; is this a full clone of ICT-FaceKit?")
    neutral = _load_obj_vertices(neutral_path)
    verts = neutral - neutral.mean(axis=0)

    deltas, missing = [], []
    for arkit_name, sources in ICT_SOURCES.items():
        delta = np.zeros_like(neutral)
        paths = [os.path.join(model_dir, f"{src}.obj") for src in sources]
        present = [path for path in paths if os.path.isfile(path)]
        for path in present:
            shape = _load_obj_vertices(path)
            if shape.shape != neutral.shape:
                raise RuntimeError(f"{path} has {shape.shape[0]} vertices, the neutral head {neutral.shape[0]}")
            delta += shape - neutral
        if len(present) < len(paths):
            missing.append(arkit_name)
        deltas.append(delta)
    if missing != ["tongueOut"]:
        raise RuntimeError(f"ICT-FaceKit should lack only tongueOut, but lacks: {missing}")

    np.savez_compressed(out, names=np.array(list(ICT_SOURCES)), verts=verts,
                        deltas=np.stack(deltas).astype(np.float32))
    return missing


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--facekit", required=True, help="path to a clone of ICT-VGL/ICT-FaceKit")
    ap.add_argument("--out", default="arkit_template.npz")
    args = ap.parse_args()
    try:
        missing = build(args.facekit, args.out)
    except RuntimeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(f"wrote {args.out}: {len(ICT_SOURCES)} shapes; without data: {', '.join(missing)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
