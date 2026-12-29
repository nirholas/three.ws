"""A box room of known size, sampled the way a scanner would.

    python fixtures.py > room.ply
"""

from __future__ import annotations

import numpy as np


def ply_bytes(pts: np.ndarray) -> bytes:
    """Binary PLY with x, y and z as doubles."""
    header = (f"ply\nformat binary_little_endian 1.0\nelement vertex {len(pts)}\n"
              "property double x\nproperty double y\nproperty double z\nend_header\n")
    return header.encode() + pts.astype("<f8").tobytes()


def write_ply(path: str, pts: np.ndarray) -> str:
    with open(path, "wb") as f:
        f.write(ply_bytes(pts))
    return path


def box_room(width=4.0, depth=3.0, height=2.5, spacing=0.03, noise=0.004, seed=7, door=None, up="z") -> np.ndarray:
    """Surface points of an empty box room, floor at 0, corner at the origin.

    door = (wall_x, y0, y1, h) cuts an opening of height h into the x=wall_x wall,
    where wall_x is 0 or width.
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
        wall_x, y0, y1, h = door
        if wall_x not in (0.0, width):
            raise ValueError("wall_x must be 0 or width")
        gone = (left[:, 1] > y0) & (left[:, 1] < y1) & (left[:, 2] < h)  # both walls share y and z
        if wall_x == 0.0:
            left = left[~gone]
        else:
            right = right[~gone]
    parts.extend([left, right])
    pts = np.vstack(parts) + rng.normal(0, noise, (sum(len(p) for p in parts), 3))
    if up == "y":
        pts = pts[:, [0, 2, 1]]
    return pts


if __name__ == "__main__":
    import sys

    sys.stdout.buffer.write(ply_bytes(box_room()))
