"""
Unit tests for the pure glTF pipeline in garment_glb.py: no GPU, no network,
no GCP. Runs as a Docker build gate (see Dockerfile) and locally:

    python3 workers/garment-forge/test_garment_glb.py

Covers, in pipeline order:
  - bone-name canonicalization (the Mixamo-scope port),
  - slot placement math (scale + translation into the slot box),
  - scene composition (garment + reference body, names preserved, textures
    survive the trimesh round-trip),
  - garment extraction from a rigged composite (body stripped, buffer
    repacked, joints canonicalized, garment texture kept),
  - skin statistics / coverage / occludes derivation,
  - the per-slot fit rules (scale, position, orientation, anchor bones,
    triangle and texture budgets),
  - all 6 manifest validation rules, each failing for its own reason.
"""

from __future__ import annotations

import io
import struct
import sys

import numpy as np
import pygltflib
import trimesh
from PIL import Image

from canonical_bones import canonicalize_bone_name
from garment_glb import (
    GARMENT_PREFIX,
    MIN_BIND_COVERAGE,
    REFBODY_PREFIX,
    SLOT_ANCHORS,
    SLOT_BOXES,
    SPEC_URI,
    TEXTURE_MAX_PX,
    TRIANGLE_BUDGET,
    anchor_share,
    assert_slot_fit,
    build_manifest,
    compose_scene,
    derive_occludes,
    extract_garment,
    garment_placement,
    sha256_hex,
    skin_stats,
    slugify,
    validate_manifest,
    weighted_bones,
)

PASS = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS
    if not condition:
        print(f"FAIL  {name}  {detail}")
        sys.exit(1)
    PASS += 1
    print(f"ok    {name}")


# ── fixtures ────────────────────────────────────────────────────────────────

def textured_box_glb() -> bytes:
    """A box with a real baseColorTexture, exported through trimesh."""
    mesh = trimesh.creation.box(extents=(1.0, 2.0, 0.5))
    img = Image.new("RGB", (8, 8), (200, 40, 40))
    uv = np.zeros((len(mesh.vertices), 2), dtype=np.float64)
    mesh.visual = trimesh.visual.TextureVisuals(
        uv=uv, material=trimesh.visual.material.PBRMaterial(baseColorTexture=img))
    scene = trimesh.Scene()
    scene.add_geometry(mesh, node_name="src", geom_name="src")
    return scene.export(file_type="glb")


def plain_body_glb() -> bytes:
    scene = trimesh.Scene()
    scene.add_geometry(trimesh.creation.capsule(radius=0.2, height=1.2),
                       node_name="body", geom_name="body")
    return scene.export(file_type="glb")


def _pack_floats(values) -> bytes:
    return struct.pack(f"<{len(values)}f", *values)


def build_rigged_composite(garment_joint_weights, body_texture: bool = True,
                           texture_size: tuple[int, int] = (4, 4)) -> bytes:
    """A minimal rigged composite the way model-rig would emit it: a mixamorig
    joint chain, one skin, a `garment_0` mesh and a `refbody_0` mesh, both
    skinned, the garment with a real embedded texture.

    garment_joint_weights: list of (joint_index, weight) rows, one per garment
    vertex (3 vertices required), letting tests steer coverage/occludes.
    texture_size: (width, height) of the garment's embedded PNG.
    """
    glb = pygltflib.GLTF2()
    blob = bytearray()

    def append_view(data: bytes, target=None) -> int:
        while len(blob) % 4:
            blob.append(0)
        view = pygltflib.BufferView(buffer=0, byteOffset=len(blob), byteLength=len(data))
        if target is not None:
            view.target = target
        blob.extend(data)
        glb.bufferViews.append(view)
        return len(glb.bufferViews) - 1

    def add_accessor(view, comp, count, typ, mn=None, mx=None) -> int:
        acc = pygltflib.Accessor(bufferView=view, componentType=comp, count=count, type=typ)
        if mn is not None:
            acc.min, acc.max = mn, mx
        glb.accessors.append(acc)
        return len(glb.accessors) - 1

    # Joints: Hips(0) → Spine(1) → LeftArm(2), plus a helper the canonical set
    # lacks (3) to exercise unresolved-mass accounting.
    joint_names = ["mixamorig:Hips", "mixamorig:Spine", "mixamorig:LeftArm",
                   "mixamorig:WeirdHelper"]
    for i, name in enumerate(joint_names):
        glb.nodes.append(pygltflib.Node(name=name, translation=[0, 0.3 * i, 0]))
    glb.nodes[0].children = [1]
    glb.nodes[1].children = [2, 3]

    ibm = np.tile(np.eye(4, dtype=np.float32).T.reshape(-1), (len(joint_names), 1))
    ibm_acc = add_accessor(append_view(ibm.tobytes()), 5126, len(joint_names), "MAT4")
    glb.skins.append(pygltflib.Skin(joints=[0, 1, 2, 3], inverseBindMatrices=ibm_acc,
                                    skeleton=0))

    def add_skinned_mesh(name: str, rows, material=None) -> int:
        pos = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0]], dtype=np.float32)
        pos_acc = add_accessor(append_view(pos.tobytes(), 34962), 5126, 3, "VEC3",
                               mn=pos.min(axis=0).tolist(), mx=pos.max(axis=0).tolist())
        joints = np.zeros((3, 4), dtype=np.uint8)
        weights = np.zeros((3, 4), dtype=np.float32)
        for vi, (ji, w) in enumerate(rows):
            joints[vi, 0] = ji
            weights[vi, 0] = w
            rest = 1.0 - w
            if rest > 0:
                joints[vi, 1] = 0
                weights[vi, 1] = rest
        j_acc = add_accessor(append_view(joints.tobytes(), 34962), 5121, 3, "VEC4")
        w_acc = add_accessor(append_view(weights.tobytes(), 34962), 5126, 3, "VEC4")
        idx = np.array([0, 1, 2], dtype=np.uint16)
        i_acc = add_accessor(append_view(idx.tobytes(), 34963), 5123, 3, "SCALAR")
        prim = pygltflib.Primitive(
            attributes=pygltflib.Attributes(POSITION=pos_acc, JOINTS_0=j_acc,
                                            WEIGHTS_0=w_acc),
            indices=i_acc, material=material)
        glb.meshes.append(pygltflib.Mesh(name=name, primitives=[prim]))
        node = pygltflib.Node(name=name, mesh=len(glb.meshes) - 1, skin=0)
        glb.nodes.append(node)
        return len(glb.nodes) - 1

    # Garment texture: a real PNG embedded in the buffer.
    png = io.BytesIO()
    Image.new("RGB", texture_size, (10, 200, 10)).save(png, format="PNG")
    img_view = append_view(png.getvalue())
    glb.images.append(pygltflib.Image(bufferView=img_view, mimeType="image/png"))
    glb.samplers.append(pygltflib.Sampler())
    glb.textures.append(pygltflib.Texture(source=0, sampler=0))
    glb.materials.append(pygltflib.Material(
        name="garment-mat",
        pbrMetallicRoughness=pygltflib.PbrMetallicRoughness(
            baseColorTexture=pygltflib.TextureInfo(index=0))))

    # Body texture: a second PNG that extraction must drop.
    body_mat = None
    if body_texture:
        png2 = io.BytesIO()
        Image.new("RGB", (4, 4), (10, 10, 200)).save(png2, format="PNG")
        img_view2 = append_view(png2.getvalue())
        glb.images.append(pygltflib.Image(bufferView=img_view2, mimeType="image/png"))
        glb.textures.append(pygltflib.Texture(source=1, sampler=0))
        glb.materials.append(pygltflib.Material(
            name="body-mat",
            pbrMetallicRoughness=pygltflib.PbrMetallicRoughness(
                baseColorTexture=pygltflib.TextureInfo(index=1))))
        body_mat = 1

    garment_node = add_skinned_mesh(f"{GARMENT_PREFIX}_0", garment_joint_weights, 0)
    body_node = add_skinned_mesh(f"{REFBODY_PREFIX}_0",
                                 [(0, 1.0), (0, 1.0), (1, 1.0)], body_mat)

    glb.scenes.append(pygltflib.Scene(nodes=[0, garment_node, body_node]))
    glb.scene = 0
    glb.buffers.append(pygltflib.Buffer(byteLength=len(blob)))
    glb.set_binary_blob(bytes(blob))
    out = glb.save_to_bytes()
    return b"".join(out) if isinstance(out, (list, tuple)) else out


# ── canonicalization ────────────────────────────────────────────────────────

check("mixamorig namespace strips", canonicalize_bone_name("mixamorig:LeftArm") == "LeftArm")
check("numbered namespace strips", canonicalize_bone_name("mixamorig1:Spine2") == "Spine2")
check("glued mixamo prefix strips", canonicalize_bone_name("mixamorigRightFoot") == "RightFoot")
check("canonical passes through", canonicalize_bone_name("LeftHandIndex2") == "LeftHandIndex2")
check("separators normalize", canonicalize_bone_name("left_fore_arm") == "LeftForeArm")
check("non-humanoid rejects", canonicalize_bone_name("tentacle_tip") is None)

# ── placement ───────────────────────────────────────────────────────────────

box_glb = textured_box_glb()
loaded = trimesh.load(io.BytesIO(box_glb), file_type="glb", process=False)
meshes = [g.copy() for g in loaded.geometry.values()]
placement = garment_placement(meshes, "top")
placed = meshes[0].copy()
placed.apply_transform(placement)
top = SLOT_BOXES["top"]
height = placed.bounds[1][1] - placed.bounds[0][1]
center_y = (placed.bounds[1][1] + placed.bounds[0][1]) / 2
check("placement fits slot height", abs(height - top["size"][1]) < 1e-6, f"height={height}")
check("placement centers on slot", abs(center_y - top["center"][1]) < 1e-6, f"cy={center_y}")

# Footwear is depth-fit: a pair whose shoes nearly touch must size by foot
# length, not by the (meaningless) pair width. Two 0.1-wide boxes 0.02 apart,
# each 0.5 long in z: after placement the pair depth equals the slot's z size
# regardless of the tiny pair width.
shoe_l = trimesh.creation.box(extents=(0.1, 0.1, 0.5))
shoe_l.apply_translation((-0.06, 0.0, 0.0))
shoe_r = trimesh.creation.box(extents=(0.1, 0.1, 0.5))
shoe_r.apply_translation((0.06, 0.0, 0.0))
foot_place = garment_placement([shoe_l, shoe_r], "footwear")
pair = [m.copy() for m in (shoe_l, shoe_r)]
for m in pair:
    m.apply_transform(foot_place)
lo = np.min([m.bounds[0] for m in pair], axis=0)
hi = np.max([m.bounds[1] for m in pair], axis=0)
foot_box = SLOT_BOXES["footwear"]
check("footwear fits by depth", abs((hi[2] - lo[2]) - foot_box["size"][2]) < 1e-6,
      f"depth={hi[2] - lo[2]}")
check("footwear pair stays narrow (no width blow-up)", (hi[0] - lo[0]) < 0.30,
      f"width={hi[0] - lo[0]}")

# snap_pair_to_feet: each shoe lands centered on its foot; a single component
# (one shoe, fused sandals) is left alone.
from garment_glb import FOOT_CENTERS_X, snap_pair_to_feet  # noqa: E402
snapped = snap_pair_to_feet([m.copy() for m in pair])
sn_left = [c for c in snapped if c.centroid[0] < 0]
sn_right = [c for c in snapped if c.centroid[0] >= 0]
lx = (min(c.bounds[0][0] for c in sn_left) + max(c.bounds[1][0] for c in sn_left)) / 2
rx = (min(c.bounds[0][0] for c in sn_right) + max(c.bounds[1][0] for c in sn_right)) / 2
check("left shoe snaps to left foot", abs(lx - FOOT_CENTERS_X[0]) < 1e-6, f"lx={lx}")
check("right shoe snaps to right foot", abs(rx - FOOT_CENTERS_X[1]) < 1e-6, f"rx={rx}")
single = trimesh.creation.box(extents=(0.1, 0.1, 0.3))
check("single component is not snapped",
      snap_pair_to_feet([single.copy()])[0].centroid[0] == single.centroid[0])

# Hair anchors its TOP to the crown, so length hangs down the back instead of
# floating above the head, and a wildly out-of-proportion mesh is REFUSED
# rather than published. Both reproduce the live 2026-07-27 defect: a
# "long straight black hair" mesh that came out 1.43 m deep and reached 36 cm
# above the crown (gait p95 53 cm off the body).
from garment_glb import assert_plausible_extents  # noqa: E402

hair_box = SLOT_BOXES["hair"]
crown = hair_box["center"][1] + hair_box["size"][1] / 2

long_hair = trimesh.creation.box(extents=(0.30, 0.60, 0.20))
hp = garment_placement([long_hair], "hair")
placed_hair = long_hair.copy()
placed_hair.apply_transform(hp)
check("hair top anchors to the crown",
      abs(placed_hair.bounds[1][1] - crown) < 1e-6, f"top={placed_hair.bounds[1][1]}")
check("hair length hangs below the crown",
      placed_hair.bounds[0][1] < crown, f"bottom={placed_hair.bounds[0][1]}")
check("in-envelope hair is accepted",
      assert_plausible_extents([long_hair], "hair", hp) is not None)

# The real defect: width-fit is satisfied exactly, but depth is ~5x its
# envelope, so the mesh must be refused with the measurement.
runaway = trimesh.creation.box(extents=(0.30, 0.90, 1.45))
runaway_place = garment_placement([runaway], "hair")
try:
    assert_plausible_extents([runaway], "hair", runaway_place)
    check("runaway hair is refused", False, "no exception raised")
except ValueError as exc:
    check("runaway hair is refused", "out of proportion" in str(exc))
    check("refusal names the offending axis and number",
          "z=" in str(exc) and "max" in str(exc), str(exc)[:90])

# Headwear is contain-fit: a cap with a deep brim (depth 2x width) must be
# bounded by the box on EVERY axis, so depth becomes the limiting dimension
# and the width scales down with it instead of blowing the brim past the face.
cap = trimesh.creation.box(extents=(1.0, 0.9, 2.0))
head_place = garment_placement([cap], "headwear")
placed_cap = cap.copy()
placed_cap.apply_transform(head_place)
head_box = SLOT_BOXES["headwear"]
cap_ext = placed_cap.bounds[1] - placed_cap.bounds[0]
check("headwear contained on depth", abs(cap_ext[2] - head_box["size"][2]) < 1e-6,
      f"depth={cap_ext[2]}")
check("headwear width shrinks with depth", cap_ext[0] <= head_box["size"][0] + 1e-9,
      f"width={cap_ext[0]}")

# ── composition ─────────────────────────────────────────────────────────────

composite = compose_scene(box_glb, plain_body_glb(), "top")
comp_glb = pygltflib.GLTF2.load_from_bytes(composite)
names = sorted(m.name or "" for m in comp_glb.meshes)
check("composite keeps both parts",
      any(n.startswith(GARMENT_PREFIX) for n in names)
      and any(n.startswith(REFBODY_PREFIX) for n in names), str(names))
check("composite garment textured", len(comp_glb.images) >= 1)

# ── extraction ──────────────────────────────────────────────────────────────

# Garment weighted: Spine 100%, Spine 80%/Hips 20%, LeftArm 100%.
rigged = build_rigged_composite([(1, 1.0), (1, 0.8), (2, 1.0)])
garment_only = extract_garment(rigged)
out = pygltflib.GLTF2.load_from_bytes(garment_only)

check("extraction drops body mesh",
      [m.name for m in out.meshes] == [f"{GARMENT_PREFIX}_0"],
      str([m.name for m in out.meshes]))
check("extraction keeps the skin", len(out.skins) == 1)
check("extraction drops body texture", len(out.images) == 1 and len(out.materials) == 1,
      f"images={len(out.images)} materials={len(out.materials)}")
check("extraction shrinks the buffer", len(garment_only) < len(rigged))
joint_names = [out.nodes[j].name for j in out.skins[0].joints]
check("joints canonicalized", joint_names[:3] == ["Hips", "Spine", "LeftArm"],
      str(joint_names))
check("unmappable joint keeps its name", joint_names[3] == "mixamorig:WeirdHelper")
kept_png = None
for img in out.images:
    view = out.bufferViews[img.bufferView]
    blob = out.binary_blob()
    kept_png = bytes(blob[view.byteOffset:view.byteOffset + view.byteLength])
check("kept texture is the garment's",
      kept_png is not None and Image.open(io.BytesIO(kept_png)).getpixel((0, 0))[1] > 150)

# ── stats / coverage / occludes ─────────────────────────────────────────────

stats = skin_stats(garment_only)
check("full coverage when all joints resolve", abs(stats["coverage"] - 1.0) < 1e-9,
      f"coverage={stats['coverage']}")
occ = derive_occludes(stats["bone_mass"], stats["total_mass"])
check("occludes torso from Spine mass", "torso" in occ, str(occ))
check("occludes upperArms from LeftArm mass", "upperArms" in occ, str(occ))
# The synthetic's Hips mass is 0.2 of one vertex = 6.7% of total garment
# weight — a waistband graze. Under the evidence threshold (10%) a graze must
# NOT hide the pelvis; that exact over-declaration amputated the avatar's
# lower body with the first live-seeded shirt.
check("6.7% hip graze does not occlude hips", "hips" not in occ, str(occ))
check("no phantom regions", all(r in ("torso", "upperArms") for r in occ), str(occ))
# Slot plausibility clamp: evidence alone is not enough. The same weight
# spread on a footwear-slot garment must not hide torso or hips, and a shirt
# whose waistband carries a trace of Hips mass must not amputate the legs.
occ_clamped = derive_occludes(stats["bone_mass"], stats["total_mass"], slot="footwear")
check("slot clamp: footwear cannot occlude torso/hips", occ_clamped == [], str(occ_clamped))
occ_top = derive_occludes(stats["bone_mass"], stats["total_mass"], slot="top")
check("slot clamp: top keeps its evidenced regions", occ_top == occ, f"{occ_top} vs {occ}")
trace = {"Spine": 0.97, "Hips": 0.03}
occ_trace = derive_occludes(trace, 1.0, slot="top")
check("3% hip graze does not hide the pelvis", occ_trace == ["torso"], str(occ_trace))
# scalp is categorically un-occludable: it resolves to the Head bone, and
# Head-bone culling cannot separate scalp from face. A cap or hairstyle whose
# weight sits 100% on Head must still declare occludes=[] or the avatar loses
# its face at attach time.
head_only = {"Head": 1.0}
check("headwear on Head occludes nothing",
      derive_occludes(head_only, 1.0, slot="headwear") == [],
      str(derive_occludes(head_only, 1.0, slot="headwear")))
check("hair on Head occludes nothing",
      derive_occludes(head_only, 1.0, slot="hair") == [],
      str(derive_occludes(head_only, 1.0, slot="hair")))
bones = weighted_bones(stats["bone_mass"], stats["total_mass"])
check("rig.bones in canonical order", bones == ["Hips", "Spine", "LeftArm"], str(bones))

# Low coverage: 70% of weight on the helper joint that cannot canonicalize.
low = extract_garment(build_rigged_composite([(3, 0.7), (3, 0.7), (3, 0.7)]))
low_stats = skin_stats(low)
check("unresolved joints lower coverage", low_stats["coverage"] < MIN_BIND_COVERAGE,
      f"coverage={low_stats['coverage']}")

# ── per-slot fit rules ──────────────────────────────────────────────────────
# One block per slot pins the three fit rules a wearable must meet on the
# reference body: SCALE (the fit axis lands on the slot box size, or the whole
# mesh is contained for contain-fit slots), POSITION and ORIENTATION (centered
# in the slot box facing +Z, hair hanging from the crown), and the ANCHOR
# BONES (the slot's skin weight sits on the bones it hangs from).

# A body plus a small marker block on its +Z face: the marker shows which way
# the garment faces after placement.
def _fronted_box() -> list[trimesh.Trimesh]:
    body = trimesh.creation.box(extents=(0.40, 0.60, 0.20))
    marker = trimesh.creation.box(extents=(0.05, 0.05, 0.05))
    marker.apply_translation((0.0, 0.0, 0.125))
    return [body, marker]


# Bones each slot genuinely hangs from, and bones it never should.
SLOT_HOME_BONE = {
    "top": "Spine1", "outerwear": "Spine1", "bottom": "LeftUpLeg",
    "footwear": "LeftFoot", "hair": "Head", "headwear": "Head", "glasses": "Head",
    "accessory": "Spine2",
}
SLOT_WRONG_BONE = {
    "top": "LeftFoot", "outerwear": "LeftFoot", "bottom": "Head",
    "footwear": "Spine", "hair": "LeftUpLeg", "headwear": "Hips",
    "glasses": "LeftFoot",
}

check("every slot has a box, an anchor rule, a triangle and a texture budget",
      set(SLOT_BOXES) == set(SLOT_ANCHORS) == set(TRIANGLE_BUDGET) == set(TEXTURE_MAX_PX),
      f"{sorted(SLOT_BOXES)} {sorted(SLOT_ANCHORS)}")

for slot, box in SLOT_BOXES.items():
    parts = _fronted_box()
    place = garment_placement(parts, slot)
    placed_parts = [m.copy() for m in parts]
    for m in placed_parts:
        m.apply_transform(place)
    lo = np.min([m.bounds[0] for m in placed_parts], axis=0)
    hi = np.max([m.bounds[1] for m in placed_parts], axis=0)
    ext = hi - lo
    size = np.asarray(box["size"], dtype=np.float64)
    center = np.asarray(box["center"], dtype=np.float64)

    # scale
    if box["fit"] == "contain":
        check(f"{slot}: contained in its box on every axis",
              bool(np.all(ext <= size + 1e-9)) and bool(np.any(np.abs(ext - size) < 1e-9)),
              f"ext={ext.round(4)} size={size}")
    else:
        axis = box["fit"]
        check(f"{slot}: fit axis {'xyz'[axis]} scaled to the slot size",
              abs(ext[axis] - size[axis]) < 1e-9, f"ext={ext[axis]} size={size[axis]}")

    # position
    mid = (lo + hi) / 2
    check(f"{slot}: centered on the body midline and slot depth",
          abs(mid[0] - center[0]) < 1e-9 and abs(mid[2] - center[2]) < 1e-9,
          f"mid={mid.round(4)} center={center}")
    if box.get("anchor_y") == "top":
        check(f"{slot}: top lands on the top of its box",
              abs(hi[1] - (center[1] + size[1] / 2)) < 1e-9, f"top={hi[1]}")
    else:
        check(f"{slot}: vertically centered on its box", abs(mid[1] - center[1]) < 1e-9,
              f"mid_y={mid[1]} center_y={center[1]}")

    # orientation: the front stays in front (+Z) at yaw 0, and a 180 degree
    # yaw (the knob for a generator that renders garments from behind) turns it
    marker_z = placed_parts[1].centroid[2]
    check(f"{slot}: front faces +Z", marker_z > placed_parts[0].centroid[2],
          f"marker_z={marker_z} body_z={placed_parts[0].centroid[2]}")
    turned = garment_placement(parts, slot, yaw_deg=180.0)
    turned_parts = [m.copy() for m in parts]
    for m in turned_parts:
        m.apply_transform(turned)
    check(f"{slot}: yaw 180 turns the front to -Z",
          turned_parts[1].centroid[2] < turned_parts[0].centroid[2])

    # anchor bones
    home = SLOT_HOME_BONE[slot]
    ok_stats = {"bone_mass": {home: 1.0}, "total_mass": 1.0, "triangle_count": 1000}
    check(f"{slot}: weight on {home} passes the fit check",
          assert_slot_fit(ok_stats, slot)["ok"] is True)
    wrong = SLOT_WRONG_BONE.get(slot)
    if wrong is None:
        # Accessories (bags, watches, belts, necklaces) hang from anywhere:
        # the live catalog spreads them from LeftForeArm to Head.
        check(f"{slot}: no anchor rule (hangs from any bone)", SLOT_ANCHORS[slot] is None)
        anywhere = {"bone_mass": {"LeftFoot": 1.0}, "total_mass": 1.0, "triangle_count": 1000}
        check(f"{slot}: weight anywhere passes", assert_slot_fit(anywhere, slot)["ok"] is True)
    else:
        bad = {"bone_mass": {wrong: 1.0}, "total_mass": 1.0, "triangle_count": 1000}
        try:
            assert_slot_fit(bad, slot)
            check(f"{slot}: weight on {wrong} fails the fit check", False, "no exception raised")
        except ValueError as exc:
            msg = str(exc)
            check(f"{slot}: weight on {wrong} fails the fit check",
                  slot in msg and "0%" in msg, msg[:120])

    # triangle budget
    budget = TRIANGLE_BUDGET[slot]
    at = {"bone_mass": {home: 1.0}, "total_mass": 1.0, "triangle_count": budget}
    check(f"{slot}: {budget} triangles is inside the budget", assert_slot_fit(at, slot)["ok"])
    over = dict(at, triangle_count=budget + 1)
    try:
        assert_slot_fit(over, slot)
        check(f"{slot}: {budget + 1} triangles is refused", False, "no exception raised")
    except ValueError as exc:
        check(f"{slot}: {budget + 1} triangles is refused",
              str(budget + 1) in str(exc) and str(budget) in str(exc), str(exc)[:120])

# The anchor share counts shoulders with the torso group: a crew-neck's yoke
# sits on the clavicles (LeftShoulder/RightShoulder carry ~7% each live), and
# those bones belong to no body region of their own.
share = anchor_share({"Spine": 0.8, "LeftShoulder": 0.1, "RightShoulder": 0.1}, 1.0, "top")
check("shoulder weight counts toward a top's anchor", abs(share - 1.0) < 1e-9, f"share={share}")
# Real measured spreads (live catalog, 2026-12-07) all pass: the loosest of
# each slot, so the gate never rejects what already ships fine.
LIVE_LOOSEST = {
    "top": {"Spine": 0.338, "LeftArm": 0.245, "LeftForeArm": 0.195, "Hips": 0.113,
            "RightShoulder": 0.042, "Neck": 0.067},
    "outerwear": {"Spine": 0.279, "LeftArm": 0.177, "Hips": 0.142, "LeftUpLeg": 0.2,
                  "LeftForeArm": 0.122, "RightShoulder": 0.05, "LeftLeg": 0.03},
    "bottom": {"LeftUpLeg": 0.232, "Hips": 0.368, "LeftLeg": 0.359, "LeftFoot": 0.036,
               "Spine": 0.005},
    "footwear": {"LeftFoot": 0.756, "LeftLeg": 0.243, "LeftUpLeg": 0.001},
    "hair": {"Head": 0.777, "Spine": 0.123, "LeftShoulder": 0.043, "Neck": 0.028,
             "RightShoulder": 0.029},
    "headwear": {"Head": 0.999, "Neck": 0.001},
    "glasses": {"Head": 0.999, "Neck": 0.001},
}
for slot, mass in LIVE_LOOSEST.items():
    st = {"bone_mass": mass, "total_mass": sum(mass.values()), "triangle_count": 40027}
    check(f"{slot}: loosest live garment passes", assert_slot_fit(st, slot)["ok"])

try:
    assert_slot_fit({"bone_mass": {}, "total_mass": 0.0, "triangle_count": 10}, "top")
    check("unskinned garment fails the fit check", False, "no exception raised")
except ValueError as exc:
    check("unskinned garment fails the fit check", "skin weight" in str(exc), str(exc))
try:
    assert_slot_fit(ok_stats, "cape")
    check("unknown slot fails the fit check", False, "no exception raised")
except ValueError as exc:
    check("unknown slot fails the fit check", "cape" in str(exc), str(exc))

# An over-budget mesh is refused at COMPOSE, before it burns rigger GPU
# minutes: a dense sphere is ~82k triangles against the 60k glasses budget.
dense = trimesh.creation.icosphere(subdivisions=6, radius=0.5)
dense_scene = trimesh.Scene()
dense_scene.add_geometry(dense, node_name="src", geom_name="src")
try:
    compose_scene(dense_scene.export(file_type="glb"), plain_body_glb(), "glasses")
    check("over-budget mesh refused before rigging", False, "no exception raised")
except ValueError as exc:
    check("over-budget mesh refused before rigging",
          "triangles" in str(exc) and str(TRIANGLE_BUDGET["glasses"]) in str(exc), str(exc)[:120])

# Texture budget: extraction downscales an oversized garment texture to its
# slot's cap (a pair of glasses needs no 2048 atlas) keeping the aspect, and
# leaves a texture already within the cap byte-identical.
def _kept_image(glb_bytes: bytes) -> Image.Image:
    g = pygltflib.GLTF2.load_from_bytes(glb_bytes)
    view = g.bufferViews[g.images[0].bufferView]
    data = bytes(g.binary_blob()[view.byteOffset:view.byteOffset + view.byteLength])
    return Image.open(io.BytesIO(data)), g.images[0].mimeType, data

big = build_rigged_composite([(1, 1.0), (1, 1.0), (1, 1.0)], texture_size=(2048, 1024))
small_img, small_mime, _ = _kept_image(extract_garment(big, slot="glasses"))
cap = TEXTURE_MAX_PX["glasses"]
check("glasses texture downscaled to its cap", small_img.size == (cap, cap // 2),
      f"size={small_img.size}")
check("downscaled texture keeps its format", small_mime == "image/png" and small_img.format == "PNG",
      f"{small_mime} {small_img.format}")
top_img, _, _ = _kept_image(extract_garment(big, slot="top"))
check("top keeps a 2048 texture", top_img.size == (2048, 1024), f"size={top_img.size}")
_, _, raw_before = _kept_image(big)
_, _, raw_after = _kept_image(extract_garment(big))
check("no slot: texture bytes untouched", raw_before == raw_after)

# ── manifest validation ─────────────────────────────────────────────────────

manifest = build_manifest(
    garment_id="test-shirt-abc123", name="Test shirt", slot="top", version=1,
    model_uri="https://storage.googleapis.com/bucket/garments/top/test/v1/garment.glb",
    glb_bytes=garment_only, triangle_count=stats["triangle_count"],
    bones=bones, occludes=occ, prompt="test shirt", mesh_model="hunyuan3d-2.1",
    thumb_uri="https://storage.googleapis.com/bucket/garments/top/test/v1/thumb.webp")
verdict = validate_manifest(manifest, garment_only)
check("valid manifest passes all 6 rules", verdict["ok"], str(verdict["failures"]))
check("manifest pins the spec URI", manifest["spec"] == SPEC_URI)

bad = dict(manifest, spec="https://example.com/other-spec")
check("rule 1 rejects unknown spec", not validate_manifest(bad, garment_only)["ok"])
bad = dict(manifest, slot="cape")
check("rule 2 rejects unknown slot", not validate_manifest(bad, garment_only)["ok"])
bad = dict(manifest, occludes=["torso", "tail"])
check("rule 3 rejects unknown region", not validate_manifest(bad, garment_only)["ok"])
bad = dict(manifest, model=dict(manifest["model"], sha256="0" * 64))
check("rule 4 rejects a hash mismatch", not validate_manifest(bad, garment_only)["ok"])
low_manifest = dict(manifest, model=dict(manifest["model"], sha256=sha256_hex(low)))
check("rule 5 rejects low coverage", not validate_manifest(low_manifest, low)["ok"])
bad = dict(manifest, license="CC-BY-NC-4.0")
check("rule 6 rejects non-commercial license", not validate_manifest(bad, garment_only)["ok"])

# ── slug ────────────────────────────────────────────────────────────────────

check("slugify", slugify("A White Oxford Shirt, long sleeves!") == "a-white-oxford-shirt-long")

# ── the fit check gates publishing ──────────────────────────────────────────
# Drive the worker's real stage runner (main._run_stages) with the GPU and
# storage calls replaced by recorders, and the rigger returning a composite
# whose garment weight sits on the wrong bones for its slot. The job must fail
# at validate, and nothing may be staged or published. A fitting garment on
# the same path does reach staging, so the gate is the only difference.
import os  # noqa: E402
import types  # noqa: E402

for key, value in {"API_KEY": "test-key", "GCS_BUCKET": "test-jobs",
                   "PUBLISH_BUCKET": "test-garments",
                   "MESH_WORKER_URLS": "https://model-hunyuan3d-21.example",
                   "RIG_URL": "https://model-rig.example"}.items():
    os.environ.setdefault(key, value)
import main  # noqa: E402

writes: list[str] = []
stages: list[str] = []
thumb_png = io.BytesIO()
Image.new("RGB", (8, 8), (40, 40, 40)).save(thumb_png, format="PNG")
real_pipeline = {name: getattr(main.pipeline, name) for name in (
    "generate_reference_image", "generate_mesh", "rig_composite", "next_version",
    "make_thumbnail", "stage_files", "publish")}
real_compose = main.garment_glb.compose_scene
real_publish_bucket = main._publish_bucket


def _run(slot: str, rigged_rows, publish_mode: str):
    writes.clear()
    stages.clear()
    main.pipeline.generate_reference_image = lambda prompt, s: (thumb_png.getvalue(), "test-image")
    main.pipeline.generate_mesh = lambda image, urls, key, tier=None: (b"mesh", "hunyuan3d-2.1")
    main.garment_glb.compose_scene = lambda mesh, body, s, yaw=0.0: b"composite"
    main.pipeline.rig_composite = lambda composite, url, key, bucket, job_id: \
        build_rigged_composite(rigged_rows)
    main.pipeline.next_version = lambda bucket, s, gid: 1
    main.pipeline.make_thumbnail = lambda image: b"thumb"
    main._publish_bucket = types.SimpleNamespace(name="test-garments")

    def _record(kind):
        def write(bucket, s, gid, version, glb_bytes, manifest, thumb):
            writes.append(kind)
            return {"glb_url": "g", "manifest_url": "m", "thumb_url": "t"}
        return write
    main.pipeline.stage_files = _record("stage")
    main.pipeline.publish = _record("publish")
    return main._run_stages("abcdef123456", "a test garment", slot, "standard", 0.0,
                            stages.append, publish_mode=publish_mode)


try:
    for mode in ("manual", "auto"):
        try:
            # Footwear skinned onto the Spine: rigged fine, fits nowhere near the feet.
            _run("footwear", [(1, 1.0), (1, 1.0), (1, 1.0)], mode)
            check(f"misfit footwear fails its job ({mode})", False, "no exception raised")
        except ValueError as exc:
            check(f"misfit footwear fails its job ({mode})", "footwear" in str(exc), str(exc)[:120])
        check(f"misfit garment is never staged or published ({mode})", writes == [], str(writes))
        check(f"misfit garment stops at validate ({mode})", stages[-1] == "validate", str(stages))

    fitted = _run("top", [(1, 1.0), (1, 1.0), (2, 1.0)], "manual")
    check("fitting top reaches staging", writes == ["stage"] and fitted["published"] is False,
          f"{writes} {fitted.get('published')}")
    check("staging stage is reported as save", stages[-1] == "save", str(stages))
finally:
    for name, fn in real_pipeline.items():
        setattr(main.pipeline, name, fn)
    main.garment_glb.compose_scene = real_compose
    main._publish_bucket = real_publish_bucket

# ── Interleaved accessors ────────────────────────────────────────────────────
# Two attributes sharing one bufferView (byteStride 28: a float VEC3 then a
# float VEC4). The second attribute starts 12 bytes into each row, so reading
# `stride * count` bytes from its own offset ran 12 bytes past the end of the
# buffer: the reference body (public/avatars/parametric-base.glb) is laid out
# exactly like this, and so is any interleaved composite a rigger returns.
import garment_glb as _glb  # noqa: E402

_pos = np.array([[0, 1, 2], [3, 4, 5], [6, 7, 8]], dtype=np.float32)
_wts = np.array([[1, 0, 0, 0], [0.5, 0.5, 0, 0], [0.25, 0.25, 0.25, 0.25]], dtype=np.float32)
_rows = b"".join(_pos[i].tobytes() + _wts[i].tobytes() for i in range(3))
_il = pygltflib.GLTF2(
    buffers=[pygltflib.Buffer(byteLength=len(_rows))],
    bufferViews=[pygltflib.BufferView(buffer=0, byteOffset=0, byteLength=len(_rows), byteStride=28)],
    accessors=[
        pygltflib.Accessor(bufferView=0, byteOffset=0, componentType=5126, count=3, type="VEC3"),
        pygltflib.Accessor(bufferView=0, byteOffset=12, componentType=5126, count=3, type="VEC4"),
    ],
)
try:
    check("interleaved first attribute decodes",
          np.array_equal(_glb._accessor_array(_il, _rows, 0), _pos))
    _got = _glb._accessor_array(_il, _rows, 1)
    check("interleaved trailing attribute decodes without reading past the buffer",
          np.array_equal(_got, _wts), str(_got))
except ValueError as exc:
    check("interleaved trailing attribute decodes without reading past the buffer", False, str(exc))

print(f"\nall {PASS} checks passed")
