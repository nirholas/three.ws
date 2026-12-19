"""Find a loopable window in a motion and blend its seam.

Window search: every (start, end) pair at least ``min_seconds`` apart is scored by
how well the pose AND the velocity at ``end`` match those at ``start``. Poses are
compared as joint positions relative to the hips in a heading-normalized frame,
so a motion that turns while it loops (a curved walk) still matches. Slightly
longer windows win ties.

Seam blend: the last ``K`` frames are cross-faded (slerp, smoothstep weights)
into the frames that lead into ``start`` in the source, rotated about the
vertical so headings agree. The output's last frame flows into its first.
Root motion is either kept (a steady per-cycle displacement, for root-motion
locomotion) or removed (``in_place``, the usual game-ready loop).
"""

from __future__ import annotations

from typing import Any

import numpy as np

from . import quat as Q
from .clip import Motion
from .skeleton import STANDARD, forward_kinematics, world_to_local

UP = np.array([0.0, 1.0, 0.0])


def _yaw(rot_hips: np.ndarray) -> np.ndarray:
    f = Q.rotate(rot_hips, np.array([0.0, 0.0, 1.0]))
    return np.arctan2(f[..., 0], f[..., 2])


def features(m: Motion) -> tuple[np.ndarray, np.ndarray]:
    """Heading-normalized hip-relative joint positions (T, J*3) and their velocities."""
    _, wp = forward_kinematics(STANDARD, world_to_local(STANDARD, m.rot), np.zeros((m.frames, 3)))
    rel = wp - wp[:, 1:2]
    yaw = _yaw(m.rot[:, STANDARD.index("hips")])
    q = Q.from_axis_angle(np.broadcast_to(UP, (m.frames, 3)), -yaw)
    rel = Q.rotate(q[:, None, :], rel)
    vel = np.gradient(rel, axis=0) * m.fps
    return rel.reshape(m.frames, -1), vel.reshape(m.frames, -1)


def find_window(m: Motion, min_seconds: float = 0.8, max_seconds: float | None = None,
                vel_weight: float = 0.08) -> tuple[int, int, dict[str, Any]]:
    """Best [start, end] (end inclusive, end's pose ~ start's pose)."""
    t_count = m.frames
    lo = max(2, int(np.ceil(min_seconds * m.fps - 1e-6)))  # never shorter than min_seconds
    hi = t_count - 1 if max_seconds is None else min(t_count - 1, int(round(max_seconds * m.fps)))
    if hi < lo:
        raise ValueError(f"the motion is {m.duration:.2f} s long; a loop needs at least {min_seconds:.2f} s")
    f, v = features(m)
    n_j = len(STANDARD.names)

    def dist(x: np.ndarray) -> np.ndarray:
        sq = (x * x).sum(1)
        d2 = np.maximum(sq[:, None] + sq[None, :] - 2.0 * x @ x.T, 0.0)
        return np.sqrt(d2 / n_j)  # RMS per joint

    pose = dist(f)
    velo = dist(v)
    cost = pose + vel_weight * velo
    a_idx, b_idx = np.meshgrid(np.arange(t_count), np.arange(t_count), indexing="ij")
    span = b_idx - a_idx
    ok = (span >= lo) & (span <= hi)
    # low-confidence frames make poor seams
    conf = np.clip(m.confidence, 0.05, 1.0)
    penalty = 0.02 * (2.0 - conf[:, None] - conf[None, :])
    score = np.where(ok, (cost + penalty) * (1.0 + 0.15 / np.maximum(span / m.fps, 1e-6)), np.inf)
    a, b = np.unravel_index(int(np.argmin(score)), score.shape)
    return int(a), int(b), {"pose_error_cm": round(float(pose[a, b]) * 100, 2),
                            "velocity_error_cm_s": round(float(velo[a, b]) * 100, 2)}


def make_loop(m: Motion, start: float | None = None, end: float | None = None, *, in_place: bool = True,
              min_seconds: float = 0.8, blend_seconds: float = 0.25) -> tuple[Motion, dict]:
    if start is not None and end is not None:
        a = int(round(start * m.fps))
        b = int(round(end * m.fps))
        if not (0 <= a < b < m.frames):
            raise ValueError(f"loop window must lie within 0 to {m.duration:.2f} s with start before end")
        if b - a < max(3, int(np.ceil(0.3 * m.fps))):
            raise ValueError("the loop window is too short; give at least 0.3 s")
        f, v = features(m)
        n_j = len(STANDARD.names)
        info: dict[str, Any] = {"pose_error_cm": round(float(np.linalg.norm(f[a] - f[b]) / np.sqrt(n_j)) * 100, 2),
                "velocity_error_cm_s": round(float(np.linalg.norm(v[a] - v[b]) / np.sqrt(n_j)) * 100, 2)}
        chosen = "given"
    else:
        a, b, info = find_window(m, min_seconds=min_seconds)
        chosen = "searched"
    n = b - a  # loop length in frames; frame b is the start again
    k = int(max(1, min(round(blend_seconds * m.fps), n // 3)))
    rot = m.rot[a:b].copy()
    hips = m.hips[a:b].copy()
    hips_idx = STANDARD.index("hips")
    # Heading change over one cycle: rotate the lead-in so it matches the end's heading.
    yaw_a = _yaw(m.rot[a, hips_idx])
    yaw_b = _yaw(m.rot[b, hips_idx])
    dyaw = float(np.arctan2(np.sin(yaw_b - yaw_a), np.cos(yaw_b - yaw_a)))
    turn = Q.from_axis_angle(UP, dyaw)
    if a >= k:
        lead_rot = Q.mul(turn, m.rot[a - k:a])
        lead_hips = Q.rotate(np.broadcast_to(turn, (k, 4)), m.hips[a - k:a] - m.hips[a]) + m.hips[b]
        target_rot, target_hips = lead_rot, lead_hips
        mode = "tail_to_lead_in"
    else:
        # Not enough frames before the start: ease the tail into a hold of the start pose, turned to the end's
        # heading (the heading the closing key and the in-place unturn both expect at the seam).
        target_rot = np.broadcast_to(Q.mul(turn, m.rot[a]), rot[-k:].shape)
        target_hips = hips[-k:]
        mode = "tail_hold"
    w = np.linspace(0.0, 1.0, k + 2)[1:-1]
    w = w * w * (3 - 2 * w)
    tail = slice(n - k, n)
    rot[tail] = Q.slerp(rot[tail], target_rot, w[:, None])
    hips[tail] = hips[tail] * (1 - w[:, None]) + target_hips * w[:, None]
    disp = m.hips[b] - m.hips[a]
    if in_place:
        # Remove the per-cycle horizontal drift linearly, then centre on the start position.
        ramp = (np.arange(n) / n)[:, None]
        hips[:, [0, 2]] -= ramp * disp[[0, 2]]
        hips[:, [0, 2]] -= hips[0, [0, 2]]
        # and undo the heading change so every cycle faces the same way
        if abs(dyaw) > 1e-3:
            unturn = Q.from_axis_angle(np.broadcast_to(UP, (n, 3)), -dyaw * np.arange(n) / n)
            rot = Q.mul(unturn[:, None, :], rot)
    out = Motion(m.fps, Q.make_continuous(Q.normalize(rot)), hips, m.contacts[a:b].copy(), m.airborne[a:b].copy(),
                 m.leg_length, m.confidence[a:b].copy(), dict(m.meta))
    # Seam quality: the step from the last real frame into the closing key (= the first frame),
    # compared with an ordinary frame-to-frame step.
    seam = float(np.degrees(Q.angle_between(out.rot[-2], out.rot[-1])).mean())
    step = float(np.degrees(Q.angle_between(out.rot[1:-1], out.rot[:-2])).mean()) if n > 2 else 0.0
    out.meta["loop"] = {"source_start_s": round(a / m.fps, 3), "source_end_s": round(b / m.fps, 3)}
    # Close the cycle: a final key equal to the first (plus one cycle of travel when root motion is
    # kept), so the clip lasts exactly one cycle and engines interpolate across the seam.
    end_hips = out.hips[0] + (np.array([disp[0], 0.0, disp[2]]) if not in_place else 0.0)
    end_rot = out.rot[0] if in_place else Q.mul(turn, out.rot[0])
    out = Motion(out.fps, Q.make_continuous(np.concatenate([out.rot, end_rot[None]], 0)),
                 np.concatenate([out.hips, end_hips[None]], 0), np.concatenate([out.contacts, out.contacts[:1]], 0),
                 np.concatenate([out.airborne, out.airborne[:1]], 0), out.leg_length,
                 np.concatenate([out.confidence, out.confidence[:1]], 0), out.meta)
    info.update({
        "window": chosen, "start_s": round(a / m.fps, 3), "end_s": round(b / m.fps, 3),
        "frames": n, "duration_s": round(n / m.fps, 3), "blend_frames": k, "blend_mode": mode,
        "in_place": in_place, "turn_per_cycle_deg": round(float(np.degrees(dyaw)), 1),
        "travel_per_cycle_m": round(float(np.linalg.norm(disp[[0, 2]])), 3),
        "seam_jump_deg": round(seam, 2), "typical_frame_step_deg": round(step, 2),
    })
    return out, info
