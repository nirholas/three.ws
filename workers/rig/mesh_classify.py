"""Is this mesh a standing human? A guess from its shape, without a model.

A standing human is mirror-symmetric and either
  - clearly taller than it is wide and deep, or
  - in a T-pose or A-pose: about as wide as tall, shallow, and wide only in
    the upper half, where the arms are.
A quadruped is long at leg height, and a chair is often as deep as it is wide.
The guess can be wrong: a sword is tall and symmetric too.

Needs numpy and scipy. The caller passes the vertices, Y up.
"""

from __future__ import annotations

import numpy as np
from scipy.spatial import cKDTree

HUMANOID = "humanoid"
OTHER = "other"

# Height over the larger of width and depth, for a human with the arms down.
_HEIGHT_TO_FOOTPRINT_MIN = 1.3
# With the arms out, a human is about as wide as tall and far less deep.
_ARMS_OUT_HEIGHT_MIN = 0.75
_ARMS_OUT_DEPTH_MAX = 0.5
# Vertices this far from the middle (as a share of the width) are arms, and
# arms stay above this share of the height.
_ARM_REACH = 0.3
_ARM_HEIGHT_MIN = 0.4
_ARM_OUTLIERS = 0.02
# Mean nearest-neighbor distance between the mesh and its own mirror image,
# normalized by the bbox diagonal. Below this, the mesh mirrors itself
# closely enough to call it bilaterally symmetric.
_SYMMETRY_TOLERANCE = 0.06
# Mirror-distance query is O(V log V); this many vertices is plenty to
# estimate symmetry and keeps classification well under a second.
_SAMPLE_CAP = 4000


def _arms_out(v: np.ndarray, mins: np.ndarray, extent: np.ndarray, side: int) -> bool:
    """Whether the mesh is wide only where a human's raised arms would be."""
    height, width, depth = extent[1], extent[side], extent[2 - side]
    if height < _ARMS_OUT_HEIGHT_MIN * width or depth > _ARMS_OUT_DEPTH_MAX * height:
        return False
    outer = np.abs(v[:, side] - mins[side] - width / 2.0) > _ARM_REACH * width
    low = v[outer, 1] < mins[1] + _ARM_HEIGHT_MIN * height
    return float(low.mean()) <= _ARM_OUTLIERS


def classify_mesh(vertices: np.ndarray) -> str:
    """Classify a mesh's vertex positions (V,3), Y-up, as HUMANOID or OTHER.

    OTHER means "not shown to be human", which includes input with too few
    vertices to tell. A caller who knows better should say so instead of
    relying on this (see rig_route.py).
    """
    v = np.asarray(vertices, dtype=np.float64)
    if v.ndim != 2 or v.shape[1] != 3 or v.shape[0] < 4:
        return OTHER

    mins, maxs = v.min(axis=0), v.max(axis=0)
    extent = maxs - mins
    height, width, depth = float(extent[1]), float(extent[0]), float(extent[2])
    footprint = max(width, depth, 1e-6)
    side = 0  # the axis the left and right halves mirror across

    if height / footprint < _HEIGHT_TO_FOOTPRINT_MIN:
        side = 0 if width >= depth else 2
        if not _arms_out(v, mins, extent, side):
            return OTHER

    rng = np.random.default_rng(0)
    if v.shape[0] > _SAMPLE_CAP:
        idx = rng.choice(v.shape[0], _SAMPLE_CAP, replace=False)
        sample = v[idx]
    else:
        sample = v

    mirrored = sample.copy()
    mirrored[:, side] = mins[side] + maxs[side] - mirrored[:, side]

    tree = cKDTree(sample)
    dist, _ = tree.query(mirrored, k=1)
    diag = float(np.linalg.norm(extent)) or 1.0
    symmetry_error = float(np.mean(dist)) / diag

    if symmetry_error > _SYMMETRY_TOLERANCE:
        return OTHER
    return HUMANOID
