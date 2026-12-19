"""Vectorized quaternion and rotation helpers.

Quaternions are stored as ``[..., 4]`` arrays in glTF order ``(x, y, z, w)``.
Every function broadcasts over leading axes, so one call handles a single
rotation, a frame of bones, or a whole clip.
"""

from __future__ import annotations

import numpy as np

EPS = 1e-9
IDENTITY = np.array([0.0, 0.0, 0.0, 1.0])


def normalize_vec(v: np.ndarray) -> np.ndarray:
    v = np.asarray(v, dtype=np.float64)
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return np.where(n > EPS, v / np.maximum(n, EPS), 0.0)


def normalize(q: np.ndarray) -> np.ndarray:
    q = np.asarray(q, dtype=np.float64)
    n = np.linalg.norm(q, axis=-1, keepdims=True)
    ident = np.broadcast_to(IDENTITY, q.shape)
    return np.where(n > EPS, q / np.maximum(n, EPS), ident)


def mul(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Hamilton product ``a * b`` (apply ``b`` first, then ``a``)."""
    a = np.asarray(a, dtype=np.float64)
    b = np.asarray(b, dtype=np.float64)
    ax, ay, az, aw = np.moveaxis(a, -1, 0)
    bx, by, bz, bw = np.moveaxis(b, -1, 0)
    return np.stack(
        [
            aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz,
        ],
        axis=-1,
    )


def conj(q: np.ndarray) -> np.ndarray:
    q = np.asarray(q, dtype=np.float64)
    return q * np.array([-1.0, -1.0, -1.0, 1.0])


def rotate(q: np.ndarray, v: np.ndarray) -> np.ndarray:
    """Rotate vectors ``v[..., 3]`` by unit quaternions ``q[..., 4]``."""
    q = np.asarray(q, dtype=np.float64)
    v = np.asarray(v, dtype=np.float64)
    u = q[..., :3]
    w = q[..., 3:4]
    t = 2.0 * np.cross(u, v)
    return v + w * t + np.cross(u, t)


def from_axis_angle(axis: np.ndarray, angle: np.ndarray | float) -> np.ndarray:
    axis = normalize_vec(axis)
    angle = np.asarray(angle, dtype=np.float64)[..., None]
    return np.concatenate([axis * np.sin(angle / 2.0), np.cos(angle / 2.0)], axis=-1)


def to_matrix(q: np.ndarray) -> np.ndarray:
    q = normalize(q)
    x, y, z, w = np.moveaxis(q, -1, 0)
    m = np.empty(q.shape[:-1] + (3, 3))
    m[..., 0, 0] = 1 - 2 * (y * y + z * z)
    m[..., 0, 1] = 2 * (x * y - z * w)
    m[..., 0, 2] = 2 * (x * z + y * w)
    m[..., 1, 0] = 2 * (x * y + z * w)
    m[..., 1, 1] = 1 - 2 * (x * x + z * z)
    m[..., 1, 2] = 2 * (y * z - x * w)
    m[..., 2, 0] = 2 * (x * z - y * w)
    m[..., 2, 1] = 2 * (y * z + x * w)
    m[..., 2, 2] = 1 - 2 * (x * x + y * y)
    return m


def from_matrix(m: np.ndarray) -> np.ndarray:
    """Rotation matrices ``[..., 3, 3]`` to quaternions (Shepperd's method)."""
    m = np.asarray(m, dtype=np.float64)
    shape = m.shape[:-2]
    m = m.reshape(-1, 3, 3)
    out = np.empty((m.shape[0], 4))
    tr = m[:, 0, 0] + m[:, 1, 1] + m[:, 2, 2]
    diag = np.stack([m[:, 0, 0], m[:, 1, 1], m[:, 2, 2]], axis=-1)
    case = np.where(tr > 0, 3, np.argmax(diag, axis=-1))
    for c in range(4):
        idx = case == c
        if not idx.any():
            continue
        r = m[idx]
        if c == 3:
            s = np.sqrt(np.maximum(tr[idx] + 1.0, EPS)) * 2.0
            out[idx] = np.stack(
                [(r[:, 2, 1] - r[:, 1, 2]) / s, (r[:, 0, 2] - r[:, 2, 0]) / s, (r[:, 1, 0] - r[:, 0, 1]) / s, 0.25 * s],
                axis=-1,
            )
        elif c == 0:
            s = np.sqrt(np.maximum(1.0 + r[:, 0, 0] - r[:, 1, 1] - r[:, 2, 2], EPS)) * 2.0
            out[idx] = np.stack(
                [0.25 * s, (r[:, 0, 1] + r[:, 1, 0]) / s, (r[:, 0, 2] + r[:, 2, 0]) / s, (r[:, 2, 1] - r[:, 1, 2]) / s],
                axis=-1,
            )
        elif c == 1:
            s = np.sqrt(np.maximum(1.0 + r[:, 1, 1] - r[:, 0, 0] - r[:, 2, 2], EPS)) * 2.0
            out[idx] = np.stack(
                [(r[:, 0, 1] + r[:, 1, 0]) / s, 0.25 * s, (r[:, 1, 2] + r[:, 2, 1]) / s, (r[:, 0, 2] - r[:, 2, 0]) / s],
                axis=-1,
            )
        else:
            s = np.sqrt(np.maximum(1.0 + r[:, 2, 2] - r[:, 0, 0] - r[:, 1, 1], EPS)) * 2.0
            out[idx] = np.stack(
                [(r[:, 0, 2] + r[:, 2, 0]) / s, (r[:, 1, 2] + r[:, 2, 1]) / s, 0.25 * s, (r[:, 1, 0] - r[:, 0, 1]) / s],
                axis=-1,
            )
    return normalize(out.reshape(shape + (4,)))


def shortest_arc(frm: np.ndarray, to: np.ndarray) -> np.ndarray:
    """Smallest rotation carrying unit vector ``frm`` onto unit vector ``to``."""
    frm = normalize_vec(frm)
    to = normalize_vec(to)
    frm, to = np.broadcast_arrays(frm, to)
    d = np.sum(frm * to, axis=-1)
    axis = np.cross(frm, to)
    q = np.concatenate([axis, (1.0 + d)[..., None]], axis=-1)
    # Opposite vectors: rotate 180 degrees about any axis perpendicular to frm.
    opp = d < -1.0 + 1e-9
    if np.any(opp):
        f = frm[opp]
        alt = np.cross(f, np.array([1.0, 0.0, 0.0]))
        weak = np.linalg.norm(alt, axis=-1) < 1e-6
        alt[weak] = np.cross(f[weak], np.array([0.0, 1.0, 0.0]))
        q[opp] = np.concatenate([normalize_vec(alt), np.zeros((alt.shape[0], 1))], axis=-1)
    return normalize(q)


def basis(x_axis: np.ndarray, y_hint: np.ndarray) -> np.ndarray:
    """Rotation whose X axis is ``x_axis`` and whose Y axis is as close as possible to ``y_hint``."""
    x = normalize_vec(x_axis)
    z = normalize_vec(np.cross(x, normalize_vec(y_hint)))
    y = np.cross(z, x)
    m = np.stack([x, y, z], axis=-1)
    return from_matrix(m)


def basis_yz(y_axis: np.ndarray, z_hint: np.ndarray) -> np.ndarray:
    """Rotation whose Y axis is ``y_axis`` and whose Z axis is as close as possible to ``z_hint``."""
    y = normalize_vec(y_axis)
    x = normalize_vec(np.cross(y, normalize_vec(z_hint)))
    z = np.cross(x, y)
    return from_matrix(np.stack([x, y, z], axis=-1))


def dot(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    return np.sum(np.asarray(a) * np.asarray(b), axis=-1)


def angle_between(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Rotation angle in radians between two unit quaternions."""
    d = np.clip(np.abs(dot(normalize(a), normalize(b))), 0.0, 1.0)
    return 2.0 * np.arccos(d)


def slerp(a: np.ndarray, b: np.ndarray, t: np.ndarray | float) -> np.ndarray:
    a = normalize(a)
    b = normalize(b)
    t = np.asarray(t, dtype=np.float64)
    d = dot(a, b)
    b = np.where((d < 0)[..., None], -b, b)
    d = np.abs(d)
    lin = d > 0.9995
    theta = np.arccos(np.clip(d, -1.0, 1.0))
    s = np.sin(theta)
    s = np.where(s < EPS, 1.0, s)
    wa = np.where(lin, 1.0 - t, np.sin((1.0 - t) * theta) / s)
    wb = np.where(lin, t, np.sin(t * theta) / s)
    return normalize(wa[..., None] * a + wb[..., None] * b)


def make_continuous(q: np.ndarray, axis: int = 0) -> np.ndarray:
    """Flip signs along ``axis`` so consecutive quaternions stay in one hemisphere."""
    q = np.moveaxis(np.array(q, dtype=np.float64), axis, 0)
    for t in range(1, q.shape[0]):
        flip = dot(q[t - 1], q[t]) < 0
        q[t] = np.where(flip[..., None], -q[t], q[t])
    return np.moveaxis(q, 0, axis)


def swing_twist(q: np.ndarray, axis: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Split ``q`` into ``swing * twist`` where ``twist`` rotates about ``axis``."""
    q = normalize(q)
    axis = normalize_vec(axis)
    proj = dot(q[..., :3], axis)[..., None] * axis
    twist = np.concatenate([proj, q[..., 3:4]], axis=-1)
    tn = np.linalg.norm(twist, axis=-1, keepdims=True)
    twist = np.where(tn > EPS, twist / np.maximum(tn, EPS), np.broadcast_to(IDENTITY, twist.shape))
    swing = mul(q, conj(twist))
    return normalize(swing), twist


def twist_angle(twist: np.ndarray, axis: np.ndarray) -> np.ndarray:
    """Signed angle of a pure twist quaternion about ``axis``."""
    s = dot(twist[..., :3], normalize_vec(axis))
    return 2.0 * np.arctan2(s, twist[..., 3])


def log(q: np.ndarray) -> np.ndarray:
    """Rotation vector (axis * angle) of unit quaternions, shortest path."""
    q = normalize(q)
    q = np.where((q[..., 3] < 0)[..., None], -q, q)
    v = q[..., :3]
    s = np.linalg.norm(v, axis=-1)
    ang = 2.0 * np.arctan2(s, q[..., 3])
    scale = np.where(s > EPS, ang / np.maximum(s, EPS), 2.0)
    return v * scale[..., None]


def exp(r: np.ndarray) -> np.ndarray:
    r = np.asarray(r, dtype=np.float64)
    ang = np.linalg.norm(r, axis=-1)
    half = ang / 2.0
    k = np.where(ang > EPS, np.sin(half) / np.maximum(ang, EPS), 0.5)
    return normalize(np.concatenate([r * k[..., None], np.cos(half)[..., None]], axis=-1))


# --- Euler angles (BVH) ----------------------------------------------------

_AXES = {"X": np.array([1.0, 0.0, 0.0]), "Y": np.array([0.0, 1.0, 0.0]), "Z": np.array([0.0, 0.0, 1.0])}


def from_euler(order: str, angles_deg: np.ndarray) -> np.ndarray:
    """Intrinsic Euler angles in channel ``order`` (e.g. ``"ZXY"``), as BVH defines them.

    The rotation is ``R = R[order[0]] * R[order[1]] * R[order[2]]``.
    """
    a = np.radians(np.asarray(angles_deg, dtype=np.float64))
    q = np.broadcast_to(IDENTITY, a.shape[:-1] + (4,)).copy()
    for i, ch in enumerate(order):
        q = mul(q, from_axis_angle(np.broadcast_to(_AXES[ch], a.shape[:-1] + (3,)), a[..., i]))
    return q


def to_euler_zxy(q: np.ndarray) -> np.ndarray:
    """Quaternions to intrinsic ZXY Euler angles in degrees (``R = Rz * Rx * Ry``)."""
    m = to_matrix(q)
    # R = Rz Rx Ry  ->  m[2,1] = sin(x)
    sx = np.clip(m[..., 2, 1], -1.0, 1.0)
    x = np.arcsin(sx)
    cx = np.cos(x)
    ok = np.abs(cx) > 1e-6
    z = np.where(ok, np.arctan2(-m[..., 0, 1], m[..., 1, 1]), np.arctan2(m[..., 1, 0], m[..., 0, 0]))
    y = np.where(ok, np.arctan2(-m[..., 2, 0], m[..., 2, 2]), 0.0)
    return np.degrees(np.stack([z, x, y], axis=-1))


def unwrap_degrees(a: np.ndarray, axis: int = 0) -> np.ndarray:
    return np.degrees(np.unwrap(np.radians(a), axis=axis))
