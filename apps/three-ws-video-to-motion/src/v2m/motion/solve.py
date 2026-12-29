"""Solve world-frame landmarks into bone rotations on the standard humanoid.

Input: (T, 33, 3) BlazePose landmarks in the stage's world frame (metres, Y
up, the performer's front towards +Z when facing the camera). Output: (T, J, 4)
WORLD rotations of every standard bone relative to its T-pose rest (rest
rotations are identity, so these are also the deltas retargeting applies).

Method (rotation only — bone lengths never change):

* Hips and upper chest are orthonormal frames from the hip and shoulder lines
  and the spine; the spine and chest share the bend between them.
* The head frame comes from the ear line and the eye-to-mouth direction.
* Each upper limb is SWING onto the observed upper segment plus a TWIST chosen
  so the limb's natural hinge plane contains the observed lower segment. When
  the limb is nearly straight the hinge plane is undefined, so the twist blends
  towards the minimal rotation from the parent frame.
* Each lower limb is the pure hinge from its parent onto the observed segment.
* The hand's orientation (wrist, index, pinky landmarks) is split into the
  forearm's TWIST (pronation) and the wrist's SWING, with anatomical clamps.
* The foot frame comes from heel-to-toe and the shin's side axis.

Concepts and the clavicle-parent fix follow the three.ws video2motion solver.
"""

from __future__ import annotations

import numpy as np

from . import quat as Q
from .skeleton import STANDARD, Skeleton

NOSE, L_EYE, R_EYE, L_EAR, R_EAR, MOUTH_L, MOUTH_R = 0, 2, 5, 7, 8, 9, 10
L_SH, R_SH, L_EL, R_EL, L_WR, R_WR = 11, 12, 13, 14, 15, 16
L_PINKY, R_PINKY, L_INDEX, R_INDEX = 17, 18, 19, 20
L_HIP, R_HIP, L_KNEE, R_KNEE, L_ANK, R_ANK = 23, 24, 25, 26, 27, 28
L_HEEL, R_HEEL, L_TOE, R_TOE = 29, 30, 31, 32

X = np.array([1.0, 0.0, 0.0])
Y = np.array([0.0, 1.0, 0.0])
Z = np.array([0.0, 0.0, 1.0])


def frame_from(rest_a: np.ndarray, rest_b: np.ndarray, new_a: np.ndarray, new_b: np.ndarray) -> np.ndarray:
    """Rotation carrying rest_a exactly onto new_a and rest_b as close as possible to new_b."""
    def mat(a: np.ndarray, b: np.ndarray) -> np.ndarray:
        a = Q.normalize_vec(a)
        c = Q.normalize_vec(np.cross(a, b))
        b2 = np.cross(c, a)
        return np.stack([a, b2, c], axis=-1)

    ra = np.broadcast_to(rest_a, new_a.shape)
    rb = np.broadcast_to(rest_b, new_b.shape)
    m = mat(new_a, new_b) @ np.swapaxes(mat(ra, rb), -1, -2)
    return Q.from_matrix(m)


def _smoothstep(x: np.ndarray, a: float, b: float) -> np.ndarray:
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _limb(parent_g: np.ndarray, p0: np.ndarray, p1: np.ndarray, p2: np.ndarray, rest_dir: np.ndarray,
          rest_flex: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """(upper, lower) world rotations for a two-segment limb."""
    d1 = Q.normalize_vec(p1 - p0)
    d2 = Q.normalize_vec(p2 - p1)
    flex = d2 - np.sum(d2 * d1, axis=-1, keepdims=True) * d1
    bend = np.arccos(np.clip(np.sum(d1 * d2, axis=-1), -1.0, 1.0))
    hinge = frame_from(rest_dir, rest_flex, d1, flex)
    minimal = Q.mul(Q.shortest_arc(Q.rotate(parent_g, rest_dir), d1), parent_g)
    w = _smoothstep(np.degrees(bend), 8.0, 30.0)
    upper = Q.slerp(minimal, hinge, w)
    lower = Q.mul(Q.shortest_arc(Q.rotate(upper, rest_dir), d2), upper)
    return upper, lower


def _clamp_angle(q: np.ndarray, max_rad: float) -> np.ndarray:
    r = Q.log(q)
    ang = np.linalg.norm(r, axis=-1, keepdims=True)
    scale = np.where(ang > max_rad, max_rad / np.maximum(ang, 1e-9), 1.0)
    return Q.exp(r * scale)


def solve(p: np.ndarray, vis: np.ndarray | None = None, sk: Skeleton = STANDARD) -> np.ndarray:
    """World rotations (T, J, 4) for landmark positions ``p`` (T, 33, 3)."""
    p = np.asarray(p, dtype=np.float64)
    t_count = p.shape[0]
    vis = np.ones(p.shape[:2]) if vis is None else vis
    g = np.tile(Q.IDENTITY, (t_count, len(sk.names), 1))
    j = sk.index

    hip_c = 0.5 * (p[:, L_HIP] + p[:, R_HIP])
    sh_c = 0.5 * (p[:, L_SH] + p[:, R_SH])
    spine_up = Q.normalize_vec(sh_c - hip_c)
    hips = Q.basis(p[:, L_HIP] - p[:, R_HIP], spine_up)
    upper_chest = Q.basis(p[:, L_SH] - p[:, R_SH], spine_up)
    rel = Q.mul(Q.conj(hips), upper_chest)
    step1 = Q.slerp(np.broadcast_to(Q.IDENTITY, rel.shape), rel, 1.0 / 3.0)
    step2 = Q.slerp(np.broadcast_to(Q.IDENTITY, rel.shape), rel, 2.0 / 3.0)
    g[:, j("root")] = Q.IDENTITY
    g[:, j("hips")] = hips
    g[:, j("spine")] = Q.mul(hips, step1)
    g[:, j("chest")] = Q.mul(hips, step2)
    g[:, j("upperChest")] = upper_chest

    # Head: ear line for X, eyes-above-mouth for Y. Fall back to the chest when degenerate.
    ear_x = p[:, L_EAR] - p[:, R_EAR]
    face_up = 0.5 * (p[:, L_EYE] + p[:, R_EYE]) - 0.5 * (p[:, MOUTH_L] + p[:, MOUTH_R])
    head = Q.basis(ear_x, face_up)
    head_ok = (np.linalg.norm(ear_x, axis=-1) > 1e-4) & (np.linalg.norm(face_up, axis=-1) > 1e-4)
    head = np.where(head_ok[:, None], head, upper_chest)
    # Keep the head within a human range of the chest (a bad face frame can flip it).
    head_rel = _clamp_angle(Q.mul(Q.conj(upper_chest), head), np.radians(80))
    head = Q.mul(upper_chest, head_rel)
    g[:, j("neck")] = Q.slerp(upper_chest, head, 0.4)
    g[:, j("head")] = head

    # Clavicles are not observable from these landmarks: they ride the upper chest.
    g[:, j("leftShoulder")] = upper_chest
    g[:, j("rightShoulder")] = upper_chest

    for side, sgn, sh, el, wr, idx, pinky in (
        ("left", 1.0, L_SH, L_EL, L_WR, L_INDEX, L_PINKY),
        ("right", -1.0, R_SH, R_EL, R_WR, R_INDEX, R_PINKY),
    ):
        rest_dir = sgn * X
        upper, lower = _limb(upper_chest, p[:, sh], p[:, el], p[:, wr], rest_dir, Z)
        # Hand frame: direction to the knuckles, back-of-hand normal (+Y at rest, palms down).
        hand_dir = 0.5 * (p[:, idx] + p[:, pinky]) - p[:, wr]
        back = np.cross(p[:, idx] - p[:, wr], p[:, pinky] - p[:, wr]) * sgn
        hand_target = frame_from(rest_dir, Y, hand_dir, back)
        rel_hand = Q.mul(Q.conj(lower), hand_target)
        swing, twist = Q.swing_twist(rel_hand, rest_dir)
        twist = _clamp_angle(twist, np.radians(110))
        swing = _clamp_angle(swing, np.radians(75))
        conf = np.clip((np.minimum(vis[:, idx], vis[:, pinky]) - 0.3) / 0.4, 0.0, 1.0)
        ident = np.broadcast_to(Q.IDENTITY, twist.shape)
        twist = Q.slerp(ident, twist, conf)
        swing = Q.slerp(ident, swing, conf)
        lower_t = Q.mul(lower, twist)
        g[:, j(f"{side}UpperArm")] = upper
        g[:, j(f"{side}LowerArm")] = lower_t
        g[:, j(f"{side}Hand")] = Q.mul(lower_t, Q.mul(Q.conj(twist), Q.mul(swing, twist)))

    for side, hip, knee, ank, heel, toe in (
        ("left", L_HIP, L_KNEE, L_ANK, L_HEEL, L_TOE),
        ("right", R_HIP, R_KNEE, R_ANK, R_HEEL, R_TOE),
    ):
        upper, lower = _limb(hips, p[:, hip], p[:, knee], p[:, ank], -Y, -Z)
        side_axis = Q.rotate(lower, X)
        foot_target = frame_from(Z, X, p[:, toe] - p[:, heel], side_axis)
        rel_foot = _clamp_angle(Q.mul(Q.conj(lower), foot_target), np.radians(60))
        g[:, j(f"{side}UpperLeg")] = upper
        g[:, j(f"{side}LowerLeg")] = lower
        g[:, j(f"{side}Foot")] = Q.mul(lower, rel_foot)
        g[:, j(f"{side}Toes")] = g[:, j(f"{side}Foot")]

    return Q.make_continuous(Q.normalize(g), axis=0)
