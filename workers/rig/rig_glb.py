"""Write a skeleton and skin weights into an existing GLB.

build_rigged_glb() takes the original file, joint positions and a weight for
each vertex and joint, from any predictor. It keeps materials and textures as
they are and adds:
  - the joint nodes and an inverseBindMatrices accessor
  - a skin, bound to every node that draws a mesh
  - JOINTS_0 and WEIGHTS_0 with the four strongest joints of each vertex
  - optional morph targets, such as the ARKit face shapes, on the meshes they move

The predictor's vertices may differ from those in the file: each vertex takes
the weights of the nearest predicted one. glTF ignores the transform of a
skinned node, so a transform on a drawing node is baked into its geometry,
morph targets included.

Needs numpy, scipy, pygltflib and trimesh. No GPU.
"""

from __future__ import annotations

import io
import logging

import numpy as np
import pygltflib
import trimesh
from scipy.spatial import cKDTree

from glb_checks import MAX_COORDINATE, MAX_VERTICES, InvalidMeshError, check_glb, geometry_only

log = logging.getLogger("rig.rig_glb")

ARKIT_52_BLENDSHAPES = [
    "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft",
    "browOuterUpRight", "cheekPuff", "cheekSquintLeft", "cheekSquintRight",
    "eyeBlinkLeft", "eyeBlinkRight", "eyeLookDownLeft", "eyeLookDownRight",
    "eyeLookInLeft", "eyeLookInRight", "eyeLookOutLeft", "eyeLookOutRight",
    "eyeLookUpLeft", "eyeLookUpRight", "eyeSquintLeft", "eyeSquintRight",
    "eyeWideLeft", "eyeWideRight", "jawForward", "jawLeft", "jawOpen",
    "jawRight", "mouthClose", "mouthDimpleLeft", "mouthDimpleRight",
    "mouthFrownLeft", "mouthFrownRight", "mouthFunnel", "mouthLeft",
    "mouthLowerDownLeft", "mouthLowerDownRight", "mouthPressLeft",
    "mouthPressRight", "mouthPucker", "mouthRight", "mouthRollLower",
    "mouthRollUpper", "mouthShrugLower", "mouthShrugUpper", "mouthSmileLeft",
    "mouthSmileRight", "mouthStretchLeft", "mouthStretchRight",
    "mouthUpperUpLeft", "mouthUpperUpRight", "noseSneerLeft", "noseSneerRight",
    "tongueOut",
]

# glTF constant codes (https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html).
_GLTF_FLOAT = 5126
_GLTF_UBYTE = 5121
_GLTF_USHORT = 5123
_GLTF_UINT = 5125
_GLTF_ARRAY_BUFFER = 34962
_GLTF_ELEMENT_ARRAY_BUFFER = 34963
_GLTF_TRIANGLES = 4
_INDEX_DTYPES = {_GLTF_UBYTE: "<u1", _GLTF_USHORT: "<u2", _GLTF_UINT: "<u4"}
_MAX_INFLUENCES = 4  # glTF JOINTS_0/WEIGHTS_0 carry 4 influences per set
# Old morph targets may share data, so a small file can hold very many. This is
# as much as the 52 face shapes on the largest model.
_MAX_BAKED_DELTAS = 52 * MAX_VERTICES


def _append_view(glb, blob: bytearray, data: bytes, target: int | None = None) -> int:
    """Append `data` to the GLB binary buffer (4-byte aligned) and return the
    index of a new bufferView covering it."""
    while len(blob) % 4 != 0:
        blob.append(0)
    offset = len(blob)
    blob.extend(data)
    bv = pygltflib.BufferView(buffer=0, byteOffset=offset, byteLength=len(data))
    if target is not None:
        bv.target = target
    glb.bufferViews.append(bv)
    return len(glb.bufferViews) - 1


def _add_accessor(glb, view: int, comp: int, count: int, typ: str,
                  mn=None, mx=None) -> int:
    acc = pygltflib.Accessor(
        bufferView=view, byteOffset=0, componentType=comp, count=count, type=typ,
    )
    if mn is not None:
        acc.min = mn
    if mx is not None:
        acc.max = mx
    glb.accessors.append(acc)
    return len(glb.accessors) - 1


def _read_view(glb, blob: bytearray, view: int, offset: int | None, count: int,
               dtype: str, ncomp: int) -> np.ndarray:
    """(count, ncomp) values from a buffer view, packed or interleaved."""
    bv = glb.bufferViews[view]
    width = np.dtype(dtype).itemsize * ncomp
    stride = bv.byteStride or width
    base = (bv.byteOffset or 0) + (offset or 0)
    # The last element ends after `width` bytes, not after a full stride.
    size = stride * (count - 1) + width
    # as_strided() does not check this, and would read other memory.
    if count < 1 or stride < width or base < 0 or base + size > len(blob):
        raise InvalidMeshError("input GLB is damaged: its geometry lies outside the file")
    raw = np.frombuffer(bytes(blob[base:base + size]), dtype=np.uint8)
    rows = np.lib.stride_tricks.as_strided(raw, (count, width), (stride, 1))
    return rows.copy().view(dtype).reshape(count, ncomp)


def _read_accessor(glb, blob: bytearray, acc_idx: int, dtype: str, ncomp: int) -> np.ndarray:
    acc = glb.accessors[acc_idx]
    return _read_view(glb, blob, acc.bufferView, acc.byteOffset, acc.count, dtype, ncomp)


def _read_float_attr(glb, blob: bytearray, acc_idx: int, what: str) -> np.ndarray:
    acc = glb.accessors[acc_idx]
    ncomp = {"VEC3": 3, "VEC4": 4}.get(acc.type)
    if acc.componentType != _GLTF_FLOAT or ncomp is None or acc.bufferView is None or acc.sparse:
        raise InvalidMeshError(f"unsupported {what} data; expected plain float32 vectors")
    return _read_accessor(glb, blob, acc_idx, "<f4", ncomp)


def _read_positions(glb, blob: bytearray, acc_idx: int) -> np.ndarray:
    return _read_float_attr(glb, blob, acc_idx, "POSITION")


def _write_vec_accessor(glb, blob: bytearray, data: np.ndarray) -> int:
    """Append a float VEC3/VEC4 accessor holding `data` and return its index."""
    data = np.ascontiguousarray(data.astype(np.float32))
    typ = "VEC3" if data.shape[1] == 3 else "VEC4"
    return _add_accessor(
        glb, _append_view(glb, blob, data.tobytes(), _GLTF_ARRAY_BUFFER),
        _GLTF_FLOAT, data.shape[0], typ,
        mn=data.min(axis=0).tolist(), mx=data.max(axis=0).tolist())


def _bake_world_transform(glb, blob: bytearray, prim, wm: np.ndarray) -> tuple[np.ndarray, dict]:
    """Bake the drawing node's world transform into a primitive's geometry.

    glTF ignores a skinned node's own transform: vertices must live in the
    same space as the skeleton (world). Positions, normals, and tangents are
    rewritten into NEW accessors (never in place, so accessors shared with
    other meshes stay untouched). Returns the world-space positions, and for
    _bake_morph_targets() the matrix and divisor that each attribute got."""
    rot = wm[:3, :3]
    # Normals transform by the inverse-transpose of the linear part.
    try:
        nrm_mat = np.linalg.inv(rot).T
    except np.linalg.LinAlgError as exc:
        raise InvalidMeshError("a mesh is scaled to zero by its node; cannot rig it") from exc

    mirrored = np.linalg.det(rot) < 0

    pos = _read_positions(glb, blob, prim.attributes.POSITION)
    world_pos = pos @ rot.T + wm[:3, 3]
    prim.attributes.POSITION = _write_vec_accessor(glb, blob, world_pos)
    applied = {"POSITION": (rot, 1.0), "NORMAL": (nrm_mat, 1.0), "TANGENT": (rot, 1.0)}

    nrm_acc = getattr(prim.attributes, "NORMAL", None)
    if nrm_acc is not None:
        nrm = _read_float_attr(glb, blob, nrm_acc, "NORMAL") @ nrm_mat.T
        norms = np.linalg.norm(nrm, axis=1, keepdims=True)
        nrm = np.divide(nrm, norms, out=np.zeros_like(nrm), where=norms > 1e-12)
        prim.attributes.NORMAL = _write_vec_accessor(glb, blob, nrm)
        applied["NORMAL"] = (nrm_mat, np.where(norms > 1e-12, norms, 1.0))

    tan_acc = getattr(prim.attributes, "TANGENT", None)
    if tan_acc is not None:
        tan = _read_float_attr(glb, blob, tan_acc, "TANGENT")
        txyz = tan[:, :3] @ rot.T
        norms = np.linalg.norm(txyz, axis=1, keepdims=True)
        txyz = np.divide(txyz, norms, out=np.zeros_like(txyz), where=norms > 1e-12)
        side = tan[:, 3:4] * (-1.0 if mirrored else 1.0)
        prim.attributes.TANGENT = _write_vec_accessor(
            glb, blob, np.concatenate([txyz, side], axis=1))
        applied["TANGENT"] = (rot, np.where(norms > 1e-12, norms, 1.0))

    if mirrored:
        _flip_triangles(glb, blob, prim, world_pos.shape[0])
    return world_pos, applied


def _read_deltas(glb, blob: bytearray, acc_idx: int, n_verts: int) -> np.ndarray:
    """A morph target's values. Exporters often store these as sparse data."""
    acc = glb.accessors[acc_idx]
    if acc.componentType != _GLTF_FLOAT or acc.type != "VEC3" or acc.count != n_verts:
        raise InvalidMeshError("unsupported morph target data; expected one float32 vector per vertex")
    if acc.bufferView is None:
        deltas = np.zeros((n_verts, 3), dtype=np.float32)
    else:
        deltas = _read_accessor(glb, blob, acc_idx, "<f4", 3)
    if acc.sparse:
        at, values, count = acc.sparse.indices, acc.sparse.values, acc.sparse.count
        rows = _read_view(glb, blob, at.bufferView, at.byteOffset, count, _INDEX_DTYPES[at.componentType], 1)
        deltas[rows.reshape(-1)] = _read_view(glb, blob, values.bufferView, values.byteOffset, count, "<f4", 3)
    return deltas


def _bake_morph_targets(glb, blob: bytearray, prim, n_verts: int, applied: dict) -> None:
    """Move a primitive's own morph targets into world space with its vertices.
    They are offsets, so the translation does not apply."""
    try:
        for target in prim.targets:
            for name, (matrix, divisor) in applied.items():
                if target.get(name) is not None:
                    deltas = _read_deltas(glb, blob, target[name], n_verts) @ matrix.T / divisor
                    target[name] = _write_vec_accessor(glb, blob, deltas)
    except (AttributeError, IndexError, KeyError, TypeError) as exc:
        raise InvalidMeshError("input GLB is damaged: a morph target cannot be read") from exc


def _flip_triangles(glb, blob: bytearray, prim, n_verts: int) -> None:
    """Reverse the winding. A viewer does this itself for a mirrored node, but
    not once the mirroring is part of the vertices."""
    if prim.mode not in (None, _GLTF_TRIANGLES):
        return
    if prim.indices is None:
        order = np.arange(n_verts, dtype=np.uint32)
    else:
        dtype = _INDEX_DTYPES[glb.accessors[prim.indices].componentType]
        order = _read_accessor(glb, blob, prim.indices, dtype, 1).reshape(-1).astype(np.uint32)
    order = order[: len(order) // 3 * 3].reshape(-1, 3)[:, ::-1]
    view = _append_view(glb, blob, np.ascontiguousarray(order).tobytes(), _GLTF_ELEMENT_ARRAY_BUFFER)
    prim.indices = _add_accessor(glb, view, _GLTF_UINT, order.size, "SCALAR")


def _quat_to_mat3(x, y, z, w):
    n = x * x + y * y + z * z + w * w
    if n < 1e-12:
        return np.eye(3)
    s = 2.0 / n
    return np.array([
        [1 - s * (y * y + z * z), s * (x * y - z * w),     s * (x * z + y * w)],
        [s * (x * y + z * w),     1 - s * (x * x + z * z), s * (y * z - x * w)],
        [s * (x * z - y * w),     s * (y * z + x * w),     1 - s * (x * x + y * y)],
    ])


def _local_matrix(node) -> np.ndarray:
    if node.matrix:
        # glTF stores matrices column-major; transpose to math (row-major) form.
        return np.array(node.matrix, dtype=np.float64).reshape(4, 4).T
    m = np.eye(4)
    if node.rotation:
        m[:3, :3] = _quat_to_mat3(*node.rotation)
    if node.scale:
        m[:3, :3] = m[:3, :3] @ np.diag(node.scale)
    if node.translation:
        m[:3, 3] = node.translation
    return m


def _world_matrices(glb) -> list[np.ndarray]:
    """World transform of every node, composed down the hierarchy."""
    n = len(glb.nodes)
    local = [_local_matrix(glb.nodes[i]) for i in range(n)]
    parent = {}
    for i, nd in enumerate(glb.nodes):
        for c in (nd.children or []):
            parent[c] = i
    world = list(local)
    todo = [i for i in range(n) if i not in parent]
    while todo:
        i = todo.pop()
        for c in glb.nodes[i].children or []:
            world[c] = world[i] @ local[c]
            todo.append(c)
    return world


def _normalize_blendshapes(data):
    """Coerce blendshape output into (names, deltas[K,V,3]). Accepts a
    {name: (V,3)} dict, a {"names":[...], "deltas": array} dict, or a bare
    (K,V,3) array (named positionally from ARKIT_52_BLENDSHAPES)."""
    if isinstance(data, dict):
        if "deltas" in data:
            deltas = np.asarray(data["deltas"], dtype=np.float32)
            names = list(data.get("names") or ARKIT_52_BLENDSHAPES[: len(deltas)])
        else:
            names = list(data.keys())
            deltas = np.stack([np.asarray(data[k], dtype=np.float32) for k in names], axis=0)
    else:
        deltas = np.asarray(data, dtype=np.float32)
        names = list(ARKIT_52_BLENDSHAPES[: len(deltas)])
    if deltas.ndim != 3 or deltas.shape[-1] != 3:
        raise RuntimeError(f"blendshape deltas must be (K,V,3); got {deltas.shape}")
    if len(names) < len(deltas):
        names += [f"blendshape_{i}" for i in range(len(names), len(deltas))]
    return names[: len(deltas)], deltas


def _top_influences(weights, n_joints):
    """Sanitize the (V,J) weight matrix and reduce it to (V,4) joint indices +
    (V,4) normalized weights. Every vertex is guaranteed a unit weight sum: a
    vertex the model left empty is pinned to joint 0 rather than collapsing to
    the origin under linear-blend skinning."""
    w = np.nan_to_num(np.asarray(weights, dtype=np.float32),
                      nan=0.0, posinf=0.0, neginf=0.0)
    np.clip(w, 0.0, None, out=w)
    if w.shape[1] < _MAX_INFLUENCES:
        w = np.pad(w, ((0, 0), (0, _MAX_INFLUENCES - w.shape[1])))

    order = np.argsort(-w, axis=1)[:, :_MAX_INFLUENCES]
    top = np.take_along_axis(w, order, axis=1).astype(np.float32)

    empty = top.sum(axis=1) <= 0.0
    if empty.any():
        order[empty] = 0
        top[empty] = 0.0
        top[empty, 0] = 1.0

    top /= top.sum(axis=1, keepdims=True)
    # glTF wants joint 0 wherever the weight is zero.
    joint_idx = np.where(top > 0.0, np.clip(order, 0, max(n_joints - 1, 0)), 0)
    return joint_idx, top


# Leg chains in root-to-tip order, matched by the name after any "prefix:"
# (Mixamo's "mixamorig:LeftUpLeg" and a bare "LeftUpLeg" both resolve).
_LEG_BONES = ("UpLeg", "Leg", "Foot", "ToeBase", "Toe_End")
# Width of the soft left/right handover at the body midline, as a fraction of
# leg length. Narrow on purpose: wide enough that fused crotch geometry bends
# without tearing, narrow enough that an inner-thigh surface commits fully to
# its own leg.
_LEG_SIDE_BAND = 0.01


def _leg_chains(joint_names):
    """Paired (left, right) joint-index lists for the leg chains, or None when
    the skeleton has no recognizable two-leg chain."""
    if joint_names is None:
        return None
    by_name = {str(n).rsplit(":", 1)[-1]: i for i, n in enumerate(joint_names)}
    left, right = [], []
    for bone in _LEG_BONES:
        li, ri = by_name.get("Left" + bone), by_name.get("Right" + bone)
        if li is not None and ri is not None:
            left.append(li)
            right.append(ri)
    return (left, right) if len(left) >= 2 else None


def _distance_to_polyline(points, chain):
    """Distance from each of (M,3) points to the polyline through (K,3) chain."""
    best = np.full(points.shape[0], np.inf, dtype=np.float64)
    for a, b in zip(chain[:-1], chain[1:]):
        ab = b - a
        denom = float(ab @ ab)
        t = np.zeros(points.shape[0]) if denom <= 0.0 else np.clip(((points - a) @ ab) / denom, 0.0, 1.0)
        d = np.linalg.norm(points - (a + t[:, None] * ab), axis=1)
        np.minimum(best, d, out=best)
    return best


def _separate_leg_weights(rows, positions, joints, chains):
    """Commit each vertex's leg weight to the leg it actually sits on.

    The predictor blends left- and right-leg influence on surfaces between
    close-set legs (wide trousers, skirts, fused crotch geometry), and the
    nearest-point transfer can hand an inner-thigh vertex the OTHER leg's
    prediction outright. Either way, moving one leg drags those vertices along
    and stretches a curtain of cloth between the legs. Here the total leg-chain
    mass per chain level (thigh, shin, foot...) is kept, and redistributed by
    which leg's bone chain the vertex is nearer to, with a narrow soft band at
    the midline. Non-leg influences (hips, spine, hands) are untouched.
    """
    left, right = chains
    lc = joints[left].astype(np.float64)
    rc = joints[right].astype(np.float64)
    leg_len = float(np.linalg.norm(np.diff(lc, axis=0), axis=1).sum())
    if leg_len <= 0.0:
        return rows
    pts = np.asarray(positions, dtype=np.float64)
    gap = _distance_to_polyline(pts, rc) - _distance_to_polyline(pts, lc)
    to_left = (0.5 * (1.0 + np.tanh(gap / (_LEG_SIDE_BAND * leg_len)))).astype(np.float32)
    mass = rows[:, left] + rows[:, right]
    rows[:, left] = mass * to_left[:, None]
    rows[:, right] = mass * (1.0 - to_left[:, None])
    return rows


def _morph_targets(glb, blob: bytearray, deltas: np.ndarray, nearest: np.ndarray) -> list:
    """One POSITION target per shape. Shapes that move nothing here share one
    block of zeros."""
    targets, still = [], None
    for shape in deltas:
        d = shape[nearest]
        if d.any():
            index = _write_vec_accessor(glb, blob, d)
        else:
            if still is None:
                still = _write_vec_accessor(glb, blob, d)
            index = still
        targets.append(pygltflib.Attributes(POSITION=index))
    return targets


def validate_input_mesh(mesh_bytes: bytes) -> trimesh.Trimesh:
    """Raise InvalidMeshError, with the reason, for a file that cannot be
    rigged. Returns its triangles in world space, without materials."""
    plain = geometry_only(*check_glb(mesh_bytes))
    try:
        mesh = trimesh.load(io.BytesIO(plain), file_type="glb", force="mesh")
    except Exception as exc:
        log.warning("input GLB failed to parse: %s", exc, exc_info=True)
        raise InvalidMeshError("input GLB could not be parsed as a mesh") from exc

    faces = getattr(mesh, "faces", None)
    if faces is None or len(faces) == 0:
        raise InvalidMeshError(
            "input GLB contains no triangles; rigging needs a surface mesh, "
            "not a point cloud or a curves-only export"
        )
    # Written so that NaN, which an overflow can leave, is refused too.
    if not (np.abs(mesh.vertices) < MAX_COORDINATE).all():
        raise InvalidMeshError("input GLB is damaged: its nodes scale or move it too far")
    if float(np.sum(mesh.area_faces)) <= 0.0:
        raise InvalidMeshError(
            "input GLB has zero surface area; every triangle is degenerate"
        )
    return mesh


def build_rigged_glb(mesh_bytes, mesh, joints, parents, weights,
                     blendshape_data=None, joint_names=None):
    """Author a fully rigged GLB from the raw mesh and the model's predictions.
    Returns the serialized GLB bytes. `mesh` is the trimesh (or any object with
    a .vertices array) the weights were computed over, in the SAME world space
    as the original GLB; `joints` (J,3) world-space, `parents` (J,) with -1 (or
    any out-of-range value) marking roots, `weights` (V,J). `joint_names` is an
    optional list of J bone names; unnamed joints fall back to joint_i.

    With Mixamo leg names (LeftUpLeg, RightUpLeg, LeftLeg and so on, after any
    "prefix:"), the weights of the two legs are divided again by which leg a
    vertex is closer to."""
    glb = pygltflib.GLTF2.load_from_bytes(mesh_bytes)
    blob = bytearray(glb.binary_blob() or b"")
    for acc in glb.accessors:
        # pygltflib fills in 0, which glTF forbids on sparse data without a view.
        if acc.bufferView is None:
            acc.byteOffset = None

    joints = np.asarray(joints, dtype=np.float32).reshape(-1, 3)        # (J,3) world-space
    parents = np.asarray(parents).astype(np.int64).reshape(-1)          # (J,)
    n_joints = joints.shape[0]
    n_verts = len(mesh.vertices)
    weights = np.asarray(weights, dtype=np.float32)                     # (V,J)
    if parents.shape[0] != n_joints:
        raise RuntimeError(f"joints/parents length mismatch: {n_joints} vs {parents.shape[0]}")
    if weights.ndim != 2 or weights.shape[1] != n_joints:
        raise RuntimeError(f"skinning weights must be (V,{n_joints}); got {weights.shape}")
    if weights.shape[0] != n_verts:
        raise RuntimeError(
            f"weights rows ({weights.shape[0]}) != mesh vertices ({n_verts}); "
            "predictor output is not aligned to the input mesh"
        )
    if joint_names is not None and len(joint_names) != n_joints:
        raise RuntimeError(
            f"joint_names length ({len(joint_names)}) != joints ({n_joints})"
        )

    if not glb.scenes:
        glb.scenes.append(pygltflib.Scene(nodes=[]))
    scene = glb.scenes[glb.scene if glb.scene is not None else 0]

    # Of the original nodes, before the joint nodes are added.
    world_mats = _world_matrices(glb)

    # Joint nodes: parent-relative translations, identity bind rotations.
    base_node = len(glb.nodes)
    joint_nodes = [base_node + i for i in range(n_joints)]
    child_map: dict[int, list[int]] = {i: [] for i in range(n_joints)}
    for i in range(n_joints):
        p = int(parents[i])
        if 0 <= p < n_joints:
            child_map[p].append(joint_nodes[i])
    for i in range(n_joints):
        p = int(parents[i])
        origin = joints[p] if 0 <= p < n_joints else np.zeros(3, dtype=np.float32)
        local = (joints[i] - origin).astype(float)
        node = pygltflib.Node(
            name=str(joint_names[i]) if joint_names is not None else f"joint_{i}",
            translation=[local[0], local[1], local[2]],
        )
        if child_map[i]:
            node.children = child_map[i]
        glb.nodes.append(node)
    roots = [joint_nodes[i] for i in range(n_joints) if not 0 <= int(parents[i]) < n_joints]
    for r in roots:
        if r not in scene.nodes:
            scene.nodes.append(r)

    # inverseBindMatrices: inverse(world bind) = translate(-world), column-major.
    ibm = np.zeros((n_joints, 16), dtype=np.float32)
    ibm[:, 0] = ibm[:, 5] = ibm[:, 10] = ibm[:, 15] = 1.0
    ibm[:, 12] = -joints[:, 0]
    ibm[:, 13] = -joints[:, 1]
    ibm[:, 14] = -joints[:, 2]
    ibm_acc = _add_accessor(glb, _append_view(glb, blob, ibm.tobytes()), _GLTF_FLOAT, n_joints, "MAT4")

    skin = pygltflib.Skin(joints=joint_nodes, inverseBindMatrices=ibm_acc)
    if roots:
        skin.skeleton = roots[0]
    glb.skins.append(skin)
    skin_idx = len(glb.skins) - 1

    # Smallest legal integer width for joint indices (u8 covers the 52 Mixamo joints).
    if n_joints <= 256:
        joint_comp, joint_dtype = _GLTF_UBYTE, np.uint8
    elif n_joints <= 65536:
        joint_comp, joint_dtype = _GLTF_USHORT, np.uint16
    else:
        raise RuntimeError(f"too many joints for glTF skinning: {n_joints}")

    # Sanitized once here; the per-primitive top-4 reduction happens after the
    # nearest-point transfer so leg separation can use each GLB vertex's own
    # position rather than the predictor vertex it happened to land on.
    weights = np.clip(np.nan_to_num(weights, nan=0.0, posinf=0.0, neginf=0.0), 0.0, None)
    leg_chains = _leg_chains(joint_names)
    kdt = cKDTree(np.asarray(mesh.vertices, dtype=np.float32))
    blend = _normalize_blendshapes(blendshape_data) if blendshape_data is not None else None
    bs_deltas = blend[1] if blend else None
    moves = np.abs(bs_deltas).max(axis=(0, 2)) > 1e-7 if blend else None

    # Map original nodes to meshes, so we can attach the skin to the right node.
    mesh_to_nodes: dict[int, list[int]] = {}
    for ni in range(base_node):
        node = glb.nodes[ni]
        if node.mesh is not None:
            mesh_to_nodes.setdefault(node.mesh, []).append(ni)

    skinned_any = False
    baked_deltas = 0
    for mi, gmesh in enumerate(glb.meshes):
        nodes = mesh_to_nodes.get(mi, [])
        # Joints are world-space, and glTF ignores a skinned node's own
        # transform, so a mesh drawn under a non-identity transform gets that
        # transform BAKED into fresh geometry accessors. A mesh instanced by
        # several nodes with DIFFERENT world transforms cannot be skinned to
        # one world-space skeleton: that stays a loud error.
        node_mats = [world_mats[ni] for ni in nodes] or [np.eye(4)]
        wm = node_mats[0]
        if any(not np.allclose(m, wm, atol=1e-4) for m in node_mats[1:]):
            raise InvalidMeshError(
                f"mesh {mi} is instanced by nodes with different transforms; "
                "cannot rig one skeleton across divergent instances"
            )
        bake = not np.allclose(wm, np.eye(4), atol=1e-4)

        # glTF wants the same morph targets on every primitive of a mesh, so
        # one primitive that moves gives them to its neighbours. A mesh where
        # nothing moves gets none, which keeps bodies and clothes small.
        prim_verts: list[tuple] = []
        baked: list[tuple] = []
        mesh_moves = False
        for prim in gmesh.primitives:
            pos_acc = getattr(prim.attributes, "POSITION", None)
            if pos_acc is None:
                continue
            if bake:
                world_pos, applied = _bake_world_transform(glb, blob, prim, wm)
                if prim.targets:
                    baked.append((prim, len(world_pos), applied))
            else:
                world_pos = _read_positions(glb, blob, pos_acc)    # (M,3) primitive order
            _, nearest = kdt.query(world_pos, k=1)                 # (M,) -> mesh vertex index
            nearest = np.asarray(nearest).reshape(-1)

            rows = weights[nearest]                                # (M,J)
            if leg_chains is not None:
                rows = _separate_leg_weights(rows, world_pos, joints, leg_chains)
            joint_idx, top_w = _top_influences(rows, n_joints)
            j0 = np.ascontiguousarray(joint_idx.astype(joint_dtype))
            w0 = np.ascontiguousarray(top_w.astype(np.float32))
            prim.attributes.JOINTS_0 = _add_accessor(
                glb, _append_view(glb, blob, j0.tobytes(), _GLTF_ARRAY_BUFFER),
                joint_comp, world_pos.shape[0], "VEC4")
            # Left over from an earlier rig, these would add to the new weights.
            prim.attributes.JOINTS_1 = prim.attributes.WEIGHTS_1 = None
            prim.attributes.WEIGHTS_0 = _add_accessor(
                glb, _append_view(glb, blob, w0.tobytes(), _GLTF_ARRAY_BUFFER),
                _GLTF_FLOAT, world_pos.shape[0], "VEC4")

            if bs_deltas is not None:
                prim_verts.append((prim, nearest))
                mesh_moves = mesh_moves or bool(moves[nearest].any())
            skinned_any = True

        if mesh_moves:
            for prim, nearest in prim_verts:
                prim.targets = _morph_targets(glb, blob, bs_deltas, nearest)
            gmesh.weights = [0.0] * len(bs_deltas)
            gmesh.extras = {**(gmesh.extras or {}), "targetNames": blend[0]}
        else:
            for prim, n, applied in baked:
                baked_deltas += n * sum(len(target) for target in prim.targets)
                if baked_deltas > _MAX_BAKED_DELTAS:
                    raise InvalidMeshError("input GLB has too many morph targets; remove some first")
                _bake_morph_targets(glb, blob, prim, n, applied)

        # Bind the skin to every node that draws this mesh (create one if none).
        if not nodes:
            new_ni = len(glb.nodes)
            glb.nodes.append(pygltflib.Node(mesh=mi, skin=skin_idx))
            scene.nodes.append(new_ni)
        else:
            for ni in nodes:
                node = glb.nodes[ni]
                node.skin = skin_idx
                # The transform is baked into the geometry now. Clear it on
                # childless nodes so non-spec-strict viewers agree with the
                # baked positions; keep it when children depend on it (spec
                # viewers ignore a skinned node's transform either way).
                if bake and not node.children:
                    node.matrix = None
                    node.translation = None
                    node.rotation = None
                    node.scale = None

    if not skinned_any:
        raise InvalidMeshError("no mesh primitive with POSITION found; cannot rig")

    log.info(
        "Rigged GLB: %d joints (%s indices), 4 influences/vertex, %d morph targets",
        n_joints, "u8" if joint_comp == _GLTF_UBYTE else "u16",
        len(blend[0]) if blend else 0,
    )

    glb.set_binary_blob(bytes(blob))
    if not glb.buffers:
        glb.buffers.append(pygltflib.Buffer())
    glb.buffers[0].byteLength = len(blob)
    out = glb.save_to_bytes()
    return b"".join(out) if isinstance(out, (list, tuple)) else out
