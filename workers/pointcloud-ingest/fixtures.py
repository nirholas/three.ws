"""Geometry used by the build-gate tests: a box room sampled like a scanner would.

This is a measuring target for the plane fitter, not product data: the room
dimensions are known exactly, so the fitted floor, ceiling and wall positions
can be checked against them. Real scans are exercised by the live runs
documented in docs/reality-capture-twin.md.
"""

from __future__ import annotations

import numpy as np


def box_room(width=4.0, depth=3.0, height=2.5, spacing=0.03, noise=0.004, seed=7, door=None, up="z") -> np.ndarray:
    """Surface points of an empty box room, floor at 0, corner at the origin.

    door = (wall_x, y0, y1, h) cuts an opening of height h into the x=wall_x wall.
    """
    rng = np.random.default_rng(seed)
    xs = np.arange(0, width + 1e-9, spacing)
    ys = np.arange(0, depth + 1e-9, spacing)
    zs = np.arange(0, height + 1e-9, spacing)
    parts = []
    gx, gy = np.meshgrid(xs, ys)
    parts.append(np.column_stack([gx.ravel(), gy.ravel(), np.zeros(gx.size)]))
    parts.append(np.column_stack([gx.ravel(), gy.ravel(), np.full(gx.size, height)]))
    gx, gz = np.meshgrid(xs, zs)
    parts.append(np.column_stack([gx.ravel(), np.zeros(gx.size), gz.ravel()]))
    parts.append(np.column_stack([gx.ravel(), np.full(gx.size, depth), gz.ravel()]))
    gy, gz = np.meshgrid(ys, zs)
    left = np.column_stack([np.zeros(gy.size), gy.ravel(), gz.ravel()])
    right = np.column_stack([np.full(gy.size, width), gy.ravel(), gz.ravel()])
    if door:
        _wall_x, y0, y1, h = door
        gone = (right[:, 1] > y0) & (right[:, 1] < y1) & (right[:, 2] < h)
        right = right[~gone]
    parts.extend([left, right])
    pts = np.vstack(parts) + rng.normal(0, noise, (sum(len(p) for p in parts), 3))
    if up == "y":
        pts = pts[:, [0, 2, 1]]
    return pts
