"""Build the bundled characters (and the bare standard skeleton) as GLB files.

The characters are generated here from simple primitives, so they are our own
work and are released under CC0 (see NOTICE). They are deliberately different:

* **Mannequin**: standard proportions, T-pose bind, VRM bone names, smooth
  capsule limbs with soft joints. Matches the standard rig 1:1.
* **Blocky**: a stylized robot with long arms, short legs and a big head, an
  A-pose bind (arms 40 degrees down), Mixamo-style bone names, and the
  "Armature rotated 90 degrees and scaled 0.01" layout that FBX-to-glTF
  conversions produce. It exercises every retargeting correction.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from ..io.gltf import GLB
from ..motion import quat as Q
from ..motion.skeleton import STANDARD, TIPS, Skeleton, forward_kinematics

MIXAMO = {
    "root": "Root", "hips": "mixamorig:Hips", "spine": "mixamorig:Spine", "chest": "mixamorig:Spine1",
    "upperChest": "mixamorig:Spine2", "neck": "mixamorig:Neck", "head": "mixamorig:Head",
    "leftShoulder": "mixamorig:LeftShoulder", "leftUpperArm": "mixamorig:LeftArm",
    "leftLowerArm": "mixamorig:LeftForeArm", "leftHand": "mixamorig:LeftHand",
    "rightShoulder": "mixamorig:RightShoulder", "rightUpperArm": "mixamorig:RightArm",
    "rightLowerArm": "mixamorig:RightForeArm", "rightHand": "mixamorig:RightHand",
    "leftUpperLeg": "mixamorig:LeftUpLeg", "leftLowerLeg": "mixamorig:LeftLeg", "leftFoot": "mixamorig:LeftFoot",
    "leftToes": "mixamorig:LeftToeBase", "rightUpperLeg": "mixamorig:RightUpLeg", "rightLowerLeg": "mixamorig:RightLeg",
    "rightFoot": "mixamorig:RightFoot", "rightToes": "mixamorig:RightToeBase",
}


@dataclass
class CharacterSpec:
    key: str
    title: str
    names: dict[str, str] = field(default_factory=dict)  # standard bone -> node name
    scale: dict[str, float] = field(default_factory=dict)  # per-region length multipliers
    rest_rot: dict[str, tuple[tuple[float, float, float], float]] = field(default_factory=dict)  # bone -> (axis, deg)
    style: str = "smooth"  # smooth | blocky
    colors: dict[str, tuple[float, float, float]] = field(default_factory=dict)
    armature_zup_cm: bool = False
    head_radius: float = 0.11


MANNEQUIN = CharacterSpec(
    key="mannequin", title="Mannequin", style="smooth",
    colors={"body": (0.80, 0.78, 0.74), "joint": (0.36, 0.40, 0.46), "accent": (0.95, 0.45, 0.20)},
)

BLOCKY = CharacterSpec(
    key="blocky", title="Blocky", names=MIXAMO, style="blocky",
    scale={"leg": 0.82, "arm": 1.12, "torso": 1.05, "neck": 0.8},
    rest_rot={"leftUpperArm": ((0, 0, 1), -40.0), "rightUpperArm": ((0, 0, 1), 40.0)},
    colors={"body": (0.20, 0.55, 0.85), "joint": (0.15, 0.17, 0.22), "accent": (1.0, 0.80, 0.15)},
    armature_zup_cm=True, head_radius=0.15,
)

CHARACTERS = {c.key: c for c in (MANNEQUIN, BLOCKY)}

# The animation-only file: the standard skeleton with a tiny bone-proxy mesh, so importers
# (Blender, Godot, Unity glTFast, Unreal) build an armature from its skin.
SKELETON = CharacterSpec(key="skeleton", title="Skeleton", style="bones",
                         colors={"body": (0.55, 0.60, 0.68), "joint": (0.55, 0.60, 0.68), "accent": (0.55, 0.60, 0.68)})

_REGION = {
    "leftUpperLeg": "leg", "leftLowerLeg": "leg", "rightUpperLeg": "leg", "rightLowerLeg": "leg",
    "leftFoot": "foot", "rightFoot": "foot", "leftToes": "foot", "rightToes": "foot",
    "leftUpperArm": "arm", "leftLowerArm": "arm", "rightUpperArm": "arm", "rightLowerArm": "arm",
    "spine": "torso", "chest": "torso", "upperChest": "torso", "neck": "neck", "head": "neck",
    "leftShoulder": "torso", "rightShoulder": "torso", "hips": "leg",
}


def spec_skeleton(spec: CharacterSpec) -> tuple[Skeleton, np.ndarray, np.ndarray]:
    """Skeleton with this character's proportions, plus rest local rotations and FK world positions."""
    off = STANDARD.rest_offset.copy()
    for j, name in enumerate(STANDARD.names):
        off[j] *= spec.scale.get(_REGION.get(name, ""), 1.0)
    # Keep feet on the floor: hips height = leg chain length.
    sk = Skeleton(STANDARD.names, STANDARD.parents, np.zeros_like(off), off)
    loc = np.tile(Q.IDENTITY, (len(sk.names), 1))
    for b, (axis, deg) in spec.rest_rot.items():
        loc[sk.index(b)] = Q.from_axis_angle(np.array(axis, float), np.radians(deg))
    _, wp = forward_kinematics(sk, loc[None], np.zeros((1, 3)))
    lowest = min(wp[0, sk.index("leftToes"), 1], wp[0, sk.index("leftFoot"), 1] - 0.08 * spec.scale.get("leg", 1.0))
    off[sk.index("hips")][1] -= lowest - 0.02 * spec.scale.get("leg", 1.0)
    sk = Skeleton(STANDARD.names, STANDARD.parents, np.zeros_like(off), off)
    wr, wp = forward_kinematics(sk, loc[None], np.zeros((1, 3)))
    sk = Skeleton(STANDARD.names, STANDARD.parents, wp[0], off)
    return sk, loc, wr[0]


# --- primitives -------------------------------------------------------------

def _frame(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    d = b - a
    y = d / max(np.linalg.norm(d), 1e-9)
    ref = np.array([0.0, 0.0, 1.0]) if abs(y[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
    x = np.cross(y, ref)
    x /= np.linalg.norm(x)
    z = np.cross(x, y)
    return np.stack([x, y, z], axis=-1)


def capsule(a: np.ndarray, b: np.ndarray, r0: float, r1: float, seg: int = 14, rings: int = 5):
    m = _frame(a, b)
    length = float(np.linalg.norm(b - a))
    verts: list[np.ndarray] = []
    norms: list[np.ndarray] = []
    t_along: list[float] = []
    rows: list[tuple[float, float, float, float]] = []
    # bottom hemisphere, cylinder, top hemisphere as rings along the axis
    for k in range(rings, 0, -1):
        ang = np.pi / 2 * k / rings
        rows.append((-r0 * np.sin(ang), r0 * np.cos(ang), -np.sin(ang), np.cos(ang)))
    rows.append((0.0, r0, 0.0, 1.0))
    rows.append((length, r1, 0.0, 1.0))
    for k in range(1, rings + 1):
        ang = np.pi / 2 * k / rings
        rows.append((length + r1 * np.sin(ang), r1 * np.cos(ang), np.sin(ang), np.cos(ang)))
    for y, rad, ny, nr in rows:
        for s in range(seg):
            th = 2 * np.pi * s / seg
            local = np.array([np.cos(th) * rad, y, np.sin(th) * rad])
            nl = np.array([np.cos(th) * nr, ny, np.sin(th) * nr])
            verts.append(a + m @ local)
            norms.append(m @ (nl / max(np.linalg.norm(nl), 1e-9)))
            t_along.append(np.clip(y / max(length, 1e-9), 0.0, 1.0))
    idx = []
    for i in range(len(rows) - 1):
        for s in range(seg):
            a0, a1 = i * seg + s, i * seg + (s + 1) % seg
            b0, b1 = a0 + seg, a1 + seg
            idx += [a0, b0, a1, a1, b0, b1]
    # caps
    n = len(verts)
    verts += [a + m @ np.array([0, -r0, 0.0]), b + m @ np.array([0, r1, 0.0])]
    norms += [m @ np.array([0, -1.0, 0]), m @ np.array([0, 1.0, 0])]
    t_along += [0.0, 1.0]
    last = (len(rows) - 1) * seg
    for s in range(seg):
        idx += [n, s, (s + 1) % seg]
        idx += [n + 1, last + (s + 1) % seg, last + s]
    return np.array(verts), np.array(norms), np.array(idx), np.array(t_along)


def box(a: np.ndarray, b: np.ndarray, w: float, d: float, fwd_hint: np.ndarray | None = None):
    y = b - a
    length = float(np.linalg.norm(y))
    y = y / max(length, 1e-9)
    f = np.array([0.0, 0.0, 1.0]) if fwd_hint is None else fwd_hint
    if abs(f @ y) > 0.95:
        f = np.array([1.0, 0.0, 0.0])
    x = np.cross(y, f)
    x /= np.linalg.norm(x)
    z = np.cross(x, y)
    verts: list[np.ndarray] = []
    norms: list[np.ndarray] = []
    idx: list[int] = []
    t_along: list[float] = []
    faces = [(x, y, z), (-x, y, -z), (z, y, -x), (-z, y, x), (y, z, x), (-y, z, -x)]
    hx, hz = w / 2, d / 2
    for nrm, u, v in faces:
        # each face: centre offset along nrm, spanned by u and v
        if np.allclose(np.abs(nrm), np.abs(y)):
            c = (a + b) / 2 + nrm * length / 2
            su, sv = hz, hx
        elif np.allclose(np.abs(nrm), np.abs(x)):
            c = (a + b) / 2 + nrm * hx
            su, sv = length / 2, hz
        else:
            c = (a + b) / 2 + nrm * hz
            su, sv = length / 2, hx
        base = len(verts)
        for du, dv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            p = c + u * su * du + v * sv * dv
            verts.append(p)
            norms.append(nrm)
            t_along.append(float(np.clip((p - a) @ y / max(length, 1e-9), 0, 1)))
        idx += [base, base + 1, base + 2, base, base + 2, base + 3]
    return np.array(verts), np.array(norms), np.array(idx), np.array(t_along)


def sphere(c: np.ndarray, r: float, seg: int = 16, rings: int = 10, sx: float = 1.0, sy: float = 1.0, sz: float = 1.0):
    verts, norms = [], []
    for i in range(rings + 1):
        ph = np.pi * i / rings
        for s in range(seg):
            th = 2 * np.pi * s / seg
            n = np.array([np.sin(ph) * np.cos(th), np.cos(ph), np.sin(ph) * np.sin(th)])
            verts.append(c + r * n * np.array([sx, sy, sz]))
            nn = n / np.array([sx, sy, sz])
            norms.append(nn / np.linalg.norm(nn))
    idx = []
    for i in range(rings):
        for s in range(seg):
            a0, a1 = i * seg + s, i * seg + (s + 1) % seg
            b0, b1 = a0 + seg, a1 + seg
            idx += [a0, a1, b0, a1, b1, b0]  # rings run top to bottom, the other way round from capsule()
    return np.array(verts), np.array(norms), np.array(idx), np.zeros(len(verts))


# --- assembly ---------------------------------------------------------------

def _end(sk: Skeleton, wr: np.ndarray, j: int) -> np.ndarray:
    name = sk.names[j]
    std = STANDARD
    if name in TIPS:
        tip_off = np.array(TIPS[name]) - std.rest_world[std.index(name)]
        scale = 1.0
        return sk.rest_world[j] + Q.rotate(wr[j], tip_off * scale)
    from ..motion.skeleton import PRIMARY_CHILD
    child = PRIMARY_CHILD.get(name)
    kids = sk.children(j)
    k = sk.index(child) if child else (kids[0] if kids else None)
    return sk.rest_world[k] if k is not None else sk.rest_world[j]


def character_glb(spec: CharacterSpec | None) -> GLB:
    """GLB with the skeleton (and, if ``spec`` is given, a skinned mesh). ``None`` = bare standard skeleton."""
    if spec is None:
        sk, loc, wr = STANDARD, np.tile(Q.IDENTITY, (len(STANDARD.names), 1)), np.tile(Q.IDENTITY, (len(STANDARD.names), 1))
        names = {}
        zup = False
    else:
        sk, loc, wr = spec_skeleton(spec)
        names = spec.names
        zup = spec.armature_zup_cm
    g = GLB({"asset": {"version": "2.0", "generator": "three.ws Video to Motion"}, "scenes": [{"nodes": [0]}],
             "scene": 0, "nodes": []})
    nodes = g.json["nodes"]
    joint_node = {}
    offset = 0
    if zup:
        arm_q = Q.from_axis_angle(np.array([1.0, 0, 0]), np.radians(90))
        nodes.append({"name": "Armature", "rotation": [float(v) for v in arm_q], "scale": [0.01, 0.01, 0.01], "children": []})
        offset = 1
        to_arm = Q.conj(arm_q)
    for j, name in enumerate(sk.names):
        node: dict = {"name": names.get(name, name)}
        t = sk.rest_offset[j]
        if zup and sk.parents[j] < 0:
            t = Q.rotate(to_arm, sk.rest_world[j]) / 0.01
            r = Q.mul(to_arm, loc[j])
        elif zup:
            t = t / 0.01
            r = loc[j]
        else:
            r = loc[j]
        node["translation"] = [round(float(v), 6) for v in t]
        if not np.allclose(r, Q.IDENTITY):
            node["rotation"] = [float(v) for v in Q.normalize(r)]
        kids = [offset + k for k in sk.children(j)]
        if kids:
            node["children"] = kids
        nodes.append(node)
        joint_node[j] = offset + j
    if zup:
        nodes[0]["children"] = [offset]
    if spec is None:
        return g

    # mesh in model space (Y-up metres)
    parts = []  # (verts, normals, idx, joint_a, joint_b, t_along, blend, color)
    col = spec.colors
    blocky = spec.style == "blocky"
    if spec.style == "bones":
        for j in range(1, len(sk.names)):
            a, b = sk.rest_world[j], _end(sk, wr, j)
            if np.linalg.norm(b - a) > 1e-4:
                v, n, i, t = box(a, b, 0.012, 0.012)
                parts.append((v, n, i, j, -1, t, 0.0, col["body"]))
        return _finish(g, sk, spec, parts, joint_node, zup)
    limb_r = {"UpperArm": (0.05, 0.042), "LowerArm": (0.042, 0.035), "UpperLeg": (0.075, 0.058),
              "LowerLeg": (0.058, 0.045)}
    for j, name in enumerate(sk.names):
        a = sk.rest_world[j]
        p = sk.parents[j]
        for key, (r0, r1) in limb_r.items():
            if name.endswith(key):
                b = _end(sk, wr, j)
                if blocky:
                    v, n, i, t = box(a, b, 2.4 * r0, 2.2 * r0)
                    parts.append((v, n, i, j, p, t, 0.0, col["body"]))
                    v, n, i, t = sphere(a, r0 * 1.15, 10, 6)
                    parts.append((v, n, i, j, p, t, 0.0, col["joint"]))
                else:
                    v, n, i, t = capsule(a, b, r0, r1)
                    parts.append((v, n, i, j, p, t, 0.18, col["body"]))
    def at(b: str) -> np.ndarray:
        return sk.rest_world[sk.index(b)]

    torso_w = 0.30 * spec.scale.get("torso", 1.0)
    if blocky:
        v, n, i, t = box(at("hips") - np.array([0, 0.05, 0]), at("spine"), torso_w * 0.9, 0.2)
        parts.append((v, n, i, sk.index("hips"), -1, t, 0.0, col["joint"]))
        v, n, i, t = box(at("spine"), at("neck") - np.array([0, 0.02, 0]), torso_w * 1.25, 0.24)
        parts.append((v, n, i, sk.index("chest"), -1, t, 0.0, col["body"]))
        v, n, i, t = box(at("head"), at("head") + np.array([0, 2 * spec.head_radius, 0]), 2 * spec.head_radius, 1.8 * spec.head_radius)
        parts.append((v, n, i, sk.index("head"), -1, t, 0.0, col["body"]))
        v, n, i, t = box(at("head") + np.array([-0.08, spec.head_radius * 1.05, 1.8 * spec.head_radius / 2]),
                         at("head") + np.array([0.08, spec.head_radius * 1.05, 1.8 * spec.head_radius / 2 + 0.01]), 0.06, 0.04,
                         fwd_hint=np.array([0, 1.0, 0]))
        parts.append((v, n, i, sk.index("head"), -1, t, 0.0, col["accent"]))
    else:
        v, n, i, t = sphere((at("hips") + at("spine")) / 2, 0.15, sx=1.05, sy=0.75, sz=0.8)
        parts.append((v, n, i, sk.index("hips"), -1, t, 0.0, col["body"]))
        v, n, i, t = sphere((at("chest") + at("upperChest")) / 2 + np.array([0, 0.04, 0]), 0.17, sx=1.05, sy=1.15, sz=0.72)
        parts.append((v, n, i, sk.index("upperChest"), -1, t, 0.0, col["body"]))
        v, n, i, t = sphere(at("spine") + np.array([0, 0.03, 0]), 0.13, sx=1.0, sy=0.8, sz=0.75)
        parts.append((v, n, i, sk.index("spine"), -1, t, 0.0, col["body"]))
        v, n, i, t = capsule(at("neck"), at("head"), 0.05, 0.05, 10, 3)
        parts.append((v, n, i, sk.index("neck"), -1, t, 0.0, col["joint"]))
        v, n, i, t = sphere(at("head") + np.array([0, 0.09, 0.01]), spec.head_radius, sy=1.15, sz=1.05)
        parts.append((v, n, i, sk.index("head"), -1, t, 0.0, col["body"]))
        v, n, i, t = sphere(at("head") + np.array([0, 0.11, spec.head_radius * 0.95]), 0.025)
        parts.append((v, n, i, sk.index("head"), -1, t, 0.0, col["accent"]))
        for s in ("left", "right"):
            v, n, i, t = sphere(at(f"{s}UpperArm"), 0.06)
            parts.append((v, n, i, sk.index(f"{s}UpperArm"), -1, t, 0.0, col["joint"]))
    for s in ("left", "right"):
        hand = sk.index(f"{s}Hand")
        a, b = at(f"{s}Hand"), _end(sk, wr, hand)
        v, n, i, t = box(a, b, 0.09, 0.03 if not blocky else 0.06, fwd_hint=Q.rotate(wr[hand], np.array([0, 1.0, 0])))
        parts.append((v, n, i, hand, -1, t, 0.0, col["joint"]))
        foot = sk.index(f"{s}Foot")
        heel = at(f"{s}Foot") + np.array([0, -at(f"{s}Foot")[1] + 0.035, -0.06])
        toe = np.array([at(f"{s}Toes")[0], 0.035, at(f"{s}Toes")[2]])
        v, n, i, t = box(heel, toe, 0.10, 0.07, fwd_hint=np.array([0, 1.0, 0]))
        parts.append((v, n, i, foot, -1, t, 0.0, col["joint"] if not blocky else col["accent"]))
        toes = sk.index(f"{s}Toes")
        tip = np.array([at(f"{s}Toes")[0], 0.03, _end(sk, wr, toes)[2]])
        v, n, i, t = box(toe - np.array([0, 0, 0.01]), tip, 0.10, 0.06, fwd_hint=np.array([0, 1.0, 0]))
        parts.append((v, n, i, toes, -1, t, 0.0, col["joint"] if not blocky else col["accent"]))

    return _finish(g, sk, spec, parts, joint_node, zup)


def _finish(g: GLB, sk: Skeleton, spec: CharacterSpec, parts: list, joint_node: dict, zup: bool) -> GLB:
    nodes = g.json["nodes"]
    blocky = spec.style == "blocky"
    # one primitive per colour
    by_color: dict[tuple, list] = {}
    for part in parts:
        by_color.setdefault(part[7], []).append(part)
    joints_list = [joint_node[j] for j in range(len(sk.names))]
    materials, primitives = [], []
    for color, plist in by_color.items():
        vl: list[np.ndarray] = []
        nl: list[np.ndarray] = []
        il: list[np.ndarray] = []
        JN: list[np.ndarray] = []
        WT: list[np.ndarray] = []
        base = 0
        for v, n, i, ja, jb, t, blend, _ in plist:
            vl.append(v)
            nl.append(n)
            il.append(i + base)
            base += len(v)
            jn = np.zeros((len(v), 4), dtype=np.uint16)
            wt = np.zeros((len(v), 4), dtype=np.float32)
            jn[:, 0] = ja
            if blend > 0 and jb >= 0:
                wp = 0.5 * (1 - np.clip(t / blend, 0, 1))
                jn[:, 1] = np.where(wp > 0, jb, 0)  # an unused slot points at joint 0 (glTF: no zero-weight joints)
                wt[:, 0] = 1 - wp
                wt[:, 1] = wp
            else:
                wt[:, 0] = 1.0
            JN.append(jn)
            WT.append(wt)
        V, N, IDX = np.concatenate(vl), np.concatenate(nl), np.concatenate(il)
        attrs = {
            "POSITION": g.add_accessor(V.astype(np.float32), "VEC3", min_max=True, target=34962),
            "NORMAL": g.add_accessor(N.astype(np.float32), "VEC3", target=34962),
            "JOINTS_0": g.add_accessor(np.concatenate(JN), "VEC4", component=5123, target=34962),
            "WEIGHTS_0": g.add_accessor(np.concatenate(WT), "VEC4", target=34962),
        }
        ind = g.add_accessor(IDX.astype(np.uint32).reshape(-1, 1), "SCALAR", component=5125, target=34963)
        materials.append({"pbrMetallicRoughness": {"baseColorFactor": [*color, 1.0], "metallicFactor": 0.05 if not blocky else 0.3,
                                                     "roughnessFactor": 0.7 if not blocky else 0.45}})
        primitives.append({"attributes": attrs, "indices": ind, "material": len(materials) - 1})
    g.json["materials"] = materials
    g.json["meshes"] = [{"name": spec.title, "primitives": primitives}]
    world = g.world_matrices()
    ibm = np.stack([np.linalg.inv(world[n]).T.reshape(16) for n in joints_list]).astype(np.float32)
    skin = {"joints": joints_list, "inverseBindMatrices": g.add_accessor(ibm, "MAT4"),
            "skeleton": joints_list[0] if not zup else 0}
    g.json["skins"] = [skin]
    nodes.append({"name": spec.title, "mesh": 0, "skin": 0})
    g.json["scenes"][0]["nodes"] = [0, len(nodes) - 1]
    return g
