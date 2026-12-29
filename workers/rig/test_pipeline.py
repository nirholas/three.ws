"""
The two CPU stages together, as engine_worker.py runs them, over the 52-bone
Mixamo skeleton and the 52 ARKit names:

  - bone names are exactly the 52 Mixamo joints, in order, under one root
  - every drawn primitive has JOINTS_0 and WEIGHTS_0 that sum to 1
  - the head has 52 morph targets, a separate body mesh has none
  - the texture survives byte for byte
  - unusable input is refused with the reason

No GPU: `python test_pipeline.py`.
"""

import io
import sys

import numpy as np
import pygltflib
import trimesh

from blendshapes import head_mask_from_weights, transfer_blendshapes
from fixtures import MIXAMO_JOINT_NAMES, MIXAMO_PARENTS, arkit_template, skeleton_for, textured_avatar_glb
from rig_glb import (
    ARKIT_52_BLENDSHAPES,
    InvalidMeshError,
    build_rigged_glb,
    validate_input_mesh,
)


def _check(cond, msg):
    if not cond:
        print(f"  FAIL {msg}")
        raise AssertionError(msg)
    print(f"  ok   {msg}")


def _decode_u(glb, blob, acc_idx):
    acc = glb.accessors[acc_idx]
    dt = {5121: "<u1", 5123: "<u2", 5126: "<f4"}[acc.componentType]
    bv = glb.bufferViews[acc.bufferView]
    base = (bv.byteOffset or 0) + (acc.byteOffset or 0)
    width = np.dtype(dt).itemsize * 4
    raw = bytes(blob[base:base + width * acc.count])
    return np.frombuffer(raw, dtype=dt).reshape(acc.count, 4)


def _rig(glb_bytes, mesh):
    """What engine_worker.py does, minus the GPU predictor."""
    validate_input_mesh(glb_bytes)
    joints, weights = skeleton_for(mesh)
    verts = np.asarray(mesh.vertices, dtype=np.float32)

    mask = head_mask_from_weights(weights, MIXAMO_JOINT_NAMES)
    head_pts = verts[mask]
    template = arkit_template(float(head_pts[:, 1].max() - head_pts[:, 1].min()))
    blend = transfer_blendshapes(template, verts, mask)

    return build_rigged_glb(
        glb_bytes, mesh, joints, MIXAMO_PARENTS, weights,
        blendshape_data=blend, joint_names=MIXAMO_JOINT_NAMES,
    ), mask


def test_mixamo_contract():
    print("test_mixamo_contract")
    glb_bytes, mesh = textured_avatar_glb()
    out, _ = _rig(glb_bytes, mesh)
    glb = pygltflib.GLTF2.load_from_bytes(out)

    _check(len(glb.skins) == 1, "exactly one skin")
    skin = glb.skins[0]
    names = [glb.nodes[j].name for j in skin.joints]
    _check(len(names) == 52, f"52 joints emitted (got {len(names)})")
    _check(names == MIXAMO_JOINT_NAMES, "bone names are the 52 Mixamo joints, in order")
    _check(all(n.startswith("mixamorig:") for n in names),
           "every bone carries the mixamorig: prefix")
    finger_bones = [n for n in names
                    if "Hand" in n and n not in ("mixamorig:LeftHand", "mixamorig:RightHand")]
    _check(len(finger_bones) == 30, "30 finger bones present (fingers are rigged)")

    # Hierarchy: every non-root joint must appear as a child of its parent node.
    orphans = [names[i] for i, p in enumerate(MIXAMO_PARENTS)
               if p >= 0 and skin.joints[i] not in (glb.nodes[skin.joints[int(p)]].children or [])]
    _check(not orphans, f"every joint is parented under its Mixamo parent ({orphans[:3]})")

    roots = [i for i, p in enumerate(MIXAMO_PARENTS) if p < 0]
    _check(len(roots) == 1 and names[roots[0]] == "mixamorig:Hips", "single root: Hips")
    scene = glb.scenes[glb.scene or 0]
    _check(skin.joints[roots[0]] in scene.nodes, "the root joint is in the scene")


def test_skin_and_blendshape_placement():
    print("test_skin_and_blendshape_placement")
    glb_bytes, mesh = textured_avatar_glb()
    out, mask = _rig(glb_bytes, mesh)
    glb = pygltflib.GLTF2.load_from_bytes(out)
    blob = bytearray(glb.binary_blob())

    prims = [(mi, p) for mi, m in enumerate(glb.meshes) for p in m.primitives
             if getattr(p.attributes, "POSITION", None) is not None]
    _check(len(prims) >= 2, f"the avatar has head and body primitives ({len(prims)})")

    for _, prim in prims:
        _check(prim.attributes.JOINTS_0 is not None
               and prim.attributes.WEIGHTS_0 is not None,
               "primitive carries JOINTS_0 and WEIGHTS_0")
        w = _decode_u(glb, blob, prim.attributes.WEIGHTS_0).astype(np.float64)
        _check(np.allclose(w.sum(axis=1), 1.0, atol=1e-5),
               "every vertex weight set sums to 1 (no skinning collapse)")
        j = _decode_u(glb, blob, prim.attributes.JOINTS_0)
        _check(int(j.max()) < 52, "joint indices stay inside the skeleton")

    with_targets = [mi for mi, prim in prims if prim.targets]
    without = [mi for mi, prim in prims if not prim.targets]
    _check(len(with_targets) == 1, "exactly one primitive carries morph targets")
    _check(len(without) >= 1, "the body primitive carries none (no zero-target bloat)")

    head_mesh = glb.meshes[with_targets[0]]
    target_count = len(head_mesh.primitives[0].targets)
    _check(target_count == 52, f"52 ARKit morph targets on the head ({target_count})")
    _check(head_mesh.extras and head_mesh.extras.get("targetNames") == ARKIT_52_BLENDSHAPES,
           "targetNames are the ARKit-52 names")
    _check(head_mesh.weights == [0.0] * 52, "morph weights start neutral")
    _check(int(mask.sum()) > 0, "the head mask actually selected head vertices")


def test_materials_survive():
    print("test_materials_survive")
    glb_bytes, mesh = textured_avatar_glb()
    src = pygltflib.GLTF2.load_from_bytes(glb_bytes)
    _check(len(src.images) == 1, "the source has a texture")
    out, _ = _rig(glb_bytes, mesh)
    glb = pygltflib.GLTF2.load_from_bytes(out)

    _check(len(glb.materials) == len(src.materials),
           f"material count unchanged ({len(glb.materials)})")
    _check(len(glb.images) == len(src.images), "image count unchanged")

    src_blob = bytearray(src.binary_blob())
    out_blob = bytearray(glb.binary_blob())

    def _image_bytes(g, blob, img):
        bv = g.bufferViews[img.bufferView]
        off = bv.byteOffset or 0
        return bytes(blob[off:off + bv.byteLength])

    before = _image_bytes(src, src_blob, src.images[0])
    after = _image_bytes(glb, out_blob, glb.images[0])
    _check(before == after and len(before) > 0,
           f"the PBR texture survived byte-for-byte ({len(before)} bytes)")


def test_output_is_a_loadable_glb():
    print("test_output_is_a_loadable_glb")
    glb_bytes, mesh = textured_avatar_glb()
    out, _ = _rig(glb_bytes, mesh)

    validate_input_mesh(bytes(out))
    _check(True, "the rigged GLB passes the worker's own input validation")
    reloaded = trimesh.load(io.BytesIO(bytes(out)), file_type="glb", force="mesh")
    _check(len(reloaded.faces) == len(mesh.faces),
           f"geometry round-trips with the same face count ({len(reloaded.faces)})")


def test_bad_input_is_named_not_swallowed():
    print("test_bad_input_is_named_not_swallowed")
    # An error page saved under a .glb address.
    try:
        validate_input_mesh(b"<!doctype html><title>404 Not Found</title>")
        _check(False, "expected InvalidMeshError for a non-GLB body")
    except InvalidMeshError as exc:
        _check("not a binary glTF" in str(exc), f"non-GLB named clearly: {exc}")

    try:
        validate_input_mesh(b"glTF")
        _check(False, "expected InvalidMeshError for a truncated header")
    except InvalidMeshError as exc:
        _check("not a binary glTF" in str(exc), "truncated header rejected")

    # A GLB with no triangles to sample.
    cloud = trimesh.PointCloud(np.random.default_rng(3).random((64, 3)))
    cloud_glb = trimesh.Scene(cloud).export(file_type="glb")
    try:
        validate_input_mesh(cloud_glb)
        _check(False, "expected InvalidMeshError for a triangle-free GLB")
    except InvalidMeshError as exc:
        _check("no triangles" in str(exc), f"point cloud named clearly: {exc}")

    glb_bytes, _ = textured_avatar_glb()
    validate_input_mesh(glb_bytes)
    _check(True, "a real avatar GLB passes validation")


if __name__ == "__main__":
    try:
        test_mixamo_contract()
        test_skin_and_blendshape_placement()
        test_materials_survive()
        test_output_is_a_loadable_glb()
        test_bad_input_is_named_not_swallowed()
    except AssertionError:
        print("\nFAILED")
        sys.exit(1)
    print("\nALL PASSED")
