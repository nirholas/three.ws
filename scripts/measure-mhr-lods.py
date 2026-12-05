#!/usr/bin/env python3
"""Per-LOD vertex, face, UV and joint counts of the MHR release meshes.

Run with the venv scripts/fetch-mhr-assets.mjs builds, after extracting every
lodN.fbx (the fetch script extracts lod1 only; unzip the others from the
verified archive to reproduce the full table in docs/realism/mhr-template.md).
"""
import sys
from pathlib import Path

import numpy as np
import pymomentum.geometry as pym

assets = Path(sys.argv[1])
print("lod   verts   tris  uv_verts joints  skin_joint_set_vs_lod1")
base = None
for lod in range(7):
    f = assets / f"lod{lod}.fbx"
    if not f.exists():
        continue
    c = pym.Character.load_fbx(str(f))
    m = c.mesh
    names = [j.name for j in c.skeleton.joints] if hasattr(c.skeleton, "joints") else list(c.skeleton.joint_names)
    tex = getattr(m, "texcoords", None)
    base = base or names
    print(f"{lod}  {len(m.vertices):7d} {len(m.faces):6d} {0 if tex is None else len(tex):8d} {len(names):5d}  {'same' if names == base else 'differs'}")
