"""Put a canonical Motion onto any humanoid glTF/VRM skeleton.

For a mapped bone ``b`` on target node ``n``::

    R_n(t) = B * G_b(t) * C_b * B^-1 * R_n(rest)

* ``G_b(t)``: the motion's world rotation of ``b`` away from the T-pose.
* ``B``: the target's body frame (its left, up and forward axes in model space),
  so rigs facing -Z (VRM 0.x), Z-up exports and scaled armatures all work.
* ``C_b``: rotates the target's rest bone direction onto the T-pose direction,
  which is what makes A-pose rigs and odd bind poses come out right.

Bones the motion does not drive (twist bones, extra spine joints, fingers,
hair) keep their rest local rotation and follow their parents. Locals are
taken against the parent's ANIMATED world rotation. Hips translation is scaled
by the ratio of leg lengths, then each rig is grounded and its planted feet
are locked (root path + two-bone IK) using that rig's own proportions.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..io.gltf import GLB, rotation_of, trs_matrix
from ..motion import quat as Q
from ..motion.clip import Motion
from ..motion.filters import gaussian, spans
from ..motion.skeleton import BONES, PRIMARY_CHILD, STANDARD, TIPS
from .humanoid import map_humanoid

# Joints whose height above the floor limits how low the body may go, with
# clearance as a fraction of leg length (after MOV2RIG's CLEARANCE table).
_CLEARANCE = {"leftLowerLeg": 0.07, "rightLowerLeg": 0.07, "hips": 0.12, "leftHand": 0.03,
              "rightHand": 0.03, "head": 0.1}
MAX_FOOT_PULL = 0.13  # fraction of leg length the IK may bend a leg away from the capture


@dataclass
class Rig:
    glb: GLB
    mapping: dict[str, int]
    map_source: str
    parents: list[int]
    rest_t: np.ndarray
    rest_r: np.ndarray
    rest_s: np.ndarray
    world: np.ndarray  # (N, 4, 4) rest world matrices
    body: np.ndarray  # quaternion: canonical axes -> model axes
    up: np.ndarray
    floor: float  # floor height along ``up`` in model space
    leg_length: float
    correction: dict[str, np.ndarray]
    foot_clear: dict[str, float]

    @classmethod
    def from_glb(cls, glb: GLB, mapping: dict[str, int] | None = None, source: str = "given") -> Rig:
        if mapping is None:
            mapping, source = map_humanoid(glb)
        n = len(glb.json.get("nodes", []))
        par = glb.parents()
        trs = [glb.local_trs(i) for i in range(n)]
        rest_t = np.array([t for t, _, _ in trs]).reshape(n, 3)
        rest_r = np.array([r for _, r, _ in trs]).reshape(n, 4)
        rest_s = np.array([s for _, _, s in trs]).reshape(n, 3)
        world = glb.world_matrices()
        pos = world[:, :3, 3]
        m = mapping

        def p(b: str) -> np.ndarray:
            return pos[m[b]]

        up = Q.normalize_vec(p("head") - p("hips"))
        left = p("leftUpperLeg") - p("rightUpperLeg")
        if np.linalg.norm(left) < 1e-6:
            left = p("leftUpperArm") - p("rightUpperArm")
        left = Q.normalize_vec(left - (left @ up) * up)
        fwd = np.cross(left, up)
        body = Q.from_matrix(np.stack([left, up, fwd], axis=-1))
        leg = 0.5 * sum(float(np.linalg.norm(p(f"{s}UpperLeg") - p(f"{s}LowerLeg")) + np.linalg.norm(p(f"{s}LowerLeg") - p(f"{s}Foot")))
                        for s in ("left", "right"))
        floor = _floor_height(glb, world, up, min(p("leftFoot") @ up, p("rightFoot") @ up) - 0.09 * leg)
        foot_clear: dict[str, float] = {}
        for s in ("left", "right"):
            foot_clear[f"{s}Foot"] = float(p(f"{s}Foot") @ up - floor)
            if f"{s}Toes" in m:
                foot_clear[f"{s}Toes"] = float(p(f"{s}Toes") @ up - floor)
        inv_b = Q.conj(body)
        correction: dict[str, np.ndarray] = {}
        for b in BONES:
            if b not in m or b == "root":
                continue
            d_tgt = _target_direction(b, m, pos, glb, par)
            d_src = STANDARD.direction(STANDARD.index(b))
            if d_tgt is None:
                # No measurable direction (an end bone with no children): continue the parent's correction.
                pj = STANDARD.parents[STANDARD.index(b)]
                while pj >= 0 and BONES[pj] not in correction:
                    pj = STANDARD.parents[pj]
                correction[b] = correction[BONES[pj]].copy() if pj >= 0 else Q.IDENTITY.copy()
            else:
                correction[b] = Q.shortest_arc(Q.rotate(inv_b, d_tgt), d_src)
        return cls(glb, dict(m), source, par, rest_t, rest_r, rest_s, world, body, up, floor, leg, correction, foot_clear)

    def hips_height(self) -> float:
        return float(self.world[self.mapping["hips"], :3, 3] @ self.up - self.floor)


def _target_direction(b: str, m: dict[str, int], pos: np.ndarray, glb: GLB, par: list[int]) -> np.ndarray | None:
    child = PRIMARY_CHILD.get(b)
    if child is None:
        kids = [k for k, pp in enumerate(STANDARD.parents) if pp == STANDARD.index(b)]
        child = BONES[kids[0]] if kids else None
    if b in ("leftFoot", "rightFoot"):
        child = b.replace("Foot", "Toes")
    a = pos[m[b]]
    if child is not None and child in m:
        d = pos[m[child]] - a
    elif b in TIPS or child is None or child not in m:
        # Use the furthest descendant joint (e.g. HeadTop_End, finger tips, toe end).
        nodes = glb.json["nodes"]
        stack = list(nodes[m[b]].get("children", []))
        best, far = None, 0.0
        while stack:
            k = stack.pop()
            dist = float(np.linalg.norm(pos[k] - a))
            if dist > far:
                best, far = k, dist
            stack.extend(nodes[k].get("children", []))
        if best is None or far < 1e-6:
            return None
        d = pos[best] - a
    n = np.linalg.norm(d)
    return d / n if n > 1e-9 else None


def _floor_height(glb: GLB, world: np.ndarray, up: np.ndarray, fallback: float) -> float:
    """Lowest point of the skinned meshes along ``up`` (from POSITION min/max), else ``fallback``."""
    lows = []
    nodes = glb.json.get("nodes", [])
    meshes = glb.json.get("meshes", [])
    accs = glb.json.get("accessors", [])
    skins = glb.json.get("skins", [])
    for i, n in enumerate(nodes):
        if "mesh" not in n or not (0 <= n["mesh"] < len(meshes)):
            continue
        # Skinned meshes are posed by their joints; their vertices are in the skeleton's bind space,
        # which for almost all exporters equals the scene's rest space.
        mat = world[i] if "skin" not in n else _skin_space(glb, skins, n["skin"], world)
        for prim in meshes[n["mesh"]].get("primitives", []):
            pa = prim.get("attributes", {}).get("POSITION")
            if pa is None or not (0 <= pa < len(accs)) or "min" not in accs[pa]:
                continue
            lo, hi = np.array(accs[pa]["min"]), np.array(accs[pa]["max"])
            corners = np.array([[x, y, z, 1.0] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])])
            lows.append(float(((corners @ mat.T)[:, :3] @ up).min()))
    return min(lows) if lows else fallback


def _skin_space(glb: GLB, skins: list, si: int, world: np.ndarray) -> np.ndarray:
    try:
        skin = skins[si]
        j0 = skin["joints"][0]
        ibm = glb.read_accessor(skin["inverseBindMatrices"])[0].reshape(4, 4).T if "inverseBindMatrices" in skin else np.eye(4)
        return world[j0] @ ibm
    except (KeyError, IndexError, ValueError):
        return np.eye(4)


@dataclass
class Posed:
    """A motion on a rig: per-node animated locals plus the hips translation."""

    rig: Rig
    fps: float
    local: dict[int, np.ndarray]  # node -> (T, 4) local rotation (only animated nodes)
    hips_t: np.ndarray  # (T, 3) local translation of the hips node
    report: dict


def _order(par: list[int], keep: set[int]) -> list[int]:
    depth = {}

    def d(i: int) -> int:
        if i not in depth:
            depth[i] = 0 if par[i] < 0 else d(par[i]) + 1
        return depth[i]

    return sorted(keep, key=d)


def _closure(par: list[int], nodes: list[int]) -> set[int]:
    keep: set[int] = set()
    for n in nodes:
        k = n
        while k >= 0 and k not in keep:
            keep.add(k)
            k = par[k]
    return keep


class _Pose:
    """World rotations and FK positions for the nodes that matter, over all frames."""

    def __init__(self, rig: Rig, t_count: int):
        self.rig = rig
        self.T = t_count
        self.nodes = _order(rig.parents, _closure(rig.parents, list(rig.mapping.values())))
        self.W = {n: np.tile(rotation_of(rig.world[n]), (t_count, 1)) for n in self.nodes}
        self.animated: set[int] = set()
        self.hips_world = np.tile(rig.world[rig.mapping["hips"], :3, 3], (t_count, 1))

    def local(self, n: int) -> np.ndarray:
        p = self.rig.parents[n]
        if p < 0:
            return self.W[n]
        return Q.normalize(Q.mul(Q.conj(self.W[p]), self.W[n]))

    def propagate(self) -> None:
        """Recompute world rotations of non-animated nodes from their parents."""
        for n in self.nodes:
            p = self.rig.parents[n]
            if n in self.animated or p < 0:
                continue
            self.W[n] = Q.mul(self.W[p], np.broadcast_to(self.rig.rest_r[n], (self.T, 4)))

    def positions(self, which: list[int]) -> dict[int, np.ndarray]:
        """World positions (T, 3) of ``which`` (must be in self.nodes)."""
        rig = self.rig
        hips = rig.mapping["hips"]
        mats: dict[int, np.ndarray] = {}
        for n in self.nodes:
            p = rig.parents[n]
            loc_r = self.local(n) if n in self.animated or p < 0 else np.broadcast_to(rig.rest_r[n], (self.T, 4))
            rm = Q.to_matrix(loc_r) * rig.rest_s[n][None, None, :]
            m = np.tile(np.eye(4), (self.T, 1, 1))
            m[:, :3, :3] = rm
            m[:, :3, 3] = rig.rest_t[n]
            if p < 0:
                mats[n] = m
            else:
                mats[n] = mats[p] @ m
            if n == hips:
                mats[n][:, :3, 3] = self.hips_world
        return {n: mats[n][:, :3, 3] for n in which}

    def set_local(self, local: dict[int, np.ndarray], hips_t: np.ndarray) -> None:
        """Take the pose back from the animated locals and the hips node's local translation."""
        rig = self.rig
        self.animated = set(local)
        for n in self.nodes:
            p = rig.parents[n]
            loc = local[n] if n in local else np.broadcast_to(rig.rest_r[n], (self.T, 4))
            self.W[n] = loc if p < 0 else Q.normalize(Q.mul(self.W[p], loc))
        p = rig.parents[rig.mapping["hips"]]
        self.hips_world = hips_t.copy() if p < 0 else hips_t @ rig.world[p][:3, :3].T + rig.world[p][:3, 3]

    def hips_local_translation(self) -> np.ndarray:
        rig = self.rig
        hips = rig.mapping["hips"]
        p = rig.parents[hips]
        if p < 0:
            return self.hips_world.copy()
        if p in self.animated:
            raise ValueError("hips parent is animated")
        inv = np.linalg.inv(rig.world[p])
        hw = np.concatenate([self.hips_world, np.ones((self.T, 1))], axis=1)
        return (hw @ inv.T)[:, :3]


def retarget(motion: Motion, rig: Rig, *, root_motion: bool = True, foot_lock: bool = True) -> Posed:
    """Pose ``motion`` on ``rig``. Without ``root_motion`` the hips are tied to where they start, and only planted
    feet move them off it."""
    t_count = motion.frames
    pose = _Pose(rig, t_count)
    b = rig.body
    b_inv = Q.conj(b)
    for name in BONES:
        if name not in rig.mapping or name == "root":
            continue
        n = rig.mapping[name]
        g = motion.rot[:, STANDARD.index(name)]
        rest = rotation_of(rig.world[n])
        w = Q.mul(Q.mul(Q.mul(b, g), Q.mul(rig.correction[name], b_inv)), rest)
        pose.W[n] = Q.normalize(w)
        pose.animated.add(n)
    # Unmapped nodes above or between mapped bones follow their parents; mapped bones keep their worlds.
    pose.propagate()

    # Hips path: performer metres -> rig units via leg-length ratio, placed on the rig's floor.
    scale = rig.leg_length / max(motion.leg_length, 1e-6)
    hips_rest = rig.world[rig.mapping["hips"], :3, 3]
    floor_pt = hips_rest - rig.up * (hips_rest @ rig.up - rig.floor)
    path = motion.hips.copy()
    if not root_motion:
        path[:, 0] = path[0, 0]
        path[:, 2] = path[0, 2]
    pose.hips_world = floor_pt + Q.rotate(np.broadcast_to(b, (t_count, 4)), path * scale)
    report = {"scale": round(float(scale), 4), "foot_lock": False}
    looped = bool(motion.meta.get("loop")) and t_count > 2
    if looped:  # the cycle as solved, before grounding and foot lock (which do not know the clip wraps around)
        base_local = {n: pose.local(n) for n in pose.animated}
        base_hips = pose.hips_local_translation()
    if foot_lock:
        report.update(_ground_and_lock(pose, motion))
    local = {n: pose.local(n) for n in sorted(pose.animated)}
    hips_t = pose.hips_local_translation()
    if looped:
        _close_cycle(local, hips_t, base_local, base_hips)
    local = {n: Q.make_continuous(q) for n, q in local.items()}
    if foot_lock:  # measured on the finished clip
        pose.set_local(local, hips_t)
        slip = foot_slip(pose, [motion.contacts[:, 0], motion.contacts[:, 1]], motion.fps)
        report["foot_slip_mm_s"] = round(slip * 1000 / max(scale, 1e-6), 1)
    return Posed(rig, motion.fps, local, hips_t, report)


def _close_cycle(local: dict[int, np.ndarray], hips_t: np.ndarray, base_local: dict[int, np.ndarray],
                 base_hips: np.ndarray) -> None:
    """Make a loop's last key relate to its first exactly as it did before grounding and foot lock.

    Grounding, the anchored root path and the leg IK work on the clip as a straight line, so they leave the closing
    key a little off the first (0.2 degrees and 2.8 cm on a walk). The change they made at the last frame is eased
    toward the change they made at the first, linearly over the clip, so an in-place loop's last key equals its first
    and a root-motion loop's last key is its first plus one cycle of travel, as make_loop wrote them."""
    t_count = hips_t.shape[0]
    w = np.linspace(0.0, 1.0, t_count)
    for n, q in local.items():
        r = Q.mul(q, Q.conj(base_local[n]))  # what the lock did to this joint, per frame
        corr = Q.mul(r[0], Q.conj(r[-1]))
        step = Q.exp(Q.log(corr)[None, :] * w[:, None])
        local[n] = Q.normalize(Q.mul(step, q))
    shift = (hips_t[0] - base_hips[0]) - (hips_t[-1] - base_hips[-1])
    hips_t += w[:, None] * shift[None, :]


def _anchored_path(path: np.ndarray, feet: list[np.ndarray], planted: list[np.ndarray], fps: float) -> np.ndarray:
    """Root path that follows ``path`` but keeps planted feet still (tridiagonal least squares).

    Port of ``anchoredPath`` from three.ws src/group-mocap/solver.js (MOV2RIG-derived, MIT).
    """
    n = len(path)
    hold = 500.0 * (fps / 30.0) ** 2
    follow = 6.0 * (fps / 30.0) ** 2
    diag = np.ones(n)
    off = np.zeros(n)
    rhs = path.astype(np.float64).copy()
    for t in range(n - 1):
        wants = [(follow, path[t + 1] - path[t])]
        for f in range(len(feet)):
            if planted[f][t] and planted[f][t + 1]:
                wants.append((hold, feet[f][t] - feet[f][t + 1]))
        for w, d in wants:
            diag[t] += w
            diag[t + 1] += w
            off[t] -= w
            rhs[t] -= w * d
            rhs[t + 1] += w * d
    for t in range(1, n):
        m = off[t - 1] / diag[t - 1]
        diag[t] -= m * off[t - 1]
        rhs[t] -= m * rhs[t - 1]
    out = np.zeros(n)
    for t in range(n - 1, -1, -1):
        out[t] = (rhs[t] - (off[t] * out[t + 1] if t + 1 < n else 0.0)) / diag[t]
    return out


def _ground_and_lock(pose: _Pose, motion: Motion) -> dict:
    rig = pose.rig
    m = rig.mapping
    up = rig.up
    fps = motion.fps
    t_count = pose.T
    feet = [m["leftFoot"], m["rightFoot"]]
    toes = [m.get("leftToes"), m.get("rightToes")]
    watch = feet + [t for t in toes if t is not None] + [m[b] for b in _CLEARANCE if b in m]
    pos = pose.positions(watch)
    hw = pose.hips_world
    rel = {n: pos[n] - hw for n in watch}

    # 1. Vertical: rest the lowest clearance-adjusted joint on the floor; keep jumps.
    lows = []
    for s, f in zip(("left", "right"), feet, strict=True):
        lows.append(rel[f] @ up - rig.foot_clear[f"{s}Foot"])
        if m.get(f"{s}Toes") is not None:
            lows.append(rel[m[f"{s}Toes"]] @ up - rig.foot_clear[f"{s}Toes"])
    for b, c in _CLEARANCE.items():
        if b in m:
            lows.append(rel[m[b]] @ up - c * rig.leg_length)
    lowest = np.min(np.stack(lows, axis=1), axis=1)  # relative to hips
    height = -lowest  # hips height above floor that rests the body on it
    air = motion.airborne.copy()
    if air.any() and (~air).any():
        idx = np.flatnonzero(~air)
        base = np.interp(np.arange(t_count), idx, height[idx])
        captured = (hw - hw[0]) @ up
        lift = captured - np.interp(np.arange(t_count), idx, captured[idx])
        height = np.where(air, base + np.maximum(lift, 0.0), height)
    height = gaussian(height, 0.035 * fps)
    floor_pt = rig.floor * up
    horiz = hw - np.outer(hw @ up, up)
    hw = horiz + floor_pt + np.outer(height, up)

    # 2. Horizontal: anchored root path keeps planted feet from sliding.
    planted = [motion.contacts[:, 0], motion.contacts[:, 1]]
    axes = [Q.rotate(rig.body, np.array([1.0, 0.0, 0.0])), Q.rotate(rig.body, np.array([0.0, 0.0, 1.0]))]
    new = hw.copy()
    for ax in axes:
        comp = hw @ ax
        foot_comp = [rel[f] @ ax for f in feet]
        solved = _anchored_path(comp, foot_comp, planted, fps)
        new += np.outer(solved - comp, ax)
    pose.hips_world = new

    # 3. IK: pull each planted ankle onto one spot for the contact, easing in and out.
    pos = pose.positions(feet)
    ease = max(1.0, 0.09 * fps)
    max_pull = MAX_FOOT_PULL * rig.leg_length
    pinned = 0
    for s, f in zip(("left", "right"), feet, strict=True):
        side_planted = planted[0 if s == "left" else 1]
        for a, bnd in spans(side_planted):
            seg = pos[f][a:bnd + 1]
            spot = np.median(seg, axis=0)
            for t in range(a, bnd + 1):
                w = min(1.0, (t - a + 1) / ease, (bnd - t + 1) / ease)
                pull = (spot - seg[t - a]) * w
                size = float(np.linalg.norm(pull))
                if size > max_pull:
                    pull *= max_pull / size
                goal = seg[t - a] + pull
                if size > 1e-5:
                    _two_bone_ik(pose, s, t, goal)
                    pinned += 1
    return {"foot_lock": True, "ik_frames": pinned}


def _two_bone_ik(pose: _Pose, side: str, t: int, goal: np.ndarray) -> None:
    rig = pose.rig
    m = rig.mapping
    thigh, shin, foot = m[f"{side}UpperLeg"], m[f"{side}LowerLeg"], m[f"{side}Foot"]
    # Positions at frame t (FK over the single frame).
    sub = _Pose.__new__(_Pose)
    sub.rig, sub.T, sub.nodes, sub.animated = rig, 1, pose.nodes, pose.animated
    sub.W = {n: pose.W[n][t:t + 1] for n in pose.nodes}
    sub.hips_world = pose.hips_world[t:t + 1]
    p = sub.positions([thigh, shin, foot])
    hip, knee, ankle = p[thigh][0], p[shin][0], p[foot][0]
    upper = np.linalg.norm(knee - hip)
    lower = np.linalg.norm(ankle - knee)
    reach = goal - hip
    d = float(np.clip(np.linalg.norm(reach), abs(upper - lower) + 1e-3, (upper + lower) * 0.9995))
    direction = reach / max(np.linalg.norm(reach), 1e-9)
    pole = (knee - hip) - direction * float((knee - hip) @ direction)
    if np.linalg.norm(pole) < 1e-5:
        fwd = Q.rotate(pose.W[m["hips"]][t], Q.rotate(Q.conj(rotation_of(rig.world[m["hips"]])), Q.rotate(rig.body, np.array([0, 0, 1.0]))))
        pole = fwd - direction * float(fwd @ direction)
    pole = pole / max(np.linalg.norm(pole), 1e-9)
    along = (upper * upper - lower * lower + d * d) / (2 * d)
    bend = np.sqrt(max(0.0, upper * upper - along * along))
    new_knee = hip + direction * along + pole * bend
    goal_c = hip + direction * d
    r1 = Q.shortest_arc(knee - hip, new_knee - hip)
    r2 = Q.shortest_arc(Q.rotate(r1, ankle - knee), goal_c - new_knee)
    foot_world = pose.W[foot][t].copy()
    pose.W[thigh][t] = Q.normalize(Q.mul(r1, pose.W[thigh][t]))
    pose.W[shin][t] = Q.normalize(Q.mul(r2, Q.mul(r1, pose.W[shin][t])))
    pose.W[foot][t] = foot_world  # the planted foot keeps its orientation
    # nodes between thigh/shin/foot that are not animated must follow
    for n in pose.nodes:
        if n not in pose.animated and rig.parents[n] in (thigh, shin):
            pose.W[n][t] = Q.mul(pose.W[rig.parents[n]][t], rig.rest_r[n])


def foot_slip(pose: _Pose, planted: list[np.ndarray], fps: float) -> float:
    """Mean horizontal speed of planted ankles, in rig units per second."""
    m = pose.rig.mapping
    feet = [m["leftFoot"], m["rightFoot"]]
    pos = pose.positions(feet)
    up = pose.rig.up
    total, count = 0.0, 0
    for f, pl in zip(feet, planted, strict=True):
        both = pl[:-1] & pl[1:]
        if not both.any():
            continue
        d = np.diff(pos[f], axis=0)
        d = d - np.outer(d @ up, up)
        total += float(np.linalg.norm(d[both], axis=1).sum())
        count += int(both.sum())
    return total * fps / count if count else 0.0


def write_animation(posed: Posed, glb: GLB, name: str) -> GLB:
    """Return a copy of ``glb`` with ``posed`` added as its first animation.

    Animations the model already has (a user's own idle, walk, wave...) are kept after it, so a retargeted avatar
    is the user's model with the clip added. If ``name`` is taken, the new clip gets a numbered name."""
    import copy

    from ..io.gltf import add_animation, strip_for_output

    g = GLB(copy.deepcopy(glb.json), bytearray(glb.bin))
    times = np.arange(posed.hips_t.shape[0]) / posed.fps
    hips = posed.rig.mapping["hips"]
    anims = g.json.get("animations")
    taken = {a.get("name") for a in anims} if isinstance(anims, list) else set()
    unique, k = name, 2
    while unique in taken:
        unique, k = f"{name}_{k}", k + 1
    idx = add_animation(g, unique, times, posed.local, {hips: posed.hips_t}, replace=not isinstance(anims, list))
    g.json["animations"].insert(0, g.json["animations"].pop(idx))  # players and the preview page show the first
    strip_for_output(g)
    return g


def rest_matrix(rig: Rig, n: int) -> np.ndarray:
    return trs_matrix(rig.rest_t[n], rig.rest_r[n], rig.rest_s[n])
