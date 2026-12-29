"""Put the tracked body on a floor: root trajectory, ground plane and foot contacts.

BlazePose world landmarks are metric but hip-centred, so they say nothing
about where the person is. For every frame we solve the translation that makes
the world landmarks project onto the image landmarks through a pinhole camera
(a small linear least-squares problem, since the landmark axes are already
camera-aligned). That gives the hips' path through the room.

The floor's "up" comes from the body itself: the average ankle-to-shoulder
axis of an upright performer is gravity in camera space, which also absorbs
camera tilt. When the planted feet cover enough of the floor, a plane fitted
through them refines it. Foot contacts (close to the floor and hardly moving,
not during a jump) follow MOV2RIG's stage logic as ported in three.ws
``src/group-mocap/formation.js`` (MIT, Copyright (c) 2026 DEXTUNE).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from . import quat as Q
from .filters import gaussian, one_euro_points, spans

NOSE = 0
L_SH, R_SH, L_HIP, R_HIP = 11, 12, 23, 24
L_ANKLE, R_ANKLE, L_HEEL, R_HEEL, L_TOE, R_TOE = 27, 28, 29, 30, 31, 32
SOLVE_JOINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]


def focal_px(width: int, height: int) -> float:
    """Assumed focal length: about 64 degrees across the long side, typical of phone main cameras."""
    return 0.8 * max(width, height)


def solve_translation(image: np.ndarray, world: np.ndarray, vis: np.ndarray, size: tuple[int, int],
                      valid: np.ndarray) -> np.ndarray:
    """Camera-space position of the hip centre per frame, (T, 3), NaN where not solvable."""
    w, h = size
    f = focal_px(w, h)
    cx, cy = w / 2.0, h / 2.0
    out = np.full((len(image), 3), np.nan)
    for t in np.flatnonzero(valid):
        u = image[t, SOLVE_JOINTS, 0] - cx
        v = image[t, SOLVE_JOINTS, 1] - cy
        X, Y, Z = world[t, SOLVE_JOINTS].T
        wt = np.clip(vis[t, SOLVE_JOINTS], 0.05, 1.0)
        # f*(X+Tx) = u*(Z+Tz)  ->  f*Tx - u*Tz = u*Z - f*X
        a = np.zeros((2 * len(u), 3))
        b = np.zeros(2 * len(u))
        a[: len(u), 0] = f
        a[: len(u), 2] = -u
        b[: len(u)] = u * Z - f * X
        a[len(u):, 1] = f
        a[len(u):, 2] = -v
        b[len(u):] = v * Z - f * Y
        ww = np.concatenate([wt, wt])
        sol, *_ = np.linalg.lstsq(a * ww[:, None], b * ww, rcond=None)
        if sol[2] > 0.3:
            out[t] = sol
    return out


@dataclass
class Stage:
    camera_to_world: np.ndarray  # (4,) quaternion rotating camera axes into world axes
    up_source: str
    ground_offset: float
    hips: np.ndarray  # (T, 3) hip centre in world metres (ground at y=0)
    joints: np.ndarray  # (T, 33, 3) world-frame landmark positions (absolute)
    contacts: np.ndarray  # (T, 2) bool, left/right foot planted
    airborne: np.ndarray  # (T,) bool
    depth_reliable: bool


def _up_from_body(world: np.ndarray, vis: np.ndarray) -> np.ndarray:
    """Mean ankle-mid to shoulder-mid direction in camera space, weighted by visibility."""
    top = 0.5 * (world[:, L_SH] + world[:, R_SH])
    bottom = 0.5 * (world[:, L_ANKLE] + world[:, R_ANKLE])
    axis = Q.normalize_vec(top - bottom)
    wt = np.minimum(vis[:, [L_SH, R_SH, L_ANKLE, R_ANKLE]].min(axis=1), 1.0)
    # Only frames where the body is fairly upright relative to the median say much about gravity.
    med = Q.normalize_vec(np.median(axis, axis=0))
    upright = (axis @ med) > np.cos(np.radians(25))
    wt = wt * upright
    if wt.sum() < 1e-3:
        return np.array([0.0, -1.0, 0.0])
    return Q.normalize_vec((axis * wt[:, None]).sum(0))


def build(image: np.ndarray, world: np.ndarray, vis: np.ndarray, size: tuple[int, int], valid: np.ndarray,
          fps: float) -> Stage:
    """``world``/``image``/``vis`` are gap-filled and smoothed; ``valid`` marks frames really seen."""
    t_count = len(world)
    trans = solve_translation(image, world, vis, size, valid)
    ok = np.isfinite(trans).all(axis=1)
    depth_reliable = bool(ok[valid].mean() > 0.5) if valid.any() else False
    if ok.any():
        idx = np.flatnonzero(ok)
        trans = np.stack([np.interp(np.arange(t_count), idx, trans[idx, c]) for c in range(3)], axis=-1)
    else:
        trans = np.tile([0.0, 0.0, 3.0], (t_count, 1))
    # Monocular depth is the noisiest axis: smooth the path hard, depth hardest.
    trans[:, :2] = one_euro_points(trans[:, None, :2], fps, min_cutoff=1.0, beta=2.0)[:, 0]
    trans[:, 2] = gaussian(trans[:, 2], sigma=0.12 * fps)
    cam = world + trans[:, None, :]  # camera space, metres, y down

    # Gravity: body axis, clamped to 30 degrees from the image's down direction.
    up = _up_from_body(world, vis)
    cam_up = np.array([0.0, -1.0, 0.0])
    ang = np.arccos(np.clip(up @ cam_up, -1.0, 1.0))
    if ang > np.radians(30):
        axis = Q.normalize_vec(np.cross(cam_up, up))
        up = Q.rotate(Q.from_axis_angle(axis, np.radians(30)), cam_up)
    up_source = "body_axis"

    # Refine with a plane through the planted feet when they span enough floor.
    low_feet = np.concatenate([cam[:, [L_HEEL, L_TOE]], cam[:, [R_HEEL, R_TOE]]], axis=1)
    heights = -(low_feet @ up)  # larger = lower along up
    frame_low = heights.max(axis=1)
    near = frame_low > np.percentile(frame_low, 60)
    pts = low_feet[near].reshape(-1, 3)
    if len(pts) > 30:
        c = pts.mean(0)
        _, s, vt = np.linalg.svd(pts - c, full_matrices=False)
        normal = vt[2] * (1 if vt[2] @ up > 0 else -1)
        if s[1] / np.sqrt(len(pts)) > 0.25 and normal @ up > np.cos(np.radians(20)):
            up = Q.normalize_vec(normal)
            up_source = "foot_plane"

    # World axes: Y = up, Z = camera "toward viewer" projected on the floor, X = Y x Z.
    z = np.array([0.0, 0.0, -1.0])
    z = Q.normalize_vec(z - (z @ up) * up)
    x = np.cross(up, z)
    rot = np.stack([x, up, z], axis=0)  # rows: world axes expressed in camera coords
    q_cw = Q.from_matrix(rot)
    pts_w = cam @ rot.T

    # Ground: low percentile of the lowest foot point per frame.
    feet_y = pts_w[:, [L_HEEL, R_HEEL, L_TOE, R_TOE], 1]
    lowest = feet_y.min(axis=1)
    ground = float(np.percentile(lowest[valid] if valid.any() else lowest, 5))
    hip0 = 0.5 * (pts_w[0, L_HIP] + pts_w[0, R_HIP])
    origin = np.array([hip0[0], ground, hip0[2]])
    first = np.flatnonzero(valid)
    if len(first):
        h0 = 0.5 * (pts_w[first[0], L_HIP] + pts_w[first[0], R_HIP])
        origin = np.array([h0[0], ground, h0[2]])
    pts_w = pts_w - origin
    # A slightly wrong "up" (camera tilt) turns travel toward or away from the camera into a slope, and
    # monocular depth drifts: follow the floor under the person over time (a low percentile of the lowest foot
    # over a 1.5 s window, smoothed), so feet are measured against the floor they stand on now.
    pts_w[:, :, 1] -= local_floor(pts_w, valid, fps)[:, None]
    hips = 0.5 * (pts_w[:, L_HIP] + pts_w[:, R_HIP])

    contacts, airborne = foot_contacts(pts_w, fps)
    return Stage(q_cw, up_source, ground, hips, pts_w, contacts, airborne, depth_reliable)


def local_floor(pts: np.ndarray, valid: np.ndarray, fps: float, window_s: float = 1.5) -> np.ndarray:
    """Floor height under the person per frame (T,): 10th percentile of the lowest foot point in a sliding window."""
    lowest = pts[:, [L_HEEL, R_HEEL, L_TOE, R_TOE], 1].min(axis=1)
    t_count = len(lowest)
    half = max(1, int(round(window_s * fps / 2)))
    floor = np.empty(t_count)
    for t in range(t_count):
        a, b = max(0, t - half), min(t_count, t + half + 1)
        seen = lowest[a:b][valid[a:b]] if valid[a:b].any() else lowest[a:b]
        floor[t] = np.percentile(seen, 10)
    return gaussian(floor, 0.25 * fps)


def foot_contacts(pts: np.ndarray, fps: float, height_tol: float = 0.06, speed_tol: float = 0.35) -> tuple[np.ndarray, np.ndarray]:
    """Planted feet (T, 2) and airborne frames (T,) from world-frame landmarks (ground y = 0).

    The speed limit adapts to the clip: monocular depth noise moves even a planted foot, so the limit is at least
    1.5 times the typical speed of the slower foot (the one more likely planted), capped at 0.8 m/s."""
    t_count = len(pts)
    contacts = np.zeros((t_count, 2), dtype=bool)
    sides = [(L_HEEL, L_TOE, L_ANKLE), (R_HEEL, R_TOE, R_ANKLE)]
    lows, vels = [], []
    for heel, toe, _ankle in sides:
        low = np.minimum(pts[:, heel, 1], pts[:, toe, 1])
        lows.append(gaussian(low, 0.03 * fps))
        foot = gaussian(0.5 * (pts[:, heel] + pts[:, toe]), 0.03 * fps)
        vel = np.zeros(t_count)
        if t_count > 2:
            d = np.linalg.norm(np.diff(foot[:, [0, 2]], axis=0), axis=1) * fps
            vel[1:-1] = 0.5 * (d[:-1] + d[1:])
            vel[0], vel[-1] = d[0], d[-1]
        vels.append(vel)
    slower = np.minimum(vels[0], vels[1])
    limit = float(np.clip(1.5 * np.median(slower), speed_tol, 0.8)) if t_count else speed_tol
    for s in range(2):
        raw = (lows[s] < height_tol) & (vels[s] < limit)
        keep = np.zeros(t_count, dtype=bool)
        for a, b in spans(raw):
            if b - a + 1 >= max(3, int(0.1 * fps)):
                keep[a:b + 1] = True
        contacts[:, s] = keep
    both_low = np.stack([np.minimum(pts[:, h, 1], pts[:, t, 1]) for h, t, _ in sides], axis=1).min(axis=1)
    airborne = gaussian(both_low, 0.03 * fps) > 0.08
    contacts[airborne] = False
    return contacts, airborne
