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
import os
import re
import sys
from pathlib import Path

# The outputs are committed and a clean-cache rebuild must reproduce them byte
# for byte. Repeated runs in one environment already agree; across hosts the
# BLAS and ATen kernels a library dispatches to (AVX2 or AVX-512, how many
# threads split a reduction) move floats by up to 0.4 micrometre. Pin one
# thread and the AVX2 code paths before numpy and torch load.
for _key, _value in (("OMP_NUM_THREADS", "1"), ("OPENBLAS_NUM_THREADS", "1"), ("MKL_NUM_THREADS", "1"),
                     ("OPENBLAS_CORETYPE", "Haswell"), ("MKL_CBWR", "AVX2"), ("ATEN_CPU_CAPABILITY", "avx2")):
    os.environ.setdefault(_key, _value)

import numpy as np  # noqa: E402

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

# Pose correctives: the clip poses the basis is fitted to (recorded in the live
# viewer by scripts/mhr-template-proof.mjs --poses) and how many morph targets
# carry it. scripts/measure-mhr-pose-correctives.py chose the count.
CLIP_POSES = ROOT / "scripts" / "data" / "mhr-clip-poses.json"
CORRECTIVE_TARGETS = 24
# Basis entries under this many metres at full weight are left out of the
# sparse morph accessors.
CORRECTIVE_FLOOR_M = 2e-5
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


# ---------------------------------------------------------------------------
# Identity basis, presets, shape sidecar
# ---------------------------------------------------------------------------

# Adult stature the two presets are scaled to (m). The MHR identity space has no
# sex or stature labels, so these are the usual adult means the order's presets
# need (WHO / CDC adult averages, rounded), applied as one uniform scale.
PRESET_STATURE = {"male": 1.756, "female": 1.629}
# Identity components (in model units, 1 = one sigma) the presets set. PC0 is
# body mass, PC1 is the sex axis (negative masculine, positive feminine); both
# were read off renders at +-3 sigma, see docs/realism/mhr-template.md.
PRESET_IDENTITY = {
    "bodyMasculine": ("male", {1: -1.2, 0: -0.3}),
    "bodyFeminine": ("female", {1: 1.2, 0: -0.6}),
}
ANCHOR_K = 8
IDENTITY_GROUPS = (("body", 0, 20), ("head", 20, 40), ("hands", 40, 45))


def load_forward(assets: Path):
    import torch
    from mhr.mhr import MHR

    torch.set_num_threads(1)
    model = MHR.from_files(folder=assets, device=torch.device("cpu"), lod=LOD, wants_pose_correctives=False)
    zero = torch.zeros(1, 204)

    def verts(identity):
        ident = torch.tensor(np.asarray(identity, dtype=np.float32)).reshape(1, 45)
        out, _ = model(ident, zero, None, apply_correctives=False)
        return out[0].detach().numpy().astype(np.float64)

    return verts


def identity_basis(forward):
    """Mean vertices and the 45 identity directions. The shape model is linear in
    the identity vector (verified to 0.002 mm on a random 1.5 sigma draw), so the
    basis is the response to each unit vector."""
    v0 = forward(np.zeros(45))
    basis = np.zeros((45, len(v0), 3))
    for k in range(45):
        e = np.zeros(45)
        e[k] = 1.0
        basis[k] = forward(e) - v0
    rng = np.random.default_rng(1)
    probe = rng.normal(size=45) * 1.5
    lin = v0 + np.tensordot(probe, basis, axes=1)
    linearity_mm = float(np.abs(lin - forward(probe)).max() * 10)
    if linearity_mm > 0.05:
        raise RuntimeError(f"MHR identity response is not linear enough for a sidecar ({linearity_mm:.3f} mm)")
    return v0, basis, linearity_mm


def quantise_basis(basis):
    scale = np.abs(basis).reshape(45, -1).max(1) / 32767.0
    q = np.round(basis / scale[:, None, None]).astype(np.int16)
    return q, scale.astype(np.float32)


def anchor_kernel(points, skin_pos, skin_ids):
    """For each generated-part vertex: the K nearest head-skin vertices and
    inverse-square distance weights. A part follows the face by this kernel, the
    same one the worker uses, so presets and identity changes agree."""
    from scipy.spatial import cKDTree

    d, i = cKDTree(skin_pos).query(points, k=ANCHOR_K)
    w = 1.0 / np.maximum(d, 1e-3) ** 2
    w /= w.sum(1, keepdims=True)
    return skin_ids[i].astype(np.int32), w.astype(np.float32)


# ICT-FaceKit ships its eyeLook shapes as lid deformation only (the eyeball
# vertices do not move in any of its 52 shapes), so the gaze shapes rotate the
# eyeballs here, about each eye centre. Degrees at weight 1; left is +X.
EYE_LOOK_DEG = {"Up": 22.0, "Down": 25.0, "In": 25.0, "Out": 30.0}


def eye_look_delta(shape_name, eye_cm, centres_cm, n_left):
    """Eyeball rotation delta (cm) for an ARKit eyeLook shape, zeros for any other.
    The gaze axis is +Z: pitch turns it about X, yaw about Y."""
    for kind, deg in EYE_LOOK_DEG.items():
        for side, eye in (("Left", "l"), ("Right", "r")):
            if shape_name != f"eyeLook{kind}{side}":
                continue
            theta = np.radians(deg)
            if kind == "Up":
                ang, axis = -theta, 0
            elif kind == "Down":
                ang, axis = theta, 0
            else:
                toward_x = (kind == "Out") == (eye == "l")  # out on the left eye is +X, in on the right eye too
                ang, axis = (theta if toward_x else -theta), 1
            c, s = np.cos(ang), np.sin(ang)
            rot = np.eye(3)
            if axis == 0:
                rot[1, 1], rot[1, 2], rot[2, 1], rot[2, 2] = c, -s, s, c
            else:
                rot[0, 0], rot[0, 2], rot[2, 0], rot[2, 2] = c, s, -s, c
            out = np.zeros_like(eye_cm)
            sel = slice(0, n_left) if eye == "l" else slice(n_left, len(eye_cm))
            c0 = centres_cm[eye]
            out[sel] = (eye_cm[sel] - c0) @ rot.T + c0 - eye_cm[sel]
            return out
    return np.zeros_like(eye_cm)


def stature(V):
    return float(V[:, 1].max() - V[:, 1].min())


def pc_table(basis):
    rows = []
    for k in range(45):
        mag = np.linalg.norm(basis[k], axis=1)
        group = next(g for g, a, b in IDENTITY_GROUPS if a <= k < b)
        rows.append({"index": k, "group": group, "rms_mm": round(float(np.sqrt((mag**2).mean()) * 10), 3),
                     "max_mm": round(float(mag.max() * 10), 2)})
    return rows


# ---------------------------------------------------------------------------
# Pose correctives
# ---------------------------------------------------------------------------
#
# MHR adds learned pose correctives to the rest mesh before skinning: features
# are the 6D rotation (first two columns of the joint's parameter rotation,
# minus identity) of its 125 local joints, then a sparse 750 -> 3000 layer, a
# ReLU, and 3000 vertex blendshapes. Neither layer has a bias, so the rest pose
# gets exactly no correction.
#
# The template's bones carry no bind rotation, so a clip's local bone
# quaternions give every bone's world rotation change D_b. An MHR joint j
# folded onto canonical bone o(j) turns with it, so its world rotation is
# D_o(j) Wb_j (Wb_j its bind world rotation) and its parameter rotation is
# Wb_j^T D_o(p)^T D_o(j) Wb_j, p its parent. A joint that folds onto the same
# bone as its parent gets identity. Checked against MHR's own joint parameters
# to 3e-7 on random poses.


def canonical_name(name):
    """A bone name as GLTFLoader leaves it (mixamorigHips) or as written (mixamorig:Hips)."""
    return re.sub(r"^mixamorig:?", "", name)


def quat_to_mat(q):
    x, y, z, w = (q[..., i] for i in range(4))
    return np.stack([
        np.stack([1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], -1),
        np.stack([2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], -1),
        np.stack([2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)], -1),
    ], -2)


def corrective_joints(mhr, owner):
    """For each of MHR's 125 local joints that can turn on the template: its
    feature slot, its bind world rotation, and the canonical bones it and its
    parent fold onto. Joints that fold onto their parent's bone never move."""
    bp = np.asarray(mhr["character"].bind_pose, dtype=np.float64)
    Wb = bp[:, :3, :3] / np.linalg.norm(bp[:, :3, 0], axis=1)[:, None, None]
    par = mhr["joint_parents"]
    out = []
    for j in range(2, len(par)):
        if owner[j] != owner[par[j]]:
            out.append({"slot": j - 2, "joint": mhr["joint_names"][j], "bind": Wb[j], "bone": owner[j], "parent_bone": owner[par[j]]})
    return out


def pose_features(quats, parent_idx, joints):
    """(N, 52, 4) local bone quaternions (xyzw) -> (N, 750) corrective features."""
    R = quat_to_mat(np.asarray(quats, dtype=np.float64))
    D = np.empty_like(R)
    for b, p in enumerate(parent_idx):
        D[:, b] = R[:, b] if p < 0 else D[:, p] @ R[:, b]
    feats = np.zeros((len(R), 125, 6))
    for jt in joints:
        Rj = jt["bind"].T @ np.swapaxes(D[:, jt["parent_bone"]], 1, 2) @ D[:, jt["bone"]] @ jt["bind"]
        feats[:, jt["slot"]] = np.stack([Rj[:, 0, 0] - 1, Rj[:, 1, 0], Rj[:, 2, 0], Rj[:, 0, 1], Rj[:, 1, 1] - 1, Rj[:, 2, 1]], -1)
    return feats.reshape(len(R), 750)


def load_correctives(assets: Path):
    """MHR's corrective network: W1 (3000, 750) and the blendshapes (3000, V*3) in cm."""
    act = np.load(assets / "corrective_activation.npz")
    W1 = np.zeros(act["posedirs_sparse_mask"].shape, dtype=np.float64)
    rows, cols = act["0.sparse_indices"]
    W1[rows, cols] = act["0.sparse_weight"]
    W2 = np.load(assets / f"corrective_blendshapes_lod{LOD}.npz")["corrective_blendshapes"]
    return W1, W2.reshape(W2.shape[0], -1)


def load_clip_poses(path: Path, bones):
    """The clip poses scripts/mhr-template-proof.mjs --poses recorded, reordered
    to `bones`: {clip: (N, 52, 4)}."""
    data = json.loads(Path(path).read_text())
    order = [data["bones"].index(next(n for n in data["bones"] if canonical_name(n) == b)) for b in bones]
    return {clip: np.asarray(p, dtype=np.float64).reshape(len(p), -1, 4)[:, order] for clip, p in data["clips"].items()}


def corrective_basis(X, k):
    """The k leading right singular vectors of X (N poses x V*3), from the eigen-
    decomposition of the N x N Gram matrix (N is a few hundred, V*3 is 55k), with
    the largest entry of every vector made positive so the signs are fixed."""
    w, V = np.linalg.eigh(X @ X.T)
    order = np.argsort(-w, kind="stable")[:k]
    U = (V[:, order].T @ X) / np.sqrt(w[order])[:, None]
    U *= np.sign(U[np.arange(len(U)), np.abs(U).argmax(1)])[:, None]
    return U


def fit_pose_correctives(assets: Path, mhr, owner, bones, parent_idx, n_targets):
    """MHR's corrective network restricted to the joints the template can turn,
    and an n_targets basis of what it does to the mesh over the recorded clip
    poses. The runtime (src/pose-correctives.js) runs the restricted network and
    projects its output onto the basis: weights = M relu(W1 x), where M is the
    basis times the blendshape matrix, so a pose outside the fitted set still
    gets the exact projection of its own correction."""
    joints = corrective_joints(mhr, owner)
    W1, W2 = load_correctives(assets)
    cols = [6 * jt["slot"] + k for jt in joints for k in range(6)]
    W1a = W1[:, cols]
    live = np.flatnonzero(np.abs(W1a).sum(1) > 0)
    W1a, W2a = W1a[live], W2[live]
    clips = load_clip_poses(CLIP_POSES, bones)
    quats = np.vstack(list(clips.values()))
    h = np.maximum(pose_features(quats, parent_idx, joints)[:, cols] @ W1a.T, 0.0)
    X = (h.astype(np.float32) @ W2a).astype(np.float64)  # (N, V*3) cm
    U = corrective_basis(X, n_targets)
    C = X @ U.T
    scale = np.abs(C).max(0)  # weights span [-1, 1] over the clips
    M = (U @ W2a.T.astype(np.float64)) / scale[:, None]  # (K, H)
    res = X - C @ U
    res_mm = np.linalg.norm(res.reshape(len(X), -1, 3), axis=2) * 10
    full_mm = np.linalg.norm(X.reshape(len(X), -1, 3), axis=2) * 10
    nz = W1a != 0
    row_ptr = np.concatenate([[0], np.cumsum(nz.sum(1))]).astype(np.uint32)
    rr, cc = np.nonzero(nz)
    # Reference poses for the runtime test: the pose with the largest correction in each clip.
    reference, start = [], 0
    for clip, q in clips.items():
        i = start + int(full_mm[start:start + len(q)].max(1).argmax())
        reference.append({"clip": clip, "pose": [round(float(v), 6) for v in quats[i].ravel()],
                          "weights": [round(float(v), 7) for v in (M @ h[i])]})
        start += len(q)
    return {
        "targets": (U * scale[:, None]).reshape(n_targets, -1, 3) * 0.01,  # (K, V, 3) m at weight 1
        "joints": [[int(jt["bone"]), int(jt["parent_bone"])] for jt in joints],
        "bind": np.stack([jt["bind"] for jt in joints]).astype(np.float32),
        "row_ptr": row_ptr, "cols": cc.astype(np.uint16), "weights": W1a[rr, cc].astype(np.float32),
        "basis": M.astype(np.float32), "hidden": int(len(live)),
        "reference": reference,
        "report": {"poses": int(len(X)), "clips": {c: len(q) for c, q in clips.items()},
                   "joints": len(joints), "hidden_units": int(len(live)), "targets": int(n_targets),
                   "max_correction_mm": round(float(full_mm.max()), 3),
                   "residual_max_mm": round(float(res_mm.max()), 3),
                   "residual_p99_mm": round(float(np.percentile(res_mm.max(0), 99)), 3)},
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cache", required=True, help="the directory scripts/fetch-mhr-assets.mjs filled")
    ap.add_argument("--out", help="build directory (default <cache>/build)")
    args = ap.parse_args()
    cache = Path(args.cache).resolve()
    assets = cache / "src" / "assets"
    build = Path(args.out).resolve() if args.out else cache / "build"
    build.mkdir(parents=True, exist_ok=True)
    TEMPLATES.mkdir(parents=True, exist_ok=True)

    mhr = load_mhr(assets)
    bones, parent_idx, bone_world, Wc, owner = canonical_rig(mhr)
    joints4, weights4 = top4(Wc)
    head_w = head_weight(mhr)
    skin_parts, is_head = build_skin_parts(mhr, head_w, joints4, weights4)
    extras = build_extras(mhr, head_w)
    print(f"LOD{LOD}: {len(mhr['V'])} vertices, {len(mhr['F'])} triangles, {len(bones)} bones", flush=True)

    shapes, world, af, arkit_report = compute_arkit(mhr, head_w, extras, build)
    groups = world["groups"]
    n_skin = len(mhr["V"])

    floor_shift = float(-mhr["V"][:, 1].min())  # cm: feet on y = 0
    shift = np.array([0.0, floor_shift, 0.0])
    to_m = lambda p: (np.asarray(p) + shift) * 0.01  # noqa: E731

    # --- generated parts, in MHR cm, with the morph-world index of each vertex
    eye_pos = np.vstack([extras["eye_geom"][s][0] for s in ("l", "r")])
    eye_unit = np.vstack([extras["eye_geom"][s][1] for s in ("l", "r")])
    n_l = len(extras["eye_geom"]["l"][0])
    eye_tris = np.vstack([extras["eye_geom"]["l"][2], extras["eye_geom"]["r"][2] + n_l])
    up_pts, up_tris = extras["teeth_upper"]
    lo_pts, lo_tris = extras["teeth_lower"]
    teeth_pos = np.vstack([up_pts, lo_pts])
    teeth_tris = np.vstack([up_tris, lo_tris + len(up_pts)])
    tongue_pos, _, tongue_tris = extras["tongue"]
    cav_pos, _, cav_tris = extras["cavity"]
    lower_world = groups["helper-lower-teeth"]  # lower teeth first, then the cavity
    gen = {
        "Eyes": {"pos": eye_pos, "tris": eye_tris, "uv": eye_uv(eye_unit), "normals": eye_unit,
                 "world": np.concatenate([groups["helper-l-eye"], groups["helper-r-eye"]])},
        "Teeth": {"pos": teeth_pos, "tris": teeth_tris,
                  "world": np.concatenate([groups["helper-upper-teeth"], lower_world[: len(lo_pts)]])},
        "Tongue": {"pos": tongue_pos, "tris": tongue_tris, "world": groups["helper-tongue"]},
        "Mouth": {"pos": cav_pos, "tris": cav_tris, "world": lower_world[len(lo_pts):]},
    }
    for g in gen.values():
        if "normals" not in g:
            g["normals"] = vertex_normals(g["pos"], g["tris"])

    # The cavity's upper wall must stay still when the jaw drops: fade its
    # expression deltas from 0 at the top to 1 at the bottom.
    cav_y = cav_pos[:, 1]
    ramp = (cav_y.max() - cav_y) / (cav_y.max() - cav_y.min())
    cavity_follow = smoothstep((ramp - 0.2) / 0.6)

    head_bone = bones.index("Head")
    arrays = {}

    def emit(key, arr):
        arr = np.ascontiguousarray(arr)
        (build / f"{key}.bin").write_bytes(arr.tobytes())
        arrays[key] = {"file": f"{key}.bin", "dtype": str(arr.dtype), "shape": list(arr.shape)}
        return key

    # --- identity basis, kernels, presets
    forward = load_forward(assets)
    v0, basis, linearity_mm = identity_basis(forward)
    if np.abs(v0 - mhr["V"]).max() > 1e-3:
        raise RuntimeError("the forward pass rest mesh disagrees with the FBX mesh")
    head_ids = np.flatnonzero(head_w >= HEAD_SPLIT_WEIGHT)
    kernels = {}
    for name, g in gen.items():
        kernels[name] = anchor_kernel(g["pos"], v0[head_ids], head_ids)
    q, q_scale = quantise_basis(basis)

    def preset_positions(identity, scale):
        """Rest positions (cm, floor-shifted) of every part for an identity vector and a uniform scale."""
        skin = v0 + np.tensordot(identity, basis, axes=1)
        out = {"skin": (skin + shift) * scale}
        delta = skin - v0
        for name, g in gen.items():
            idx, w = kernels[name]
            out[name] = (g["pos"] + (delta[idx] * w[:, :, None]).sum(1) + shift) * scale
        return out

    rest = {"skin": v0 + shift}
    for name, g in gen.items():
        rest[name] = g["pos"] + shift
    presets = {"neutral": {"morphs": {}, "offsetY": 0.0, "joints": None}}
    preset_deltas = {}
    stature_report = {}
    for morph, (kind, pcs) in PRESET_IDENTITY.items():
        ident = np.zeros(45)
        for k, v in pcs.items():
            ident[k] = v
        raw = preset_positions(ident, 1.0)["skin"]
        scale = PRESET_STATURE[kind] / (stature(raw) * 0.01)
        pos = preset_positions(ident, scale)
        preset_deltas[morph] = {k: (pos[k] - rest[k]) * 0.01 for k in pos}
        offset = (rest["skin"][:, 1].min() - pos["skin"][:, 1].min()) * 0.01
        joints = (bone_world + shift) * scale * 0.01
        joints[:, 1] += offset
        presets[kind] = {"morphs": {morph: 1.0}, "offsetY": round(float(offset), 6),
                         "joints": [[round(float(x), 6) for x in j] for j in joints]}
        stature_report[kind] = {"identity": {str(k): v for k, v in pcs.items()}, "scale": round(float(scale), 5),
                                "stature_m": round(stature(pos["skin"]) * 0.01, 4)}
    neutral_joints = (bone_world + shift) * 0.01
    presets["neutral"]["joints"] = [[round(float(x), 6) for x in j] for j in neutral_joints]

    # --- the part table for the node builder
    parts = {}
    for name in ("Body", "Head"):
        p = skin_parts[name]
        entry = {
            "positions": emit(f"{name}_pos", (to_m(v0[p["src"]])).astype(np.float32)),
            "normals": emit(f"{name}_nrm", p["normals"].astype(np.float32)),
            "uv": emit(f"{name}_uv", p["uv"].astype(np.float32)),
            "joints": emit(f"{name}_joints", p["joints"].astype(np.uint8)),
            "weights": emit(f"{name}_weights", p["weights"].astype(np.float32)),
            "indices": emit(f"{name}_idx", p["tris"].astype(np.uint32).ravel()),
            "morphs": {},
            "material": "MHR_Skin",
        }
        parts[name] = entry
    for name, g in gen.items():
        n = len(g["pos"])
        j = np.zeros((n, 4), dtype=np.uint8)
        j[:, 0] = head_bone
        w = np.zeros((n, 4), dtype=np.float32)
        w[:, 0] = 1.0
        entry = {
            "positions": emit(f"{name}_pos", to_m(g["pos"]).astype(np.float32)),
            "normals": emit(f"{name}_nrm", g["normals"].astype(np.float32)),
            "joints": emit(f"{name}_joints", j),
            "weights": emit(f"{name}_weights", w),
            "indices": emit(f"{name}_idx", g["tris"].astype(np.uint32).ravel()),
            "morphs": {},
            "material": {"Eyes": "MHR_Eye", "Teeth": "MHR_Teeth", "Tongue": "MHR_Tongue", "Mouth": "MHR_Mouth"}[name],
        }
        if "uv" in g:
            entry["uv"] = emit(f"{name}_uv", g["uv"].astype(np.float32))
        parts[name] = entry

    def sparse(part, morph, delta_m):
        mag = np.linalg.norm(delta_m, axis=1)
        keep = np.flatnonzero(mag > 1e-6)
        if len(keep) == 0:
            return
        parts[part]["morphs"][morph] = {
            "indices": emit(f"{part}_{morph}_i", keep.astype(np.uint32)),
            "deltas": emit(f"{part}_{morph}_d", delta_m[keep].astype(np.float32)),
        }

    # ARKit shapes: world-index deltas (dm) to per-part deltas (m)
    head_src = skin_parts["Head"]["src"]
    for name, vertex_delta in shapes.items():
        dense = np.zeros((len(world["pos"]), 3))
        for v, d in vertex_delta.items():
            dense[v] = d
        dense *= 0.1
        sparse("Head", name, dense[head_src])
        for part, g in gen.items():
            d = dense[g["world"]]
            if part == "Mouth":
                d = d * cavity_follow[:, None]
            if part == "Eyes":
                d = d + eye_look_delta(name, g["pos"], extras["eyes"]["centres"], n_l) * 0.01
            sparse(part, name, d)
    # Presets: dense over every part
    for morph, deltas in preset_deltas.items():
        sparse("Body", morph, deltas["skin"][skin_parts["Body"]["src"]])
        sparse("Head", morph, deltas["skin"][head_src])
        for part in gen:
            sparse(part, morph, deltas[part])

    # Pose correctives: K morph targets on the skin and the network that weighs them.
    pc = fit_pose_correctives(assets, mhr, owner, bones, parent_idx, CORRECTIVE_TARGETS)
    corrective_names = [f"corrective_{k:02d}" for k in range(CORRECTIVE_TARGETS)]
    for k, name in enumerate(corrective_names):
        delta = pc["targets"][k]
        delta = np.where(np.linalg.norm(delta, axis=1, keepdims=True) >= CORRECTIVE_FLOOR_M, delta, 0.0)
        sparse("Body", name, delta[skin_parts["Body"]["src"]])
        sparse("Head", name, delta[head_src])
    pose_correctives = {
        "targets": corrective_names, "joints": pc["joints"], "hidden": pc["hidden"],
        "bind": emit("pc_bind", pc["bind"]), "rowPtr": emit("pc_row_ptr", pc["row_ptr"]),
        "cols": emit("pc_cols", pc["cols"]), "weights": emit("pc_weights", pc["weights"]),
        "basis": emit("pc_basis", pc["basis"]), "reference": pc["reference"],
    }
    print(f"pose correctives: {pc['report']}", flush=True)

    # --- shape sidecar for the worker (no mhr_model.pt needed)
    side = {
        "mean_cm": v0.astype(np.float32), "basis_q": q, "basis_scale": q_scale,
        "floor_shift_cm": np.float32(floor_shift),
        "src_Body": skin_parts["Body"]["src"].astype(np.int32), "src_Head": head_src.astype(np.int32),
    }
    for name in gen:
        side[f"anchor_idx_{name}"], side[f"anchor_w_{name}"] = kernels[name]
        side[f"part_cm_{name}"] = gen[name]["pos"].astype(np.float32)
    np.savez_compressed(TEMPLATES / "mhr_shape.npz", **side)

    sph = extras["eyes"]
    anchors = {
        "noseTip": to_m(af["nose"] * 10),
        "mouthCornerLeft": to_m(af["corner_l"] * 10),
        "mouthCornerRight": to_m(af["corner_r"] * 10),
        "eyeLeft": to_m(sph["centres"]["l"] + np.array([0, 0, sph["surface_radius"] * 0.85])),
        "eyeRight": to_m(sph["centres"]["r"] + np.array([0, 0, sph["surface_radius"] * 0.85])),
    }
    manifest = {
        "lod": LOD,
        "bones": bones,
        "bone_parents": parent_idx,
        "bone_world_m": [[round(float(x), 6) for x in j] for j in neutral_joints],
        "parts": parts,
        "arrays": arrays,
        "anchors": {k: [round(float(x), 6) for x in v] for k, v in anchors.items()},
        "presets": presets,
        "pose_correctives": pose_correctives,
        "eye": {"radius_m": round(float(sph["radius"]) * 0.01, 6)},
        "mhr": {
            "sidecar": "mhr_shape.npz",
            "units": "centimetres in the sidecar; the GLB is metres",
            "identity_groups": {g: [a, b] for g, a, b in IDENTITY_GROUPS},
            "vertex_count": int(n_skin),
        },
        "report": {"arkit": arkit_report, "linearity_mm": round(linearity_mm, 5), "pc_table": pc_table(basis),
                   "stature": stature_report, "floor_shift_cm": round(floor_shift, 4),
                   "basis_quantisation_max_mm": round(float(q_scale.max() * 0.5 * 10), 5),
                   "pose_correctives": pc["report"]},
    }
    (build / "manifest.json").write_text(json.dumps(manifest, indent=1, sort_keys=True))
    print(f"wrote {build / 'manifest.json'} and {TEMPLATES / 'mhr_shape.npz'} "
          f"({(TEMPLATES / 'mhr_shape.npz').stat().st_size / 1e6:.2f} MB)", flush=True)


if __name__ == "__main__":
    main()
