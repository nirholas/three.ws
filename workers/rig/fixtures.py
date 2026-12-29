"""A small made-up avatar, skeleton and face template for the tests."""

import io

import numpy as np
import pygltflib
import trimesh
from PIL import Image

from rig_glb import ARKIT_52_BLENDSHAPES

# MIA's MIXAMO_JOINTS (util/dataset_mixamo.py at the commit the Dockerfile
# pins), as {bone: parent}. Order matters: it is the column order of the
# predicted weight matrix. Hips is the root; HeadTop_End and the eye bones are
# deliberately absent upstream.
_FINGERS = ("Thumb", "Index", "Middle", "Ring", "Pinky")


def mixamo_hierarchy():
    tree = [
        ("Hips", None),
        ("Spine", "Hips"),
        ("Spine1", "Spine"),
        ("Spine2", "Spine1"),
        ("Neck", "Spine2"),
        ("Head", "Neck"),
    ]
    for side in ("Left", "Right"):
        tree += [
            (f"{side}Shoulder", "Spine2"),
            (f"{side}Arm", f"{side}Shoulder"),
            (f"{side}ForeArm", f"{side}Arm"),
            (f"{side}Hand", f"{side}ForeArm"),
        ]
        for finger in _FINGERS:
            for seg in (1, 2, 3):
                parent = f"{side}Hand{finger}{seg - 1}" if seg > 1 else f"{side}Hand"
                tree.append((f"{side}Hand{finger}{seg}", parent))
    for side in ("Left", "Right"):
        tree += [
            (f"{side}UpLeg", "Hips"),
            (f"{side}Leg", f"{side}UpLeg"),
            (f"{side}Foot", f"{side}Leg"),
            (f"{side}ToeBase", f"{side}Foot"),
        ]
    names = [f"mixamorig:{n}" for n, _ in tree]
    index = {n: i for i, n in enumerate(names)}
    parents = np.array(
        [-1 if p is None else index[f"mixamorig:{p}"] for _, p in tree],
        dtype=np.int64,
    )
    return names, parents


MIXAMO_JOINT_NAMES, MIXAMO_PARENTS = mixamo_hierarchy()
HEAD_JOINT = MIXAMO_JOINT_NAMES.index("mixamorig:Head")


def textured_avatar_glb():
    """A head sphere over a body box, the head carrying a real PBR texture.

    Two geometries so the blendshape localization has a body primitive to skip,
    and a texture so material preservation is observable in the output bytes.
    """
    head = trimesh.creation.icosphere(subdivisions=2, radius=0.16)
    head.apply_translation((0.0, 1.62, 0.0))
    pixels = np.zeros((8, 8, 3), dtype=np.uint8)
    pixels[::2, ::2] = (210, 170, 140)
    pixels[1::2, 1::2] = (120, 90, 70)
    head.visual = trimesh.visual.TextureVisuals(
        uv=np.random.default_rng(7).random((len(head.vertices), 2)),
        image=Image.fromarray(pixels),
    )

    body = trimesh.creation.box(extents=(0.45, 1.45, 0.25))
    body.apply_translation((0.0, 0.73, 0.0))

    scene = trimesh.Scene()
    scene.add_geometry(head, node_name="head", geom_name="head")
    scene.add_geometry(body, node_name="body", geom_name="body")
    glb_bytes = scene.export(file_type="glb")
    merged = trimesh.load(io.BytesIO(glb_bytes), file_type="glb", force="mesh")
    return glb_bytes, merged


def skeleton_for(mesh):
    """Place the 52 joints inside the mesh bounds and weight verts to the
    nearest one, the shape (not the accuracy) of a real prediction."""
    lo, hi = mesh.bounds
    height = float(hi[1] - lo[1])
    joints = np.zeros((len(MIXAMO_JOINT_NAMES), 3), dtype=np.float32)
    # Spread the chain vertically by depth so no two joints coincide, and pin
    # the head bone into the actual head sphere so the head mask is meaningful.
    depth = np.zeros(len(MIXAMO_JOINT_NAMES), dtype=np.int64)
    for i, p in enumerate(MIXAMO_PARENTS):
        depth[i] = 0 if p < 0 else depth[p] + 1
    for i, name in enumerate(MIXAMO_JOINT_NAMES):
        joints[i, 1] = lo[1] + height * (0.45 + 0.02 * depth[i])
        side = -0.06 if "Left" in name else (0.06 if "Right" in name else 0.0)
        joints[i, 0] = side
    joints[HEAD_JOINT] = (0.0, float(hi[1]) - 0.16, 0.0)

    verts = np.asarray(mesh.vertices, dtype=np.float32)
    d = np.linalg.norm(verts[:, None, :] - joints[None, :, :], axis=2)
    weights = np.zeros_like(d, dtype=np.float32)
    weights[np.arange(len(verts)), np.argmin(d, axis=1)] = 1.0
    return joints, weights


def arkit_template(head_height):
    """A template head shaped like the target's, with a nonzero delta on every
    ARKit shape, so transfer output is checkable per shape."""
    rng = np.random.default_rng(11)
    pts = rng.normal(size=(400, 3)).astype(np.float32)
    pts /= np.linalg.norm(pts, axis=1, keepdims=True)
    verts = (pts * (head_height / 2.0)).astype(np.float32)
    deltas = np.zeros((52, verts.shape[0], 3), dtype=np.float32)
    for k in range(52):
        deltas[k, :, 1] = 0.01 * (k + 1)
    return {"names": list(ARKIT_52_BLENDSHAPES), "verts": verts, "deltas": deltas}


def save_template(path, head_height=0.32):
    t = arkit_template(head_height)
    np.savez_compressed(path, names=np.array(t["names"]), verts=t["verts"], deltas=t["deltas"])


def to_bytes(glb) -> bytes:
    return b"".join(glb.save_to_bytes())


def edited(glb_bytes, change) -> bytes:
    """The same file after change(document)."""
    glb = pygltflib.GLTF2.load_from_bytes(glb_bytes)
    change(glb)
    return to_bytes(glb)
