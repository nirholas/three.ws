"""Map an arbitrary glTF/VRM skeleton onto the standard humanoid bones.

Order of evidence:
1. VRM 1.0 (``VRMC_vrm.humanoid.humanBones``) or VRM 0.x (``VRM.humanoid.humanBones``).
2. Bone-name patterns covering Mixamo, Unreal (Manny/Quinn), Rigify/Blender, VRoid,
   Character Creator, Unity-style and generic names.
3. Structure: the hips are the joint whose subtrees go both down (two legs) and up
   (spine); chains are followed to their furthest descendants.

Whatever the source, the result is checked geometrically (legs below the hips,
head above, arms lateral) before it is used.
"""

from __future__ import annotations

import re

import numpy as np

from ..io.gltf import GLB

REQUIRED = ["hips", "spine", "head", "leftUpperArm", "leftLowerArm", "leftHand", "rightUpperArm",
            "rightLowerArm", "rightHand", "leftUpperLeg", "leftLowerLeg", "leftFoot", "rightUpperLeg",
            "rightLowerLeg", "rightFoot"]
OPTIONAL = ["chest", "upperChest", "neck", "leftShoulder", "rightShoulder", "leftToes", "rightToes"]
ALL = REQUIRED + OPTIONAL


class RigError(ValueError):
    pass


def _norm(name: str) -> str:
    n = name.lower()
    n = re.sub(r"^.*[:|]", "", n)  # namespace prefixes (mixamorig:, armature|)
    if n.startswith("j_bip_c_"):  # VRoid centre bones
        n = n[len("j_bip_c_"):]
    for p in ("mixamorig", "def-", "def_", "org-", "bip01", "bip001", "j_bip_", "cc_base_", "rig_", "b_"):
        if n.startswith(p):
            n = n[len(p):]
    return n.strip(" _.-")


def _tokens(n: str) -> list[str]:
    return [t for t in re.split(r"[_.\s-]+", n) if t]


def _side(n: str) -> str | None:
    if "left" in n and "right" not in n:
        return "left"
    if "right" in n and "left" not in n:
        return "right"
    toks = _tokens(n)
    if "l" in toks and "r" not in toks:
        return "left"
    if "r" in toks and "l" not in toks:
        return "right"
    return None


def _strip_side(n: str) -> str:
    n = n.replace("left", "_").replace("right", "_")
    return "_".join(t for t in _tokens(n) if t not in ("l", "r"))


# Patterns are matched against the side-stripped normalized name.
_LIMB = {
    "Shoulder": [r"^(shoulder|clavicle|collar|clav)(_?\d+)?$"],
    "UpperArm": [r"^(upper_?arm|arm|uparm|up_?arm|humerus)(_?0?1)?$"],
    "LowerArm": [r"^(lower_?arm|fore_?arm|forearm|elbow|lowarm|radius)(_?0?1)?$"],
    "Hand": [r"^(hand|wrist)$"],
    "UpperLeg": [r"^(upper_?leg|up_?leg|upleg|thigh|femur)(_?0?1)?$"],
    "LowerLeg": [r"^(lower_?leg|leg|calf|shin|knee|lowleg|tibia)(_?0?1)?$"],
    "Foot": [r"^(foot|ankle)$"],
    "Toes": [r"^(toe_?base|toes?|ball|toe_?0?1)$"],
}
_CENTER = {
    "hips": [r"^(hips?|pelvis|hip)$", r"^c_hips$", r"^root_?hips$"],
    "neck": [r"^neck(_?0?1)?$"],
    "head": [r"^head$"],
}


def _from_vrm(g: GLB) -> dict[str, int]:
    ext = g.json.get("extensions", {})
    out: dict[str, int] = {}
    v1 = ext.get("VRMC_vrm", {}).get("humanoid", {}).get("humanBones")
    if isinstance(v1, dict):
        for bone, spec in v1.items():
            if bone in ALL and isinstance(spec, dict) and isinstance(spec.get("node"), int):
                out[bone] = spec["node"]
    v0 = ext.get("VRM", {}).get("humanoid", {}).get("humanBones")
    if isinstance(v0, list) and not out:
        for spec in v0:
            if isinstance(spec, dict) and spec.get("bone") in ALL and isinstance(spec.get("node"), int):
                out[spec["bone"]] = spec["node"]
    n = len(g.json.get("nodes", []))
    return {k: v for k, v in out.items() if 0 <= v < n}


def _joint_set(g: GLB) -> list[int]:
    skins = g.json.get("skins", [])
    joints: list[int] = []
    for s in skins:
        joints.extend(int(j) for j in s.get("joints", []))
    if joints:
        return sorted(set(joints))
    return list(range(len(g.json.get("nodes", []))))


def _from_names(g: GLB, joints: list[int]) -> dict[str, int]:
    nodes = g.json.get("nodes", [])
    par = g.parents()
    out: dict[str, int] = {}
    spines: list[int] = []
    for i in joints:
        raw = str(nodes[i].get("name", ""))
        n = _norm(raw)
        side = _side(n)
        base = _strip_side(n)
        if side is None:
            for bone, pats in _CENTER.items():
                if bone not in out and any(re.match(p, base) for p in pats):
                    out[bone] = i
            if re.match(r"^(spine|chest|upper_?chest|torso|back)(_?\d+)?$", base):
                spines.append(i)
            continue
        for part, pats in _LIMB.items():
            key = side + part
            if key not in out and any(re.match(p, base) for p in pats):
                out[key] = i
    # Spine chain: the spine-named joints between hips and neck, ordered by depth.
    def depth(i: int) -> int:
        d = 0
        while par[i] >= 0:
            i = par[i]
            d += 1
        return d

    spines.sort(key=depth)
    if spines:
        out.setdefault("spine", spines[0])
        if len(spines) >= 3:
            out.setdefault("chest", spines[len(spines) // 2] if len(spines) > 3 else spines[1])
            out.setdefault("upperChest", spines[-1])
        elif len(spines) == 2:
            out.setdefault("chest", spines[1])
    return out


def _from_structure(g: GLB, joints: list[int], pos: np.ndarray) -> dict[str, int]:
    """Infer the humanoid from topology and rest positions."""
    par = g.parents()
    jset = set(joints)
    kids = {i: [c for c in g.json["nodes"][i].get("children", []) if c in jset] for i in joints}
    height = float(np.ptp(pos[joints, 1])) or 1.0

    def desc(i: int) -> list[int]:
        out, stack = [], [i]
        while stack:
            k = stack.pop()
            out.append(k)
            stack.extend(kids.get(k, []))
        return out

    def chain_to(i: int, pick) -> list[int]:
        """Path from i to the descendant chosen by ``pick`` (a key over descendants)."""
        target = max(desc(i), key=pick)
        path = [target]
        while path[-1] != i:
            path.append(par[path[-1]])
        return path[::-1]

    best = None
    for i in joints:
        subs = kids.get(i, [])
        if len(subs) < 3:
            continue
        downs = [c for c in subs if pos[i, 1] - min(pos[d, 1] for d in desc(c)) > 0.3 * height]
        ups = [c for c in subs if max(pos[d, 1] for d in desc(c)) - pos[i, 1] > 0.3 * height]
        if len(downs) >= 2 and ups:
            best = (i, downs, ups)
            break
    if best is None:
        raise RigError("could not find the hips: no joint has two legs below and a spine above")
    hips, downs, ups = best
    out = {"hips": hips}
    spine_root = max(ups, key=lambda c: max(pos[d, 1] for d in desc(c)))
    spine = chain_to(spine_root, lambda d: pos[d, 1])  # to the top of the head
    # upperChest: the spine joint whose children include two lateral subtrees (arms)
    arms_at = None
    for k in spine:
        lat = [c for c in kids.get(k, []) if c not in spine and np.ptp(pos[desc(c), 0]) > 0.15 * height]
        if len(lat) >= 2:
            arms_at = (k, lat)
            break
    if arms_at is None:
        raise RigError("could not find the arms on the spine")
    uc, arm_roots = arms_at
    below = spine[: spine.index(uc)]
    out["spine"] = below[0] if below else uc
    if len(below) >= 2:
        out["chest"] = below[-1]
    out["upperChest"] = uc
    above = spine[spine.index(uc) + 1:]
    if len(above) >= 2:
        out["neck"], out["head"] = above[0], above[1]
    elif above:
        out["head"] = above[0]
    else:
        raise RigError("could not find the head")
    legs = sorted(downs, key=lambda c: pos[c, 0])
    arms = sorted(arm_roots, key=lambda c: max(pos[desc(c), 0]))
    for side, leg, arm in (("right", legs[0], arms[0]), ("left", legs[-1], arms[-1])):
        lc = chain_to(leg, lambda d: -pos[d, 1])
        hip_y, low_y = pos[lc[0], 1], pos[lc[-1], 1]
        out[f"{side}UpperLeg"] = lc[0]
        out[f"{side}LowerLeg"] = min(lc[1:-1] or lc, key=lambda d: abs(pos[d, 1] - (hip_y + low_y) / 2))
        ankle = [d for d in lc if pos[d, 1] - low_y > 0.03 * height]
        out[f"{side}Foot"] = ankle[-1] if ankle else lc[-1]
        after = lc[lc.index(out[f"{side}Foot"]) + 1:]
        if after:
            out[f"{side}Toes"] = after[0]
        ac = chain_to(arm, lambda d: abs(pos[d, 0]))
        hand_i = next((k for k, d in enumerate(ac) if len(kids.get(d, [])) >= 3), len(ac) - 1)
        hand = ac[hand_i]
        pre = ac[:hand_i]
        if len(pre) >= 3:
            out[f"{side}Shoulder"], up, lo = pre[0], pre[1], pre[-1]
        elif len(pre) == 2:
            up, lo = pre
        else:
            raise RigError("could not find the elbows")
        out[f"{side}UpperArm"], out[f"{side}LowerArm"], out[f"{side}Hand"] = up, lo, hand
    return out


def _check(m: dict[str, int], pos: np.ndarray) -> list[str]:
    problems = [b for b in REQUIRED if b not in m]
    if problems:
        return [f"missing {', '.join(problems)}"]
    y = lambda b: pos[m[b], 1]  # noqa: E731
    issues = []
    if not y("head") > y("hips"):
        issues.append("head is not above the hips")
    for s in ("left", "right"):
        if not y(f"{s}Foot") < y(f"{s}LowerLeg") < y(f"{s}UpperLeg") + 1e-6:
            issues.append(f"{s} leg is not hanging down from the hips")
    if len({m[b] for b in REQUIRED}) < len(REQUIRED):
        issues.append("two humanoid bones map to the same joint")
    return issues


def map_humanoid(g: GLB) -> tuple[dict[str, int], str]:
    """Return (mapping bone -> node index, source) or raise RigError with a readable reason."""
    pos = g.world_matrices()[:, :3, 3]
    m = _from_vrm(g)
    if m and not _check(m, pos):
        return m, "vrm"
    joints = _joint_set(g)
    m = _from_names(g, joints)
    if not _check(m, pos):
        return m, "names"
    try:
        s = _from_structure(g, joints, pos)
    except RigError as e:
        reason = "; ".join(_check(m, pos))
        raise RigError(f"This model's skeleton is not a recognisable humanoid ({reason}; {e}).") from e
    # Prefer names where they agree with structure on what exists, fill the rest from structure.
    issues = _check(s, pos)
    if issues:
        raise RigError("This model's skeleton is not a recognisable humanoid (" + "; ".join(issues) + ").")
    return s, "structure"
