#!/usr/bin/env python3
"""
Extract everything scripts/build-mhr-template.mjs needs from the MHR assets.

MHR (Momentum Human Rig, Meta Platforms, Apache-2.0) is evaluated here with its
own tooling (the `mhr` pip package on pymomentum). Nothing from the SMPL family
and no MHR to SMPL conversion is touched.

Input   the cache scripts/fetch-mhr-assets.mjs filled (assets/ and a venv)
Output  <cache>/build/manifest.json plus raw little-endian .bin arrays, and the
        shape sidecar workers/avatar-reconstruction/templates/mhr_shape.npz

What it does, in order
  1. Loads LOD1 (the web LOD, see docs/realism/mhr-template.md for the table).
  2. Folds MHR's 127 joints onto the canonical 52 `mixamorig:` bones and folds
     the skin weights with them (twist, metacarpal and helper joints merge into
     the canonical ancestor that the clips drive).
  3. Splits Head from Body at the Head+Neck weight region, expands UV seams.
  4. Builds the parts MHR's web mesh does not have: eyeballs, teeth, tongue and
     a mouth cavity (the LOD1 mouth is a sealed slit).
  5. Transfers the 52 ARKit shapes from ICT-FaceKit (MIT) with the registration
     and transfer code of scripts/build-ict-expression-targets.py, adapted to
     MHR through a feature adapter (lip classes from the jaw skin weights).
  6. Derives the male and female presets from the 45 identity components and
     writes the identity basis sidecar the worker applies without mhr_model.pt.

    <cache>/venv/bin/python -s scripts/build-mhr-template-data.py --cache <dir>
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TEMPLATES = ROOT / "workers" / "avatar-reconstruction" / "templates"
LOD = 1

# MHR joint -> canonical joint. Everything not listed folds into its nearest
# mapped ancestor (twist, null and helper joints), except the overrides below.
SIDES = {"l": "Left", "r": "Right"}
CANON_PARENT = {
    "Hips": None, "Spine": "Hips", "Spine1": "Spine", "Spine2": "Spine1",
    "Neck": "Spine2", "Head": "Neck",
}
FINGERS = ("Thumb", "Index", "Middle", "Ring", "Pinky")
for _s in SIDES.values():
    CANON_PARENT[f"{_s}Shoulder"] = "Spine2"
    CANON_PARENT[f"{_s}Arm"] = f"{_s}Shoulder"
    CANON_PARENT[f"{_s}ForeArm"] = f"{_s}Arm"
    CANON_PARENT[f"{_s}Hand"] = f"{_s}ForeArm"
    for _f in FINGERS:
        for _k in (1, 2, 3):
            CANON_PARENT[f"{_s}Hand{_f}{_k}"] = f"{_s}Hand" if _k == 1 else f"{_s}Hand{_f}{_k - 1}"
    CANON_PARENT[f"{_s}UpLeg"] = "Hips"
    CANON_PARENT[f"{_s}Leg"] = f"{_s}UpLeg"
    CANON_PARENT[f"{_s}Foot"] = f"{_s}Leg"
    CANON_PARENT[f"{_s}ToeBase"] = f"{_s}Foot"

MHR_TO_CANON = {"root": "Hips", "c_spine1": "Spine", "c_spine2": "Spine1", "c_spine3": "Spine2",
                "c_neck": "Neck", "c_head": "Head"}
for _p, _s in SIDES.items():
    MHR_TO_CANON.update({
        f"{_p}_clavicle": f"{_s}Shoulder", f"{_p}_uparm": f"{_s}Arm", f"{_p}_lowarm": f"{_s}ForeArm",
        f"{_p}_wrist": f"{_s}Hand", f"{_p}_upleg": f"{_s}UpLeg", f"{_p}_lowleg": f"{_s}Leg",
        f"{_p}_talocrural": f"{_s}Foot", f"{_p}_ball": f"{_s}ToeBase",
    })
    for _f, _m in zip(FINGERS, ("thumb", "index", "middle", "ring", "pinky")):
        for _k in (1, 2, 3):
            MHR_TO_CANON[f"{_p}_{_m}{_k}"] = f"{_s}Hand{_f}{_k}"
# The wrist twist joint sits at the wrist: it rolls with the hand, not the forearm.
FOLD_OVERRIDE = {"l_wrist_twist": "LeftHand", "r_wrist_twist": "RightHand"}

HEAD_SPLIT_WEIGHT = 0.5  # same split the Anny template uses
SKIN_SRGB_NOTE = "neutral albedo is written by the node builder"


def load_module(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def smoothstep(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


def vertex_normals(pos, tris):
    fn = np.cross(pos[tris[:, 1]] - pos[tris[:, 0]], pos[tris[:, 2]] - pos[tris[:, 0]])
    n = np.zeros_like(pos)
    for k in range(3):
        np.add.at(n, tris[:, k], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


# ---------------------------------------------------------------------------
# MHR loading
# ---------------------------------------------------------------------------


def load_mhr(assets: Path):
    import pymomentum.geometry as pg

    ch = pg.Character.load_fbx(str(assets / f"lod{LOD}.fbx"), str(assets / "compact_v6_1.model"), load_blendshapes=True)
    names = list(ch.skeleton.joint_names)
    n_joints = len(names)
    return {
        "character": ch,
        "joint_names": names,
        "joint_parents": [int(p) for p in ch.skeleton.joint_parents],
        "joint_world": np.asarray(ch.bind_pose, dtype=np.float64)[:, :3, 3],
        "V": np.asarray(ch.mesh.vertices, dtype=np.float64),
        "F": np.asarray(ch.mesh.faces, dtype=np.int64),
        "UV": np.asarray(ch.mesh.texcoords, dtype=np.float64),
        "TF": np.asarray(ch.mesh.texcoord_faces, dtype=np.int64),
        "W": np.asarray(ch.skin_weights.to_dense(n_joints), dtype=np.float64),
        "blend": np.asarray(ch.blend_shape.shape_vectors, dtype=np.float64),
    }


def canonical_rig(mhr):
    """Fold weights onto the canonical bones. Returns (bones, parent_idx, world, W (V,52))."""
    names, parents = mhr["joint_names"], mhr["joint_parents"]
    bones = list(CANON_PARENT)
    bone_idx = {b: i for i, b in enumerate(bones)}
    owner = []  # canonical bone index per MHR joint
    for j, name in enumerate(names):
        if name in FOLD_OVERRIDE:
            owner.append(bone_idx[FOLD_OVERRIDE[name]])
            continue
        k = j
        while k >= 0 and names[k] not in MHR_TO_CANON:
            k = parents[k]
        owner.append(bone_idx[MHR_TO_CANON[names[k]]] if k >= 0 else bone_idx["Hips"])
    # c_spine0 sits at the root and has no canonical bone of its own; the walk
    # above sends it (and every joint above the first mapped ancestor) to Hips.
    W = np.zeros((len(mhr["V"]), len(bones)))
    for j, b in enumerate(owner):
        W[:, b] += mhr["W"][:, j]
    W /= np.maximum(W.sum(1, keepdims=True), 1e-12)
    world = np.zeros((len(bones), 3))
    for mname, cname in MHR_TO_CANON.items():
        world[bone_idx[cname]] = mhr["joint_world"][names.index(mname)]
    parent_idx = [-1 if CANON_PARENT[b] is None else bone_idx[CANON_PARENT[b]] for b in bones]
    return bones, parent_idx, world, W, owner


def top4(W):
    """Keep the four heaviest influences per vertex, renormalised."""
    idx = np.argsort(-W, axis=1, kind="stable")[:, :4]
    w = np.take_along_axis(W, idx, axis=1)
    w /= np.maximum(w.sum(1, keepdims=True), 1e-12)
    return idx.astype(np.uint8), w.astype(np.float32)


# ---------------------------------------------------------------------------
# Skin parts (Head / Body) with UV seams expanded
# ---------------------------------------------------------------------------


def head_weight(mhr):
    names = mhr["joint_names"]
    cols = [i for i, n in enumerate(names) if n in ("c_head", "c_jaw", "c_neck", "c_neck_twist0_proc", "c_neck_twist1_proc")]
    return mhr["W"][:, cols].sum(1)


def build_skin_parts(mhr, head_w, joints4, weights4):
    """Split faces into Head and Body, expand per (vertex, uv) corner, and keep
    the source vertex of every output vertex so shape data can be re-applied."""
    V, F, UV, TF = mhr["V"], mhr["F"], mhr["UV"], mhr["TF"]
    is_head = head_w[F].mean(1) >= HEAD_SPLIT_WEIGHT
    normals = vertex_normals(V, F)  # one shared normal per source vertex: no seam at the split
    parts = {}
    for name, sel in (("Body", ~is_head), ("Head", is_head)):
        key_to_out, src, uvs, tris = {}, [], [], []
        for f in np.flatnonzero(sel):
            tri = []
            for c in range(3):
                key = (int(F[f, c]), int(TF[f, c]))
                if key not in key_to_out:
                    key_to_out[key] = len(src)
                    src.append(key[0])
                    uvs.append(UV[key[1]])
                tri.append(key_to_out[key])
            tris.append(tri)
        src = np.asarray(src, dtype=np.int64)
        uvs = np.asarray(uvs, dtype=np.float64)
        parts[name] = {
            "src": src,
            "tris": np.asarray(tris, dtype=np.int64),
            "uv": np.stack([uvs[:, 0], 1.0 - uvs[:, 1]], axis=1),  # glTF origin is top-left
            "joints": joints4[src],
            "weights": weights4[src],
            "normals": normals[src],
        }
    return parts, is_head


# ---------------------------------------------------------------------------
# Parts MHR's web mesh lacks: eyeballs, teeth, tongue, mouth cavity
# ---------------------------------------------------------------------------


def fit_sphere(points):
    """Least-squares sphere through points: returns (centre, radius)."""
    a = np.c_[2 * points, np.ones(len(points))]
    b = (points**2).sum(1)
    sol, *_ = np.linalg.lstsq(a, b, rcond=None)
    c = sol[:3]
    return c, float(np.sqrt(sol[3] + c @ c))


def uv_sphere(centre, radius, n_lon=32, n_lat=20):
    """Sphere with its pole on +Z (the gaze axis) so the iris maps around the pole."""
    pts, tris = [], []
    for i in range(n_lat + 1):
        theta = np.pi * i / n_lat  # angle from +Z
        for j in range(n_lon):
            phi = 2 * np.pi * j / n_lon
            pts.append([np.sin(theta) * np.cos(phi), np.sin(theta) * np.sin(phi), np.cos(theta)])
    pts = np.asarray(pts)
    for i in range(n_lat):
        for j in range(n_lon):
            a = i * n_lon + j
            b = i * n_lon + (j + 1) % n_lon
            c = (i + 1) * n_lon + j
            d = (i + 1) * n_lon + (j + 1) % n_lon
            if i > 0:
                tris.append([a, c, b])
            if i < n_lat - 1:
                tris.append([b, c, d])
    return centre + radius * pts, pts, np.asarray(tris, dtype=np.int64)


def eye_uv(unit):
    """Azimuthal equidistant map around +Z: texture radius = angle / 180 deg x 0.5."""
    theta = np.arccos(np.clip(unit[:, 2], -1, 1))
    phi = np.arctan2(unit[:, 1], unit[:, 0])
    r = theta / np.pi * 0.5
    return np.stack([0.5 + r * np.cos(phi), 0.5 - r * np.sin(phi)], axis=1)


def tooth_arch(centre, semi_x, semi_z, y_edge, height, lower, n_teeth=14, steps=112):
    """One dental arch: a horseshoe ridge whose biting edge is scalloped at every
    tooth boundary. Cross-section is a 4.4 mm thick rectangle. The biting edge
    sits at y_edge; the crown runs up (upper arch) or down (lower arch)."""
    thick = 0.44
    sgn = -1.0 if lower else 1.0
    th = np.linspace(np.radians(-96), np.radians(96), steps)
    prof_r = np.array([-0.5, 0.5, 0.5, -0.5])
    prof_end = np.array([0.0, 0.0, 1.0, 1.0])  # 0 = biting edge, 1 = gum line
    ring = len(prof_r)
    pts = []
    for t in th:
        s = (t - th[0]) / (th[-1] - th[0]) * n_teeth
        frac = s - np.floor(s)
        scallop = 0.16 * height * (1 - np.cos(2 * np.pi * frac)) / 2
        taper = 1.0 - 0.25 * (abs(t) / th[-1])  # molars sit lower than incisors
        h = height * taper
        ct, st = np.sin(t), np.cos(t)
        base = np.array([centre[0] + semi_x * ct, 0.0, centre[2] + semi_z * st])
        nrm = np.array([ct / semi_x, 0, st / semi_z])
        nrm /= np.linalg.norm(nrm)
        for pe, pr in zip(prof_end, prof_r):
            p = base + nrm * pr * thick
            p[1] = y_edge + sgn * (scallop * (1 - pe) + h * pe)
            pts.append(p)
    pts = np.asarray(pts)
    tris = []
    for i in range(len(th) - 1):
        for k in range(ring):
            a, b = i * ring + k, i * ring + (k + 1) % ring
            c, d = (i + 1) * ring + k, (i + 1) * ring + (k + 1) % ring
            tris += [[a, c, b], [b, c, d]]
    for i, flip in ((0, True), (len(th) - 1, False)):  # end caps
        a = i * ring
        tri = [[a, a + 1, a + 2], [a, a + 2, a + 3]]
        tris += [t[::-1] for t in tri] if flip else tri
    tris = np.asarray(tris, dtype=np.int64)
    if lower:
        tris = tris[:, ::-1]  # mirrored in Y, so winding flips
    return pts, tris


def ellipsoid_shell(centre, semi, n_lon=28, n_lat=16, inward=True):
    pts, tris = [], []
    for i in range(n_lat + 1):
        theta = np.pi * i / n_lat
        for j in range(n_lon):
            phi = 2 * np.pi * j / n_lon
            pts.append([np.sin(theta) * np.cos(phi), np.cos(theta), np.sin(theta) * np.sin(phi)])
    unit = np.asarray(pts)
    pos = centre + unit * semi
    for i in range(n_lat):
        for j in range(n_lon):
            a, b = i * n_lon + j, i * n_lon + (j + 1) % n_lon
            c, d = (i + 1) * n_lon + j, (i + 1) * n_lon + (j + 1) % n_lon
            quad = [[a, c, b], [b, c, d]] if inward else [[a, b, c], [b, d, c]]
            tris += quad
    return pos, unit, np.asarray(tris, dtype=np.int64)


def build_extras(mhr, head_w):
    """Eyes, teeth, tongue and mouth cavity in MHR units (cm), placed from MHR's
    own measurements: the eye joints and the eye-surface sphere they sit in, the
    jaw-weight lip line, and the teeth and tongue joints."""
    V, F, W = mhr["V"], mhr["F"], mhr["W"]
    names = mhr["joint_names"]
    jw = mhr["joint_world"]
    jaw = W[:, names.index("c_jaw")]
    out = {}

    # Eyeballs: fit the sphere the eye-opening surface already follows, then sit
    # a slightly larger shell 0.2 mm proud of it so the lids close over it.
    eyes = {}
    for side, jn in (("l", "l_eye"), ("r", "r_eye")):
        c0 = jw[names.index(jn)]
        rel = V - c0
        r = np.linalg.norm(rel, axis=1)
        near = np.flatnonzero((r < 1.75) & (rel[:, 2] > -0.2))
        centre, radius = fit_sphere(V[near])
        eyes[side] = (centre, radius, len(near))
    radius = float(np.mean([e[1] for e in eyes.values()]))
    shell = radius + 0.02
    out["eyes"] = {"centres": {s: eyes[s][0] for s in eyes}, "surface_radius": radius, "radius": shell}
    out["eye_geom"] = {}
    for side in eyes:
        pos, unit, tris = uv_sphere(eyes[side][0], shell)
        out["eye_geom"][side] = (pos, unit, tris)

    # Lip line: the jaw = 0.5 contour on the front of the face. The upper lip
    # carries no jaw weight, the lower lip all of it.
    E = np.unique(np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]), axis=1), axis=0)
    a, b = jaw[E[:, 0]], jaw[E[:, 1]]
    cr = E[(a - 0.5) * (b - 0.5) < 0]
    t = (0.5 - jaw[cr[:, 0]]) / (jaw[cr[:, 1]] - jaw[cr[:, 0]])
    pc = V[cr[:, 0]] + t[:, None] * (V[cr[:, 1]] - V[cr[:, 0]])
    eye_y = float(np.mean([eyes[s][0][1] for s in eyes]))
    keep = (pc[:, 2] > 8) & (pc[:, 1] > eye_y - 12) & (pc[:, 1] < eye_y - 3) & (np.abs(pc[:, 0]) < 8)
    pc = pc[keep]
    pc = pc[np.argsort(pc[:, 0])]
    out["lip_contour"] = pc

    # Mouth cavity, teeth and tongue sit behind the contact point, sized from
    # the lip line and the MHR teeth and tongue joints.
    mid = pc[np.argmin(np.abs(pc[:, 0]))]
    contact = mid.copy()
    out["contact"] = contact
    teeth_j = jw[names.index("c_teeth")]
    arch_cz = float(0.5 * (contact[2] - 1.4 + teeth_j[2] + 1.0))
    semi_z = float(contact[2] - 1.5 - arch_cz)
    edge_up = contact[1] - 0.15  # upper incisors show 1.5 mm below the lip line
    up_pts, up_tris = tooth_arch((0, 0, arch_cz), 2.35, semi_z, edge_up, 0.95, lower=False)
    lo_pts, lo_tris = tooth_arch((0, 0, arch_cz + 0.1), 2.2, semi_z - 0.15, edge_up + 0.05, 0.85, lower=True)
    out["teeth_upper"] = (up_pts, up_tris)
    out["teeth_lower"] = (lo_pts, lo_tris)

    # Tongue: an ellipsoid lying on the floor of the mouth, stretched forward.
    t_c = np.array([0.0, lo_pts[:, 1].min() + 0.42, arch_cz - 0.3])
    tp, tu, tt = ellipsoid_shell(t_c, np.array([1.55, 0.5, 2.7]), n_lon=24, n_lat=14, inward=False)
    out["tongue"] = (tp, tu, tt)

    # Cavity: a closed dark shell whose front wall faces away from the camera,
    # so only the inner back and side walls show through a parted mouth.
    cav_c = np.array([0.0, contact[1] - 0.2, arch_cz - 0.1])
    cp, cu, ct_ = ellipsoid_shell(cav_c, np.array([3.0, 2.7, semi_z + 1.3]), n_lon=28, n_lat=16, inward=True)
    out["cavity"] = (cp, cu, ct_)
    return out


# ---------------------------------------------------------------------------
# ICT-FaceKit transfer, adapted to MHR
# ---------------------------------------------------------------------------

UNKNOWN, UPPER_LIP, LOWER_LIP, UPPER_LID, LOWER_LID = 0, 1, 2, 3, 4
DM = 0.1  # the transfer code works in decimetres (its thresholds are in dm)


def mhr_world(mhr, head_w, extras):
    """The Anny-shaped dict the transfer code consumes: positions in dm (the
    skin first, then the generated parts), the skin triangles, the extra-part
    vertex groups, and the head weight."""
    n = len(mhr["V"])
    chunks = [mhr["V"]]
    groups = {}
    at = n

    def add(key, pts):
        nonlocal at
        chunks.append(pts)
        groups[key] = np.arange(at, at + len(pts))
        at += len(pts)

    add("helper-l-eye", extras["eye_geom"]["l"][0])
    add("helper-r-eye", extras["eye_geom"]["r"][0])
    add("helper-upper-teeth", extras["teeth_upper"][0])
    add("helper-lower-teeth", np.vstack([extras["teeth_lower"][0], extras["cavity"][0]]))
    add("helper-tongue", extras["tongue"][0])
    pos = np.vstack(chunks) * DM
    hw = np.zeros(len(pos))
    hw[:n] = head_w
    return {"pos": pos, "faces": {"body": mhr["F"]}, "groups": groups, "head_w": hw}


def mhr_features(ict_mod, ict, deltas, world, mhr, extras):
    """Feature points, lip and lid classes for the registration, measured on MHR.

    Lips come from the jaw skin weights (upper lip carries none, lower all),
    the mouth corners from the ICT mouth width relative to its eye spacing."""
    pos, head_w = world["pos"], world["head_w"]
    n = len(mhr["V"])
    head = np.flatnonzero(head_w[:n] >= HEAD_SPLIT_WEIGHT)
    centres = extras["eyes"]["centres"]
    eye_l, eye_r = centres["l"] * DM, centres["r"] * DM
    radius = extras["eyes"]["surface_radius"] * DM
    jaw = mhr["W"][:, mhr["joint_names"].index("c_jaw")]

    mid = head[np.abs(pos[head, 0]) < 0.005]
    nose = mid[np.argmax(pos[mid, 2])]

    xf = ict_mod.ict_features(ict, deltas)
    ict_ratio = abs(xf["corner_l"][0]) / (0.5 * abs(xf["eye_l"][0] - xf["eye_r"][0]))
    half_w = ict_ratio * 0.5 * abs(eye_l[0] - eye_r[0])
    pc = extras["lip_contour"] * DM
    order = np.argsort(pc[:, 0])
    cx, cy, cz = pc[order, 0], pc[order, 1], pc[order, 2]

    def at_x(x):
        return np.array([x, np.interp(x, cx, cy), np.interp(x, cx, cz)])

    corner_l, corner_r = at_x(half_w), at_x(-half_w)
    contact = extras["contact"] * DM
    slit_y = lambda x: np.interp(np.clip(x, cx[0], cx[-1]), cx, cy)  # noqa: E731

    labels = np.zeros(len(pos), dtype=np.int8)
    zone = ((pos[head, 0] / (half_w * 1.25)) ** 2 + ((pos[head, 1] - slit_y(pos[head, 0])) / 0.2) ** 2 < 1.0) & (pos[head, 2] > nose_z_floor(pos, nose))
    lab = np.where(jaw[head] >= 0.5, LOWER_LIP, UPPER_LIP)
    labels[head[zone]] = lab[zone]
    for centre in (eye_l, eye_r):
        near = head[np.linalg.norm(pos[head, :2] - centre[:2], axis=1) < 0.22]
        near = near[pos[near, 2] > centre[2]]
        labels[near[pos[near, 1] >= centre[1]]] = UPPER_LID
        labels[near[pos[near, 1] < centre[1]]] = LOWER_LID

    def lid(centre):
        # MHR models the eyeball surface inside the eye opening as skin; the lid
        # margin is the nearest skin outside that sphere, not the sphere itself.
        outside = head[np.linalg.norm(pos[head] - centre, axis=1) > 1.06 * radius]
        return ict_mod.lid_margin(pos, outside, centre, radius)

    af = {
        "head": head, "eye_l": eye_l, "eye_r": eye_r, "nose": pos[nose],
        "corner_l": corner_l, "corner_r": corner_r, "contact": contact,
        "labels": labels, "lid_l": lid(eye_l), "lid_r": lid(eye_r),
    }
    return af, xf


def nose_z_floor(pos, nose):
    """Lip-zone vertices must face forward: behind this depth is cheek or ear."""
    return pos[nose, 2] - 0.75


def compute_arkit(mhr, head_w, extras, build_dir: Path):
    """Run the ICT registration and transfer. Returns (shapes, world, report)
    where shapes maps each ARKit name to {world vertex: delta (dm)}."""
    ict_mod = load_module(ROOT / "scripts" / "build-ict-expression-targets.py", "ict_transfer")
    ict = ict_mod.load_ict()
    deltas = {"jawOpen": ict_mod.load_ict_delta("jawOpen", len(ict["pos"]))}
    world = mhr_world(mhr, head_w, extras)
    af, xf = mhr_features(ict_mod, ict, deltas, world, mhr, extras)
    print(f"mhr world: {len(world['pos'])} vertices; head {len(af['head'])}; ict {len(ict['pos'])}", flush=True)
    warped, sim, _ = ict_mod.register(world, af, ict, xf)
    corr = ict_mod.build_correspondence(world, af, warped, xf["labels"], ict["tris"])
    front = world["pos"][af["head"], 2] > af["eye_l"][2] - 0.1
    resid = corr["dist"][front & np.isfinite(corr["dist"])]
    print(f"  face residual: median {np.median(resid) * 100:.2f} mm, p95 {np.percentile(resid, 95) * 100:.2f} mm", flush=True)
    shapes, stats = ict_mod.transfer_all(world, af, ict, sim, corr)
    if len(shapes) != 52:
        raise RuntimeError(f"expected the 52 ARKit shapes, built {len(shapes)}")
    report = {
        "similarity_scale": float(sim[0]),
        "face_residual_mm": {"median": round(float(np.median(resid)) * 100, 3), "p95": round(float(np.percentile(resid, 95)) * 100, 3)},
        "head_vertices": int(len(af["head"])),
        "ict_shapes": stats,
    }
    return shapes, world, af, report
