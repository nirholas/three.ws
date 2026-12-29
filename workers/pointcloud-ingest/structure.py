"""Structure extraction: floors, ceilings and walls from a scanned room.

Open3D (MIT) RANSAC finds the floor and ceiling planes and the vertical wall
planes. The floor plan itself comes from a wall-occupancy raster: a cell is wall
when points fill most of the height between the floor and the ceiling, which is
true for a wall and false for a table, a sofa or a door opening. The raster comes
with its metres per pixel and its origin in scan coordinates, so anything traced
from it lands at a measured position.
"""

from __future__ import annotations

import base64
from typing import Optional

import numpy as np
import open3d as o3d

HIST_BIN = 0.02
# Rooms are 2 m to 6 m from floor to ceiling.
MIN_CEILING_M = 1.8
MAX_CEILING_M = 6.0
# Height slice used to decide whether a column of points is a wall.
SLICE_M = 0.1
# A wall column has points in at least this share of the slices between floor and
# ceiling, and reaches both the lower and the upper part of that band. A scan
# rarely covers a wall completely, so fill alone is kept low; the reach test is
# what rejects a table, a sofa or a shelf, which stop short of the ceiling.
WALL_FILL = 0.25
WALL_REACH = 0.3
# Skip the floor and ceiling skin, and the clutter right above the floor.
BAND_LOW_M = 0.25
BAND_HIGH_M = 0.25
WALL_DRAW_M = 0.12
MAX_RASTER_SIDE = 4096


class StructureError(Exception):
    def __init__(self, code: str, message: str, status: int = 422):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


def load_points(path: str) -> np.ndarray:
    pcd = o3d.io.read_point_cloud(path)
    pts = np.asarray(pcd.points, dtype=np.float64)
    if len(pts) < 500:
        raise StructureError("too_few_points", "The scan has too few points to find a room.")
    return pts


def _peaks(values: np.ndarray) -> tuple[float, float, float, float]:
    """Floor and ceiling candidates: the heaviest histogram bin in the lower and upper
    parts of the range, as (low_height, low_share, high_height, high_share)."""
    lo, hi = float(values.min()), float(values.max())
    n = max(2, int(np.ceil((hi - lo) / HIST_BIN)))
    hist, edges = np.histogram(values, bins=n, range=(lo, lo + n * HIST_BIN))
    # Smooth over 3 bins so a plane split between two bins still counts.
    smooth = np.convolve(hist, np.ones(3), mode="same")
    best = (0.0, 0.0, 0.0, 0.0)
    total = float(len(values))
    order = np.argsort(smooth)[::-1][:200]
    top = int(order[0])
    for j in order:
        gap = abs(j - top) * HIST_BIN
        if MIN_CEILING_M <= gap <= MAX_CEILING_M:
            a, b = sorted((top, int(j)))
            best = (
                lo + (a + 0.5) * HIST_BIN,
                smooth[a] / total,
                lo + (b + 0.5) * HIST_BIN,
                smooth[b] / total,
            )
            break
    return best


def detect_up_axis(pts: np.ndarray, hint: str = "auto") -> int:
    if hint in ("x", "y", "z"):
        return "xyz".index(hint)
    if hint != "auto":
        raise StructureError("bad_up", "up must be auto, x, y or z.", 400)
    scores = []
    for axis in range(3):
        low, ls, high, hs = _peaks(pts[:, axis])
        extent = float(np.ptp(pts[:, axis]))
        scores.append((ls + hs, extent, axis, low, high))
    top = max(s[0] for s in scores)
    if top <= 0:
        raise StructureError("no_room_found", "No floor and ceiling were found. Pass up=x|y|z if the scan is sideways.")
    viable = [s for s in scores if s[0] >= 0.6 * top and s[0] > 0]
    # Both a floor and ceiling pair and the end-wall pair can look like a room
    # along their own axis; a room is lower than it is wide, so the shortest wins.
    return min(viable, key=lambda s: s[1])[2]


def _fit_plane(points: np.ndarray, threshold: float, iterations: int = 1500):
    pcd = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(points))
    model, inliers = pcd.segment_plane(distance_threshold=threshold, ransac_n=3, num_iterations=iterations)
    return np.asarray(model, dtype=np.float64), np.asarray(inliers)


def fit_floor_ceiling(pts: np.ndarray, up: int) -> tuple[float, float, dict]:
    low, _ls, high, _hs = _peaks(pts[:, up])
    if high <= low:
        raise StructureError("no_room_found", "No floor and ceiling were found in this scan.")
    planes = {}
    heights = {}
    for name, h in (("floor", low), ("ceiling", high)):
        near = pts[np.abs(pts[:, up] - h) < 0.10]
        if len(near) < 200:
            raise StructureError("no_room_found", f"No {name} was found in this scan.")
        model, inl = _fit_plane(near, 0.02)
        normal = model[:3]
        if abs(normal[up]) < 0.9:
            heights[name] = float(np.median(near[:, up]))
        else:
            centre = near[inl].mean(axis=0)
            # Height of the fitted plane above the cloud centre, along the up axis.
            heights[name] = float((-model[3] - np.dot(normal, centre) + normal[up] * centre[up]) / normal[up])
        planes[name] = {"normal": [round(float(c), 4) for c in normal], "inliers": int(len(inl)), "height": round(heights[name], 4)}
    return heights["floor"], heights["ceiling"], planes


def fit_wall_planes(pts: np.ndarray, up: int, floor: float, ceiling: float, max_planes: int = 24) -> list[dict]:
    band = pts[(pts[:, up] > floor + BAND_LOW_M) & (pts[:, up] < ceiling - BAND_HIGH_M)]
    walls: list[dict] = []
    remaining = band
    for _ in range(max_planes):
        if len(remaining) < 400:
            break
        model, inl = _fit_plane(remaining, 0.02)
        if len(inl) < max(300, 0.02 * len(band)):
            break
        n = model[:3]
        if abs(n[up]) < 0.15:
            inside = remaining[inl]
            horiz = [a for a in range(3) if a != up]
            span = [float(np.ptp(inside[:, a])) for a in horiz]
            walls.append(
                {
                    "normal": [round(float(c), 4) for c in n],
                    "offset": round(float(model[3]), 4),
                    "inliers": int(len(inl)),
                    "length_m": round(float(max(span)), 3),
                }
            )
        mask = np.ones(len(remaining), dtype=bool)
        mask[inl] = False
        remaining = remaining[mask]
    return walls


def _dilate(mask: np.ndarray, r: int) -> np.ndarray:
    """Box dilation by radius r, separable, numpy only."""
    if r <= 0:
        return mask
    out = mask.copy()
    for axis in (0, 1):
        acc = out.copy()
        for s in range(1, r + 1):
            acc |= np.roll(out, s, axis=axis)
            acc |= np.roll(out, -s, axis=axis)
        out = acc
    return out


def wall_raster(pts: np.ndarray, up: int, floor: float, ceiling: float, pixel_m: float) -> dict:
    h1, h2 = [a for a in range(3) if a != up]
    # Looking down the up axis: with a right-handed frame, image rows run along
    # -h2 when (h1, h2, up) is a right-handed order, and +h2 otherwise.
    cross = np.cross(np.eye(3)[h1], np.eye(3)[h2])
    row_sign = -1.0 if cross[up] > 0 else 1.0

    band = pts[(pts[:, up] > floor + BAND_LOW_M) & (pts[:, up] < ceiling - BAND_HIGH_M)]
    if len(band) < 200:
        raise StructureError("no_walls", "No wall points were found between the floor and the ceiling.")
    pad = 0.5
    min1, max1 = band[:, h1].min() - pad, band[:, h1].max() + pad
    min2, max2 = band[:, h2].min() - pad, band[:, h2].max() + pad
    # Never let one stray point blow up the raster: clip to the dense core.
    lo1, hi1 = np.percentile(band[:, h1], [0.2, 99.8])
    lo2, hi2 = np.percentile(band[:, h2], [0.2, 99.8])
    min1, max1 = max(min1, lo1 - pad), min(max1, hi1 + pad)
    min2, max2 = max(min2, lo2 - pad), min(max2, hi2 + pad)

    width = int(np.ceil((max1 - min1) / pixel_m))
    height = int(np.ceil((max2 - min2) / pixel_m))
    if max(width, height) > MAX_RASTER_SIDE:
        raise StructureError("too_large", "This scan covers more than one building. Crop it to one floor first, or raise pixel_m.", 413)

    keep = (band[:, h1] >= min1) & (band[:, h1] < max1) & (band[:, h2] >= min2) & (band[:, h2] < max2)
    band = band[keep]
    col = ((band[:, h1] - min1) / pixel_m).astype(np.int64)
    if row_sign > 0:
        row = ((band[:, h2] - min2) / pixel_m).astype(np.int64)
    else:
        row = ((max2 - band[:, h2]) / pixel_m).astype(np.int64)
    col = np.clip(col, 0, width - 1)
    row = np.clip(row, 0, height - 1)
    slices_total = max(1, int(np.floor((ceiling - BAND_HIGH_M - (floor + BAND_LOW_M)) / SLICE_M)))
    sl = np.clip(((band[:, up] - (floor + BAND_LOW_M)) / SLICE_M).astype(np.int64), 0, slices_total - 1)
    # One bit per (cell, slice): count the distinct slices each cell fills.
    key = (row * width + col) * slices_total + sl
    uniq = np.unique(key)
    cell = uniq // slices_total
    sl_u = uniq % slices_total
    n_cells = width * height
    filled = np.bincount(cell, minlength=n_cells)
    lowest = np.full(n_cells, slices_total, dtype=np.int64)
    highest = np.full(n_cells, -1, dtype=np.int64)
    np.minimum.at(lowest, cell, sl_u)
    np.maximum.at(highest, cell, sl_u)
    reach = max(1, int(np.ceil(WALL_REACH * slices_total)))
    wall = (
        (filled >= max(2, int(np.ceil(WALL_FILL * slices_total))))
        & (lowest < reach)
        & (highest >= slices_total - reach)
    ).reshape(height, width)
    drawn = _dilate(wall, max(1, int(round(WALL_DRAW_M / pixel_m / 2))))
    gray = np.where(drawn, 0, 255).astype(np.uint8)
    return {
        "width": width,
        "height": height,
        "pixel_m": pixel_m,
        "gray_b64": base64.b64encode(gray.tobytes()).decode("ascii"),
        "h1_axis": "xyz"[h1],
        "h2_axis": "xyz"[h2],
        "origin_h1": float(min1),
        "origin_h2": float(max2 if row_sign < 0 else min2),
        "row_sign": row_sign,
        "wall_cells": int(wall.sum()),
    }


def floor_footprint(pts: np.ndarray, up: int, floor: float) -> dict:
    """Axis-aligned extent of the scanned floor, in scan coordinates: the room's
    outline when the walls do not close, since a scan rarely sees every wall."""
    h1, h2 = [a for a in range(3) if a != up]
    on_floor = pts[np.abs(pts[:, up] - floor) < 0.04]
    if len(on_floor) < 200:
        raise StructureError("no_room_found", "No floor was found in this scan.")
    lo1, hi1 = np.percentile(on_floor[:, h1], [0.5, 99.5])
    lo2, hi2 = np.percentile(on_floor[:, h2], [0.5, 99.5])
    return {
        "h1_axis": "xyz"[h1],
        "h2_axis": "xyz"[h2],
        "min_h1": round(float(lo1), 3),
        "max_h1": round(float(hi1), 3),
        "min_h2": round(float(lo2), 3),
        "max_h2": round(float(hi2), 3),
        "points": int(len(on_floor)),
    }


def extract(pts: np.ndarray, *, up: str = "auto", pixel_m: float = 0.02) -> dict:
    up_axis = detect_up_axis(pts, up)
    floor, ceiling, planes = fit_floor_ceiling(pts, up_axis)
    height = ceiling - floor
    if not (MIN_CEILING_M <= height <= MAX_CEILING_M):
        raise StructureError("no_room_found", f"Floor and ceiling are {height:.2f} m apart, which is not a room.")
    walls = fit_wall_planes(pts, up_axis, floor, ceiling)
    raster = wall_raster(pts, up_axis, floor, ceiling, pixel_m)
    return {
        "up_axis": "xyz"[up_axis],
        "floor": planes["floor"],
        "ceiling": planes["ceiling"],
        "ceiling_height_m": round(height, 3),
        "wall_planes": walls,
        "floor_footprint": floor_footprint(pts, up_axis, floor),
        "raster": raster,
        "points_used": int(len(pts)),
    }
