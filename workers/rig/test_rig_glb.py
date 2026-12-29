"""
Checks that rig_glb.build_rigged_glb turns a mesh and a made-up prediction into
a valid skinned glTF. No GPU: `python test_rig_glb.py`.

Validates the things that actually make a GLB "rigged":
  - exactly one skin, joints + inverseBindMatrices present and sized to J
  - JOINTS_0 / WEIGHTS_0 on every primitive, counts == vertex count
  - per-vertex weights sum to 1 and joint indices are in range
  - the drawing node references the skin; a joint root is in the scene
  - original geometry (vertex count) preserved; buffer length consistent
  - morph-target (blendshape) injection wires targets + names
  - explicit joint_names land on the joint nodes (the Mixamo contract)
  - meshes where no vertex moves get NO morph targets
  - the skin leaves the model as it was, and a turned joint moves the right
    vertices
  - a node's transform is baked into normals, tangents and old morph targets
"""

import io
import sys

import numpy as np
import pygltflib
import trimesh

from gltf_meshopt import decode_if_meshopt, GLTFPACK_BIN, GLTFPACK_TIMEOUT_S
from glb_checks import join_glb, split_glb
from fixtures import MIXAMO_JOINT_NAMES, MIXAMO_PARENTS, edited, skeleton_for, textured_avatar_glb, to_bytes
import rig_glb
from rig_glb import InvalidMeshError, _read_positions, build_rigged_glb, validate_input_mesh

_COMP = {5126: ("<f4", 4), 5121: ("<u1", 1), 5123: ("<u2", 2), 5125: ("<u4", 4)}
_NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def _decode(glb, blob, acc_idx):
    acc = glb.accessors[acc_idx]
    bv = glb.bufferViews[acc.bufferView]
    base = (bv.byteOffset or 0) + (acc.byteOffset or 0)
    dt, size = _COMP[acc.componentType]
    nc = _NCOMP[acc.type]
    stride = bv.byteStride or (size * nc)
    out = np.empty((acc.count, nc), dtype=dt)
    for i in range(acc.count):
        off = base + i * stride
        out[i] = np.frombuffer(bytes(blob[off:off + size * nc]), dtype=dt)
    return out


def _make_mesh_glb():
    # A box subdivided so weights vary across vertices; exported as a GLB the
    # same way the model services emit one.
    mesh = trimesh.creation.box(extents=(1.0, 2.0, 1.0))
    mesh = mesh.subdivide().subdivide()
    glb_bytes = trimesh.Scene(mesh).export(file_type="glb")
    loaded = trimesh.load(io.BytesIO(glb_bytes), file_type="glb", force="mesh")
    return glb_bytes, loaded


def _make_two_mesh_glb():
    # Two separated boxes as two meshes: a stand-in for head + body primitives,
    # so the zero-delta skip has a primitive to skip.
    top = trimesh.creation.box(extents=(1.0, 1.0, 1.0))
    top.apply_translation((0.0, 1.5, 0.0))
    bottom = trimesh.creation.box(extents=(1.0, 1.0, 1.0))
    scene = trimesh.Scene()
    scene.add_geometry(top, node_name="top", geom_name="top")
    scene.add_geometry(bottom, node_name="bottom", geom_name="bottom")
    glb_bytes = scene.export(file_type="glb")
    merged = trimesh.load(io.BytesIO(glb_bytes), file_type="glb", force="mesh")
    return glb_bytes, merged


def _fake_prediction(mesh, n_joints=3):
    # A vertical spine of n_joints joints; weights blend by vertical position.
    ys = mesh.vertices[:, 1]
    lo, hi = ys.min(), ys.max()
    centers = np.linspace(lo, hi, n_joints)
    joints = np.zeros((n_joints, 3), dtype=np.float32)
    joints[:, 1] = centers
    parents = np.array([-1] + list(range(n_joints - 1)), dtype=np.int64)
    span = (hi - lo) / max(n_joints - 1, 1)
    d = np.abs(ys[:, None] - centers[None, :])
    weights = np.maximum(0.0, 1.0 - d / span).astype(np.float32)  # (V, J) tent weights
    weights[weights.sum(1) == 0, 0] = 1.0
    return joints, parents, weights


def _check(cond, msg):
    if not cond:
        print(f"  FAIL {msg}")
        raise AssertionError(msg)
    print(f"  ok   {msg}")


def test_skeleton_and_skinning():
    print("test_skeleton_and_skinning")
    glb_bytes, mesh = _make_mesh_glb()
    joints, parents, weights = _fake_prediction(mesh, n_joints=3)
    in_pos_count = len(mesh.vertices)

    out = build_rigged_glb(glb_bytes, mesh, joints, parents, weights, None)
    _check(isinstance(out, (bytes, bytearray)) and len(out) > len(glb_bytes),
           "produced a larger GLB (skin data appended)")

    glb = pygltflib.GLTF2.load_from_bytes(out)
    blob = bytearray(glb.binary_blob())

    _check(len(glb.skins) == 1, "exactly one skin")
    skin = glb.skins[0]
    _check(len(skin.joints) == 3, "skin.joints has J entries")
    _check(skin.inverseBindMatrices is not None, "inverseBindMatrices present")
    ibm = glb.accessors[skin.inverseBindMatrices]
    _check(ibm.type == "MAT4" and ibm.count == 3, "IBM accessor is MAT4 x J")

    scene = glb.scenes[glb.scene or 0]
    _check(any(r in scene.nodes for r in skin.joints), "a joint node is in the scene")

    skinned_nodes = [n for n in glb.nodes if n.mesh is not None and n.skin is not None]
    _check(len(skinned_nodes) >= 1, "a drawing node references the skin")

    total_prims = 0
    for gmesh in glb.meshes:
        for prim in gmesh.primitives:
            if getattr(prim.attributes, "POSITION", None) is None:
                continue
            total_prims += 1
            pos = glb.accessors[prim.attributes.POSITION]
            _check(prim.attributes.JOINTS_0 is not None, "primitive has JOINTS_0")
            _check(prim.attributes.WEIGHTS_0 is not None, "primitive has WEIGHTS_0")
            jacc = glb.accessors[prim.attributes.JOINTS_0]
            wacc = glb.accessors[prim.attributes.WEIGHTS_0]
            _check(jacc.count == pos.count and wacc.count == pos.count,
                   "JOINTS_0/WEIGHTS_0 counts match POSITION")
            _check(jacc.componentType == 5121,
                   "JOINTS_0 uses compact UNSIGNED_BYTE for <=256 joints")
            _check(pos.count == in_pos_count, "vertex count preserved")

            jv = _decode(glb, blob, prim.attributes.JOINTS_0)
            wv = _decode(glb, blob, prim.attributes.WEIGHTS_0)
            _check(jv.min() >= 0 and jv.max() < len(skin.joints),
                   "all joint indices in range")
            sums = wv.sum(axis=1)
            _check(np.allclose(sums, 1.0, atol=1e-4),
                   f"every vertex's weights sum to 1 (max err {np.abs(sums-1).max():.2e})")
    _check(total_prims >= 1, "at least one primitive skinned")

    _check(glb.buffers[0].byteLength == len(blob), "buffer byteLength matches binary blob")


def test_named_joints():
    print("test_named_joints")
    glb_bytes, mesh = _make_mesh_glb()
    joints, parents, weights = _fake_prediction(mesh, n_joints=3)
    names = ["mixamorig:Hips", "mixamorig:Spine", "mixamorig:Head"]

    out = build_rigged_glb(glb_bytes, mesh, joints, parents, weights, None,
                           joint_names=names)
    glb = pygltflib.GLTF2.load_from_bytes(out)
    skin = glb.skins[0]
    got = [glb.nodes[j].name for j in skin.joints]
    _check(got == names, f"joint nodes carry the given names ({got})")

    # Mismatched name count must fail loudly, not misname bones.
    try:
        build_rigged_glb(glb_bytes, mesh, joints, parents, weights, None,
                         joint_names=names[:2])
    except RuntimeError as exc:
        _check("joint_names" in str(exc), "name-count mismatch raises")
    else:
        _check(False, "expected RuntimeError for joint_names mismatch")


def test_blendshape_targets():
    print("test_blendshape_targets")
    glb_bytes, mesh = _make_mesh_glb()
    joints, parents, weights = _fake_prediction(mesh, n_joints=3)
    V = len(mesh.vertices)
    deltas = np.stack([
        np.tile(np.array([0.0, 0.05, 0.0], np.float32), (V, 1)),   # "jawOpen"-ish
        np.tile(np.array([0.03, 0.0, 0.0], np.float32), (V, 1)),
    ], axis=0)

    out = build_rigged_glb(glb_bytes, mesh, joints, parents, weights,
                           {"names": ["jawOpen", "mouthLeft"], "deltas": deltas})
    glb = pygltflib.GLTF2.load_from_bytes(out)

    found = False
    for gmesh in glb.meshes:
        for prim in gmesh.primitives:
            if getattr(prim.attributes, "POSITION", None) is None:
                continue
            _check(prim.targets is not None and len(prim.targets) == 2,
                   "primitive has 2 morph targets")
            # pygltflib reloads morph targets as plain dicts ({"POSITION": n}).
            tgt_pos = [t["POSITION"] if isinstance(t, dict) else t.POSITION for t in prim.targets]
            _check(all(p is not None for p in tgt_pos),
                   "each morph target has a POSITION delta accessor")
            found = True
        if found:
            _check(gmesh.weights == [0.0, 0.0], "mesh.weights initialized per target")
            _check((gmesh.extras or {}).get("targetNames") == ["jawOpen", "mouthLeft"],
                   "targetNames recorded in mesh.extras")
    _check(found, "blendshape primitive found")


def test_zero_delta_primitives_skipped():
    """Body/clothing primitives whose vertices carry no facial deltas must not
    be bloated with all-zero morph targets."""
    print("test_zero_delta_primitives_skipped")
    glb_bytes, merged = _make_two_mesh_glb()
    joints, parents, weights = _fake_prediction(merged, n_joints=3)
    V = len(merged.vertices)

    # Deltas only on the upper half ("head"): vertices above y = 0.75.
    deltas = np.zeros((1, V, 3), dtype=np.float32)
    upper = merged.vertices[:, 1] > 0.75
    _check(upper.any() and (~upper).any(), "test mesh split into upper/lower verts")
    deltas[0, upper, 1] = 0.05

    out = build_rigged_glb(glb_bytes, merged, joints, parents, weights,
                           {"names": ["jawOpen"], "deltas": deltas})
    glb = pygltflib.GLTF2.load_from_bytes(out)
    blob = bytearray(glb.binary_blob())

    with_targets, without_targets = 0, 0
    for gmesh in glb.meshes:
        for prim in gmesh.primitives:
            if getattr(prim.attributes, "POSITION", None) is None:
                continue
            pos = _decode(glb, blob, prim.attributes.POSITION)[:, :3].astype(np.float32)
            if prim.targets:
                with_targets += 1
                _check(pos[:, 1].mean() > 0.5, "targets landed on the upper (head) primitive")
            else:
                without_targets += 1
                _check(pos[:, 1].mean() < 0.5, "the lower (body) primitive was skipped")
    _check(with_targets == 1, "exactly one primitive carries morph targets")
    _check(without_targets >= 1, "at least one primitive skipped (no zero bloat)")


def test_dirty_weights_no_collapse():
    """NaN/Inf/negative weights are sanitized and empty vertices are pinned to a
    joint, so every vertex keeps a unit weight sum (no skinning collapse)."""
    print("test_dirty_weights_no_collapse")
    glb_bytes, mesh = _make_mesh_glb()
    joints, parents, weights = _fake_prediction(mesh, n_joints=3)
    # Corrupt the model output: a block of all-zero rows, plus NaN/Inf/negative.
    weights[: len(weights) // 4] = 0.0
    weights[len(weights) // 4] = [np.nan, np.inf, -5.0]

    out = build_rigged_glb(glb_bytes, mesh, joints, parents, weights, None)
    glb = pygltflib.GLTF2.load_from_bytes(out)
    blob = bytearray(glb.binary_blob())
    checked = 0
    for gmesh in glb.meshes:
        for prim in gmesh.primitives:
            if getattr(prim.attributes, "WEIGHTS_0", None) is None:
                continue
            wv = _decode(glb, blob, prim.attributes.WEIGHTS_0)
            jv = _decode(glb, blob, prim.attributes.JOINTS_0)
            _check(np.all(np.isfinite(wv)), "no NaN/Inf in output weights")
            _check(np.all(wv >= 0), "no negative output weights")
            _check(np.allclose(wv.sum(axis=1), 1.0, atol=1e-4),
                   "every vertex sums to 1 even from corrupt input (no collapse)")
            _check(jv.max() < len(glb.skins[0].joints), "joint indices in range")
            checked += 1
    _check(checked >= 1, "weights validated")


def test_nonidentity_node_baked():
    """A mesh drawn under a non-identity node transform gets that transform
    baked into world-space geometry (glTF ignores a skinned node's own
    transform, so local-space vertices would render misplaced)."""
    print("test_nonidentity_node_baked")
    glb_bytes, _ = _make_mesh_glb()
    g = pygltflib.GLTF2.load_from_bytes(glb_bytes)
    moved = False
    for node in g.nodes:
        if node.mesh is not None:
            node.translation = [0.5, 0.0, 0.0]
            moved = True
    _check(moved, "test set a transform on the mesh node")
    chunks = g.save_to_bytes()
    moved_bytes = b"".join(chunks) if isinstance(chunks, (list, tuple)) else chunks
    # trimesh applies node transforms on load, so this mesh is in WORLD space:
    # exactly the frame the predictor sees and the skeleton lives in.
    moved_mesh = trimesh.load(io.BytesIO(moved_bytes), file_type="glb", force="mesh")
    joints, parents, weights = _fake_prediction(moved_mesh, n_joints=3)

    out = build_rigged_glb(moved_bytes, moved_mesh, joints, parents, weights, None)
    glb = pygltflib.GLTF2.load_from_bytes(out)
    blob = bytearray(glb.binary_blob())

    checked = False
    for gmesh in glb.meshes:
        for prim in gmesh.primitives:
            if getattr(prim.attributes, "POSITION", None) is None:
                continue
            pos = _decode(glb, blob, prim.attributes.POSITION)[:, :3].astype(np.float32)
            # Baked positions must match trimesh's world-space vertices.
            got = np.sort(pos.round(4).view([('x','<f4'),('y','<f4'),('z','<f4')]), axis=0)
            want = np.sort(np.asarray(moved_mesh.vertices, np.float32).round(4)
                           .view([('x','<f4'),('y','<f4'),('z','<f4')]), axis=0)
            _check(np.array_equal(got, want), "positions baked to world space")
            checked = True
    _check(checked, "baked primitive validated")

    for node in glb.nodes:
        if node.mesh is not None and node.skin is not None and not node.children:
            _check(not node.translation, "baked node transform cleared")


def test_divergent_instances_rejected():
    """One mesh instanced by nodes with DIFFERENT world transforms cannot be
    skinned to a single world-space skeleton; that must fail loudly."""
    print("test_divergent_instances_rejected")
    glb_bytes, mesh = _make_mesh_glb()
    g = pygltflib.GLTF2.load_from_bytes(glb_bytes)
    scene = g.scenes[g.scene or 0]
    src_ni = next(i for i, n in enumerate(g.nodes) if n.mesh is not None)
    g.nodes.append(pygltflib.Node(mesh=g.nodes[src_ni].mesh, translation=[3.0, 0.0, 0.0]))
    scene.nodes.append(len(g.nodes) - 1)
    chunks = g.save_to_bytes()
    twin_bytes = b"".join(chunks) if isinstance(chunks, (list, tuple)) else chunks
    joints, parents, weights = _fake_prediction(mesh, n_joints=3)

    try:
        build_rigged_glb(twin_bytes, mesh, joints, parents, weights, None)
    except InvalidMeshError as exc:
        _check("instanced" in str(exc), "raised a clear divergent-instances error")
        return
    _check(False, "expected InvalidMeshError for divergent instances")


def test_meshopt_input_decoded():
    """A GLB with EXT_meshopt_compression, which neither trimesh nor pygltflib
    can decode, is readable after gltf_meshopt.py. Needs the gltfpack program."""
    import shutil
    import subprocess
    import tempfile
    from pathlib import Path as _Path

    if not shutil.which(GLTFPACK_BIN):
        print("  SKIPPED: the gltfpack program is not installed")
        return

    source = trimesh.creation.icosphere(subdivisions=2)
    plain = trimesh.Scene({"a": source}).export(file_type="glb")
    with tempfile.TemporaryDirectory() as tmp:
        raw, packed = _Path(tmp) / "raw.glb", _Path(tmp) / "packed.glb"
        raw.write_bytes(plain)
        subprocess.run(
            [GLTFPACK_BIN, "-i", str(raw), "-o", str(packed), "-cc"],
            capture_output=True, check=True, timeout=GLTFPACK_TIMEOUT_S,
        )
        packed_bytes = packed.read_bytes()

    try:
        validate_input_mesh(packed_bytes)
    except InvalidMeshError:
        _check(True, "compressed input is refused before the decode")
    else:
        _check(False, "compressed input was accepted before the decode")

    decoded, _ = decode_if_meshopt(packed_bytes, ".glb")
    validate_input_mesh(decoded)
    mesh = trimesh.load(io.BytesIO(decoded), file_type="glb", force="mesh")
    _check(len(mesh.faces) == len(source.faces), "decoded input keeps every face")


_LEG_CHAIN = ("UpLeg", "Leg", "Foot", "ToeBase")


def _make_legs_glb():
    # Two thigh-to-ankle columns 0.2 apart with a 0.04 gap between their inner
    # faces: the close-set legs where the predictor smears weight across sides.
    scene = trimesh.Scene()
    for side, x in (("left", 0.1), ("right", -0.1)):
        leg = trimesh.creation.box(extents=(0.16, 0.9, 0.16)).subdivide().subdivide()
        leg.apply_translation((x, 0.45, 0.0))
        scene.add_geometry(leg, node_name=side, geom_name=side)
    glb_bytes = scene.export(file_type="glb")
    merged = trimesh.load(io.BytesIO(glb_bytes), file_type="glb", force="mesh")
    return glb_bytes, merged


def _legs_skeleton():
    names = ["mixamorig:Hips"]
    joints = [(0.0, 1.0, 0.0)]
    parents = [-1]
    for side, x in (("Left", 0.1), ("Right", -0.1)):
        heights = (0.9, 0.5, 0.08, 0.02)
        for k, (bone, y) in enumerate(zip(_LEG_CHAIN, heights)):
            names.append(f"mixamorig:{side}{bone}")
            joints.append((x, y, 0.06 if bone == "ToeBase" else 0.0))
            parents.append(0 if k == 0 else len(names) - 2)
    return np.array(joints, np.float32), np.array(parents, np.int64), names


def test_legs_do_not_share_weight_across_sides():
    """Weight from both legs on an inner thigh stretches a sheet of cloth
    between them when one leg moves, so each vertex follows its own leg."""
    print("test_legs_do_not_share_weight_across_sides")
    glb_bytes, mesh = _make_legs_glb()
    joints, parents, names = _legs_skeleton()
    idx = {n: i for i, n in enumerate(names)}
    v = np.asarray(mesh.vertices)
    weights = np.zeros((len(v), len(names)), np.float32)
    own_left = v[:, 0] > 0
    upper = v[:, 1] > 0.5
    for i in range(len(v)):
        bone = "UpLeg" if upper[i] else "Leg"
        own = "Left" if own_left[i] else "Right"
        other = "Right" if own_left[i] else "Left"
        inner = abs(v[i, 0]) < 0.05
        if inner and i % 2:
            # Wholly on the wrong leg (bad nearest-point transfer).
            weights[i, idx[f"mixamorig:{other}{bone}"]] = 1.0
        elif inner:
            # Smeared half and half across both legs.
            weights[i, idx[f"mixamorig:{own}{bone}"]] = 0.5
            weights[i, idx[f"mixamorig:{other}{bone}"]] = 0.5
        else:
            weights[i, idx[f"mixamorig:{own}{bone}"]] = 1.0

    out = build_rigged_glb(glb_bytes, mesh, joints, parents, weights, None,
                           joint_names=names)
    glb = pygltflib.GLTF2.load_from_bytes(out)
    blob = bytearray(glb.binary_blob())
    left_ids = {idx[f"mixamorig:Left{b}"] for b in _LEG_CHAIN}
    right_ids = {idx[f"mixamorig:Right{b}"] for b in _LEG_CHAIN}
    worst = 0.0
    for gmesh in glb.meshes:
        for prim in gmesh.primitives:
            pos = _decode(glb, blob, prim.attributes.POSITION)
            jv = _decode(glb, blob, prim.attributes.JOINTS_0)
            wv = _decode(glb, blob, prim.attributes.WEIGHTS_0)
            for p, js, ws in zip(pos, jv, wv):
                wrong = right_ids if p[0] > 0 else left_ids
                worst = max(worst, sum(float(w) for j, w in zip(js, ws) if int(j) in wrong))
            _check(np.allclose(wv.sum(1), 1.0, atol=1e-4), "leg weights still sum to 1")
    _check(worst < 0.05, f"no leg vertex keeps weight on the opposite leg (worst {worst:.3f})")


def _positions(glb, prim):
    return _decode(glb, glb.binary_blob(), prim.attributes.POSITION)


def test_one_mesh_with_head_and_body():
    """glTF wants the same number of morph targets on every primitive of a
    mesh, also where only the head moves."""
    print("test_one_mesh_with_head_and_body")
    glb_bytes, merged = _make_two_mesh_glb()

    def join(glb):
        glb.meshes[0].primitives += glb.meshes[1].primitives
        glb.meshes[1:] = []
        for node in glb.nodes:
            if node.mesh == 1:
                node.mesh = None

    one_mesh = edited(glb_bytes, join)
    joints, parents, weights = _fake_prediction(merged, n_joints=3)
    deltas = np.zeros((2, len(merged.vertices), 3), dtype=np.float32)
    deltas[0, merged.vertices[:, 1] > 0.75, 1] = 0.05
    out = build_rigged_glb(one_mesh, merged, joints, parents, weights,
                           {"names": ["jawOpen", "tongueOut"], "deltas": deltas})
    glb = pygltflib.GLTF2.load_from_bytes(out)
    prims = glb.meshes[0].primitives
    _check(len(prims) == 2, "one mesh with two primitives")
    _check([len(p.targets or []) for p in prims] == [2, 2], "both have two morph targets")
    moved = [np.abs(_decode(glb, glb.binary_blob(), p.targets[0]["POSITION"])).max() > 0 for p in prims]
    _check(sorted(moved) == [False, True], "only the head moves")
    _check(prims[0].targets[0] != prims[0].targets[1] or prims[1].targets[0] != prims[1].targets[1],
           "moving shapes keep their own data")
    validate_input_mesh(out)


def test_interleaved_attribute_at_the_end():
    """The last vertex of an interleaved file ends before a full stride."""
    print("test_interleaved_attribute_at_the_end")
    corners = np.array([[0, 0, 0], [1, 0, 0], [0, 2, 0], [0, 0, 1]], np.float32)
    faces = np.array([[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]], np.uint16)
    rows = np.concatenate([np.zeros((4, 3), np.float32), corners], axis=1).tobytes()
    blob = faces.tobytes() + rows  # positions are the last bytes of the buffer
    glb = pygltflib.GLTF2(
        asset=pygltflib.Asset(version="2.0"), scene=0, scenes=[pygltflib.Scene(nodes=[0])],
        nodes=[pygltflib.Node(mesh=0)],
        meshes=[pygltflib.Mesh(primitives=[pygltflib.Primitive(
            attributes=pygltflib.Attributes(NORMAL=1, POSITION=2), indices=0)])],
        accessors=[
            pygltflib.Accessor(bufferView=0, componentType=5123, count=12, type="SCALAR"),
            pygltflib.Accessor(bufferView=1, componentType=5126, count=4, type="VEC3"),
            pygltflib.Accessor(bufferView=1, byteOffset=12, componentType=5126, count=4, type="VEC3",
                               min=[0, 0, 0], max=[1, 2, 1])],
        bufferViews=[
            pygltflib.BufferView(buffer=0, byteOffset=0, byteLength=24),
            pygltflib.BufferView(buffer=0, byteOffset=24, byteLength=96, byteStride=24)],
        buffers=[pygltflib.Buffer(byteLength=len(blob))])
    glb.set_binary_blob(blob)
    got = _read_positions(glb, bytearray(blob), 2)
    _check(np.array_equal(got, corners), "all four positions are read")
    mesh = validate_input_mesh(to_bytes(glb))
    _check(len(mesh.vertices) == 4, "the file passes the input check")


def test_mirrored_node_keeps_its_faces_outward():
    """Viewers flip the triangles of a mirrored node; after baking, the file must."""
    print("test_mirrored_node_keeps_its_faces_outward")
    glb_bytes, _ = _make_mesh_glb()

    def mirror(glb):
        for node in glb.nodes:
            if node.mesh is not None:
                node.matrix, node.scale = None, [-1.0, 1.0, 1.0]

    data = edited(glb_bytes, mirror)
    mesh = validate_input_mesh(data)
    joints, parents, weights = _fake_prediction(mesh, n_joints=3)
    glb = pygltflib.GLTF2.load_from_bytes(build_rigged_glb(data, mesh, joints, parents, weights))
    prim = glb.meshes[0].primitives[0]
    faces = _decode(glb, glb.binary_blob(), prim.indices).reshape(-1, 3)
    volume = trimesh.Trimesh(_positions(glb, prim), faces, process=False).volume
    _check(volume > 0, f"triangles face outward (volume {volume:.2f})")


def _skinned(glb, prim, turned=None, turn=None):
    """Vertex positions as a viewer computes them from the file, with the joint
    at index `turned` rotated by the matrix `turn`."""
    blob, skin = glb.binary_blob(), glb.skins[0]
    parent = {c: i for i, n in enumerate(glb.nodes) for c in n.children or []}

    def world(ni):
        local = np.eye(4)
        local[:3, 3] = glb.nodes[ni].translation or (0, 0, 0)
        if turned is not None and ni == skin.joints[turned]:
            local[:3, :3] = turn
        return world(parent[ni]) @ local if ni in parent else local

    # Matrices are stored column by column.
    binds = _decode(glb, blob, skin.inverseBindMatrices).reshape(-1, 4, 4).transpose(0, 2, 1)
    move = np.stack([world(ni) @ bind for ni, bind in zip(skin.joints, binds)])
    pos = np.c_[_positions(glb, prim), np.ones(glb.accessors[prim.attributes.POSITION].count)]
    joints = _decode(glb, blob, prim.attributes.JOINTS_0)
    weights = _decode(glb, blob, prim.attributes.WEIGHTS_0)
    return np.einsum("vk,vkab,vb->va", weights, move[joints], pos)[:, :3]


def test_skin_moves_the_right_vertices():
    print("test_skin_moves_the_right_vertices")
    glb_bytes, mesh = _make_mesh_glb()
    _, parents, weights = _fake_prediction(mesh, n_joints=3)
    # Off every axis, so a wrong sign or a missing parent shows.
    joints = np.array([[0.1, -1.0, 0.2], [0.2, 0.0, -0.1], [-0.3, 1.0, 0.4]], np.float32)
    glb = pygltflib.GLTF2.load_from_bytes(build_rigged_glb(glb_bytes, mesh, joints, parents, weights))
    prim = glb.meshes[0].primitives[0]
    rest = _positions(glb, prim)
    _check(np.allclose(_skinned(glb, prim), rest, atol=1e-5), "at rest nothing moves")

    nearest = np.linalg.norm(rest[:, None] - np.asarray(mesh.vertices)[None], axis=2).argmin(axis=1)
    full = np.zeros((len(rest), 3))
    np.put_along_axis(full, _decode(glb, glb.binary_blob(), prim.attributes.JOINTS_0)[:, ::-1].astype(int),
                      _decode(glb, glb.binary_blob(), prim.attributes.WEIGHTS_0)[:, ::-1], axis=1)
    _check(np.allclose(full, weights[nearest], atol=1e-5), "each vertex has its own weights")

    turn = np.array([[0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]])  # 90 degrees about Z
    for turned, followers in ((1, (1, 2)), (2, (2,))):
        # A joint carries its children with it.
        share = weights[nearest][:, followers].sum(axis=1, keepdims=True)
        want = rest + share * ((rest - joints[turned]) @ turn.T + joints[turned] - rest)
        _check(np.allclose(_skinned(glb, prim, turned, turn), want, atol=1e-5),
               f"turning joint {turned} moves the vertices that follow it")


def test_each_vertex_gets_its_own_face_movement():
    print("test_each_vertex_gets_its_own_face_movement")
    glb_bytes, mesh = _make_mesh_glb()
    joints, parents, weights = _fake_prediction(mesh, n_joints=3)
    deltas = np.random.default_rng(5).random((2, len(mesh.vertices), 3)).astype(np.float32)
    out = build_rigged_glb(glb_bytes, mesh, joints, parents, weights, deltas)
    glb = pygltflib.GLTF2.load_from_bytes(out)
    prim = glb.meshes[0].primitives[0]
    nearest = np.linalg.norm(
        _positions(glb, prim)[:, None] - np.asarray(mesh.vertices)[None], axis=2).argmin(axis=1)
    for shape, target in zip(deltas, prim.targets):
        _check(np.allclose(_decode(glb, glb.binary_blob(), target["POSITION"]), shape[nearest]),
               "the offsets match the input, vertex by vertex")


def _one_part(node, sparse=False, targets=1):
    """A file with one tetrahedron that has normals, tangents and a morph
    target for all three attributes, drawn by the given node."""
    pos = np.array([[0, 0, 0], [100, 0, 0], [0, 200, 0], [0, 0, 100]], np.float32)
    nrm = np.array([[1, 2, 2], [2, 1, 2], [2, 2, 1], [0, 3, 0]], np.float32) / 3
    tan = np.array([[2, -1, 0], [0, 2, -1], [1, 0, -2], [1, 0, 0]], np.float32)
    tan = np.c_[tan / np.linalg.norm(tan, axis=1, keepdims=True), [1, -1, 1, -1]].astype(np.float32)
    d_pos = np.array([[0, 0, 0], [0, 2, 0], [0, 0, 0], [1, 2, 3]], np.float32)
    d_nrm, d_tan = np.full((4, 3), 0.25, np.float32), np.full((4, 3), -0.125, np.float32)
    moving = np.array([1, 3], np.uint8)
    arrays = [np.array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3], np.uint8), pos, nrm, tan, d_pos, d_nrm, d_tan,
              moving, d_pos[moving]]
    body, views = b"", []
    for a in arrays:
        views.append({"buffer": 0, "byteOffset": len(body), "byteLength": a.nbytes})
        body += a.tobytes() + b"\0" * (-a.nbytes % 4)
    accessors = [{"bufferView": 0, "componentType": 5121, "count": 12, "type": "SCALAR"}] + [
        {"bufferView": i, "componentType": 5126, "count": 4, "type": "VEC4" if i == 3 else "VEC3"} for i in range(1, 7)]
    if sparse:
        del accessors[4]["bufferView"]
        accessors[4]["sparse"] = {"count": 2, "indices": {"bufferView": 7, "componentType": 5121},
                                  "values": {"bufferView": 8}}
    prim = {"attributes": {"POSITION": 1, "NORMAL": 2, "TANGENT": 3}, "indices": 0,
            "targets": [{"POSITION": 4, "NORMAL": 5, "TANGENT": 6}] * targets}
    doc = {"asset": {"version": "2.0"}, "buffers": [{"byteLength": len(body)}], "bufferViews": views,
           "accessors": accessors, "meshes": [{"primitives": [prim], "weights": [0] * targets}],
           "nodes": [{"mesh": 0, **node}], "scenes": [{"nodes": [0]}], "scene": 0}
    return doc, body, (pos, nrm, tan, d_pos, d_nrm, d_tan)


def _rig_plain(data):
    mesh = validate_input_mesh(data)
    return pygltflib.GLTF2.load_from_bytes(build_rigged_glb(data, mesh, *_fake_prediction(mesh)))


def _unit(v):
    return v / np.linalg.norm(v, axis=1, keepdims=True)


def test_transform_reaches_normals_tangents_and_old_shapes():
    """A model in centimetres under a small, turned, mirrored and uneven node."""
    print("test_transform_reaches_normals_tangents_and_old_shapes")
    turn = np.array([[0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]])
    half = float(np.sqrt(0.5))
    for scale in ([0.01, 0.01, 0.01], [-0.01, 0.02, 0.01]):
        node = {"translation": [5, 6, 7], "rotation": [0, 0, half, half], "scale": scale}
        m = turn @ np.diag(scale)
        n = np.linalg.inv(m).T
        for sparse in (False, True):
            doc, body, (pos, nrm, tan, d_pos, d_nrm, d_tan) = _one_part(node, sparse)
            glb = _rig_plain(join_glb(doc, body))
            prim = glb.meshes[0].primitives[0]

            def got(i):
                return _decode(glb, glb.binary_blob(), i)

            kind = f"{'mirrored' if scale[0] < 0 else 'plain'}, {'sparse' if sparse else 'dense'}"
            _check(np.allclose(got(prim.attributes.POSITION), pos @ m.T + [5, 6, 7], atol=1e-5), f"positions ({kind})")
            _check(np.allclose(got(prim.attributes.NORMAL), _unit(nrm @ n.T), atol=1e-5), f"normals ({kind})")
            side = tan[:, 3] * np.sign(scale[0])
            _check(np.allclose(got(prim.attributes.TANGENT), np.c_[_unit(tan[:, :3] @ m.T), side], atol=1e-5),
                   f"tangents and their side ({kind})")
            target = prim.targets[0]
            _check(np.allclose(got(target["POSITION"]), d_pos @ m.T, atol=1e-6), f"old shape, positions ({kind})")
            # With the shape at full strength, directions match the transformed original.
            _check(np.allclose(_unit(got(prim.attributes.NORMAL) + got(target["NORMAL"])),
                               _unit((nrm + d_nrm) @ n.T), atol=1e-5), f"old shape, normals ({kind})")
            _check(np.allclose(_unit(got(prim.attributes.TANGENT)[:, :3] + got(target["TANGENT"])),
                               _unit((tan[:, :3] + d_tan) @ m.T), atol=1e-5), f"old shape, tangents ({kind})")


def test_sparse_data_stays_valid():
    """pygltflib adds a byteOffset that glTF forbids without a bufferView."""
    print("test_sparse_data_stays_valid")
    doc, body, _ = _one_part({}, sparse=True)
    data = join_glb(doc, body)
    mesh = validate_input_mesh(data)
    out, _ = split_glb(build_rigged_glb(data, mesh, *_fake_prediction(mesh)))
    _check("sparse" in out["accessors"][4] and "byteOffset" not in out["accessors"][4], "no byteOffset is added")


def _refused(call, expected, msg):
    try:
        call()
    except InvalidMeshError as exc:
        _check(expected in str(exc), f"{msg}: {exc}")
    else:
        _check(False, msg)


def test_bad_old_shapes_are_refused():
    print("test_bad_old_shapes_are_refused")
    node = {"scale": [0.01] * 3}

    def with_change(change, **options):
        doc, body, _ = _one_part(node, **options)
        change(doc)
        return lambda: _rig_plain(join_glb(doc, body))

    _refused(with_change(lambda d: d["accessors"][4].update(count=3)), "one float32 vector per vertex", "wrong length")
    _refused(with_change(lambda d: d["accessors"][4].update(byteOffset=10**6)), "outside the file", "data past the end")
    _refused(with_change(lambda d: d["accessors"][4]["sparse"].update(count=10**6), sparse=True),
             "outside the file", "sparse data past the end")
    _refused(with_change(lambda d: d["meshes"][0]["primitives"][0].update(targets=[{"POSITION": 99}])),
             "cannot be read", "a missing accessor")
    limit, rig_glb._MAX_BAKED_DELTAS = rig_glb._MAX_BAKED_DELTAS, 4 * 3 * 10
    try:
        with_change(lambda d: None, targets=10)()
        _check(True, "as many shapes as the limit are accepted")
        _refused(with_change(lambda d: None, targets=11), "too many morph targets", "many shapes sharing their data")
    finally:
        rig_glb._MAX_BAKED_DELTAS = limit


def test_data_past_the_end_is_never_read():
    """build_rigged_glb() can be called without validate_input_mesh()."""
    print("test_data_past_the_end_is_never_read")
    doc, body, (pos, *_) = _one_part({"scale": [-1, 1, 1]})
    mesh = trimesh.Trimesh(pos, [[0, 2, 1]], process=False)
    for what, index in (("positions", 1), ("indices", 0)):
        for change in ({"count": 90_000}, {"byteOffset": 10**6}, {"byteOffset": -10**6}, {"count": 0}):
            bad = {**doc, "accessors": [dict(a) for a in doc["accessors"]]}
            bad["accessors"][index].update(change)
            _refused(lambda: build_rigged_glb(join_glb(bad, body), mesh, *_fake_prediction(mesh)),
                     "outside the file", f"{what} with {change}")


def test_the_file_that_is_checked_is_the_file_that_is_rigged():
    """pygltflib keeps the last JSON chunk of a file, the checks read the first."""
    print("test_the_file_that_is_checked_is_the_file_that_is_rigged")
    doc, body, _ = _one_part({})
    good = join_glb(doc, body)
    doc["accessors"][0]["count"] = 90_000
    doc["nodes"][0]["scale"] = [-1, 1, 1]
    both = good + join_glb(doc, body)[12:]
    both = both[:8] + len(both).to_bytes(4, "little") + both[12:]
    _check(pygltflib.GLTF2.load_from_bytes(both).accessors[0].count == 90_000, "pygltflib reads the second document")
    _check(split_glb(good)[0]["accessors"][0]["count"] == 12, "the first document is harmless")
    _refused(lambda: _rig_plain(both), "more than one JSON chunk", "a second document")


def test_deep_node_chain():
    print("test_deep_node_chain")
    glb_bytes, _ = _make_mesh_glb()

    def deepen(glb):
        root = len(glb.nodes)
        scene = glb.scenes[glb.scene or 0]
        for i in range(3000):
            glb.nodes.append(pygltflib.Node(children=[root + i + 1]))
        glb.nodes.append(pygltflib.Node(children=list(scene.nodes)))
        scene.nodes = [root]

    data = edited(glb_bytes, deepen)
    mesh = validate_input_mesh(data)
    joints, parents, weights = _fake_prediction(mesh, n_joints=3)
    build_rigged_glb(data, mesh, joints, parents, weights)
    _check(True, "3000 nested nodes are read without recursion")


def test_second_weight_set_is_removed():
    """Weights of an earlier rig must not add to the new ones."""
    print("test_second_weight_set_is_removed")
    glb_bytes, mesh = textured_avatar_glb()
    joints, weights = skeleton_for(mesh)
    rigged = build_rigged_glb(glb_bytes, mesh, joints, MIXAMO_PARENTS, weights, joint_names=MIXAMO_JOINT_NAMES)

    def second_set(glb):
        for m in glb.meshes:
            for p in m.primitives:
                p.attributes.JOINTS_1, p.attributes.WEIGHTS_1 = p.attributes.JOINTS_0, p.attributes.WEIGHTS_0

    out = build_rigged_glb(edited(rigged, second_set), mesh, joints, MIXAMO_PARENTS, weights)
    glb = pygltflib.GLTF2.load_from_bytes(out)
    left = [p for m in glb.meshes for p in m.primitives
            if getattr(p.attributes, "JOINTS_1", None) is not None or getattr(p.attributes, "WEIGHTS_1", None) is not None]
    _check(not left, "no second set is left")


if __name__ == "__main__":
    try:
        test_skeleton_and_skinning()
        test_named_joints()
        test_blendshape_targets()
        test_zero_delta_primitives_skipped()
        test_dirty_weights_no_collapse()
        test_nonidentity_node_baked()
        test_divergent_instances_rejected()
        test_meshopt_input_decoded()
        test_legs_do_not_share_weight_across_sides()
        test_one_mesh_with_head_and_body()
        test_interleaved_attribute_at_the_end()
        test_mirrored_node_keeps_its_faces_outward()
        test_skin_moves_the_right_vertices()
        test_each_vertex_gets_its_own_face_movement()
        test_transform_reaches_normals_tangents_and_old_shapes()
        test_sparse_data_stays_valid()
        test_bad_old_shapes_are_refused()
        test_data_past_the_end_is_never_read()
        test_the_file_that_is_checked_is_the_file_that_is_rigged()
        test_deep_node_chain()
        test_second_weight_set_is_removed()
    except AssertionError:
        print("\nFAILED")
        sys.exit(1)
    print("\nALL PASSED")
