"""Drop-in for `torchmcubes.marching_cubes` on CPU, built on scikit-image (BSD-3).

TripoSR imports `torchmcubes`, which has to be compiled from source. This shim returns the
same layout: vertices ordered (x, y, z) = (dim2, dim1, dim0) in grid-index units, and
int64 faces. TripoSR flips the axes back and normalizes by the resolution.
"""

from __future__ import annotations

import numpy as np
import torch
from skimage import measure


def marching_cubes(volume: torch.Tensor, threshold: float):
    grid = volume.detach().cpu().numpy().astype(np.float32)
    if not (grid.min() <= threshold <= grid.max()):
        empty_v = torch.zeros((0, 3), dtype=torch.float32)
        empty_f = torch.zeros((0, 3), dtype=torch.int64)
        return empty_v, empty_f
    verts, faces, _normals, _values = measure.marching_cubes(grid, level=threshold)
    verts = verts[:, ::-1].copy()  # (dim0, dim1, dim2) -> (x=dim2, y=dim1, z=dim0)
    faces = faces[:, ::-1].copy()  # keep outward winding after the axis swap
    return torch.from_numpy(verts.astype(np.float32)), torch.from_numpy(faces.astype(np.int64))
