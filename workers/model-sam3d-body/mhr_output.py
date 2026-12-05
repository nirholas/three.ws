"""The MHR output contract of the SAM 3D Body worker: documented dimensions,
validation of what the model returned, and the GLB of the posed mesh.

Dimensions are read from the pinned upstream
(facebookresearch/sam-3d-body, sam_3d_body/models/heads/mhr_head.py):

  shape       45   identity PCA coefficients (num_shape_comps)
  scale       28   bone-scale PCA coefficients (num_scale_comps)
  body_pose  130   MHR body pose in Euler form (the 136-wide model pose minus
                   3 translation and 3 global rotation parameters)
  hand_pose  108   2 x 54 hand PCA coefficients, left then right
  expression  72   facial expression coefficients (num_face_comps). The released
                   checkpoints multiply this head's output by zero, so the
                   values are 0.0. They are returned so callers keep a stable
                   schema for a future checkpoint.
  global_rot   3   root rotation, Euler
  keypoints   70   the MHR70 keypoint set, 2D in pixels and 3D in meters
  vertices 18439   MHR level-of-detail 1 mesh
  faces    36874   triangles of that mesh

Output stays MHR. Nothing here converts to SMPL or any other body model.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

import numpy as np

SHAPE_DIM = 45
SCALE_DIM = 28
BODY_POSE_DIM = 130
HAND_POSE_DIM = 108
EXPRESSION_DIM = 72
GLOBAL_ROT_DIM = 3
KEYPOINT_COUNT = 70
VERTEX_COUNT = 18439
FACE_COUNT = 36874

PARAMETER_DIMS = {
    "shape": SHAPE_DIM,
    "scale": SCALE_DIM,
    "body_pose": BODY_POSE_DIM,
    "hand_pose": HAND_POSE_DIM,
    "expression": EXPRESSION_DIM,
    "global_rot": GLOBAL_ROT_DIM,
}


class InvalidModelOutput(ValueError):
    """The model returned something that is not the documented MHR layout."""


@dataclass
class PersonResult:
    """One reconstructed person, in the units the model emits."""

    bbox: tuple[float, float, float, float]  # pixels of the processed image
    detection_score: Optional[float]  # None when the caller supplied the box
    focal_length: float  # pixels
    cam_t: np.ndarray  # (3,) meters, camera frame
    shape: np.ndarray
    scale: np.ndarray
    body_pose: np.ndarray
    hand_pose: np.ndarray
    expression: np.ndarray
    global_rot: np.ndarray
    keypoints_2d: np.ndarray  # (70, 2) pixels
    keypoints_3d: np.ndarray  # (70, 3) meters
    vertices: np.ndarray  # (18439, 3) meters, camera axes (y down, z forward), body-local
    faces: np.ndarray  # (36874, 3)
    extras: dict = field(default_factory=dict)


def validate_person(person: PersonResult) -> None:
    """Raise InvalidModelOutput unless every field has the documented shape and is finite."""
    for name, dim in PARAMETER_DIMS.items():
        value = np.asarray(getattr(person, name))
        if value.shape != (dim,):
            raise InvalidModelOutput(f"{name} has shape {value.shape}, expected ({dim},)")
        if not np.isfinite(value).all():
            raise InvalidModelOutput(f"{name} contains non-finite values")
    for name, shape in (
        ("cam_t", (3,)),
        ("keypoints_2d", (KEYPOINT_COUNT, 2)),
        ("keypoints_3d", (KEYPOINT_COUNT, 3)),
        ("vertices", (VERTEX_COUNT, 3)),
        ("faces", (FACE_COUNT, 3)),
    ):
        value = np.asarray(getattr(person, name))
        if value.shape != shape:
            raise InvalidModelOutput(f"{name} has shape {value.shape}, expected {shape}")
    if not np.isfinite(np.asarray(person.vertices)).all():
        raise InvalidModelOutput("vertices contain non-finite values")
    faces = np.asarray(person.faces)
    if faces.min() < 0 or faces.max() >= VERTEX_COUNT:
        raise InvalidModelOutput("faces index outside the vertex array")
    if not np.isfinite(person.focal_length) or person.focal_length <= 0:
        raise InvalidModelOutput("focal_length must be a positive number")


def mesh_to_glb(vertices: np.ndarray, faces: np.ndarray, name: str) -> bytes:
    """GLB of the posed MHR mesh.

    The model emits vertices in camera axes (y down, z forward). glTF is y up,
    so y and z are negated, which is MHR's own native frame. The mesh stays
    body-local (the camera translation is returned in the JSON, not baked in),
    in meters, one named node."""
    import trimesh

    native = np.asarray(vertices, dtype=np.float64) * np.array([1.0, -1.0, -1.0])
    mesh = trimesh.Trimesh(vertices=native, faces=np.asarray(faces, dtype=np.int64), process=False)
    scene = trimesh.Scene()
    scene.add_geometry(mesh, node_name=name, geom_name=name)
    data = scene.export(file_type="glb")
    return data if isinstance(data, (bytes, bytearray)) else bytes(data)


def person_to_json(person: PersonResult, index: int, include_keypoints_3d: bool) -> dict:
    """The JSON the worker returns for one person (mesh URLs are added by the caller)."""
    out = {
        "index": index,
        "bbox": [round(float(v), 2) for v in person.bbox],
        "detection_score": None if person.detection_score is None else round(float(person.detection_score), 4),
        "focal_length_px": round(float(person.focal_length), 3),
        "cam_t": [float(v) for v in person.cam_t],
        "global_rot": [float(v) for v in person.global_rot],
        "shape": [float(v) for v in person.shape],
        "scale": [float(v) for v in person.scale],
        "body_pose": [float(v) for v in person.body_pose],
        "hand_pose": [float(v) for v in person.hand_pose],
        "expression": [float(v) for v in person.expression],
        "keypoints_2d": [[round(float(x), 2), round(float(y), 2)] for x, y in person.keypoints_2d],
        "vertex_count": int(person.vertices.shape[0]),
        "face_count": int(person.faces.shape[0]),
    }
    if include_keypoints_3d:
        out["keypoints_3d"] = [[float(x), float(y), float(z)] for x, y, z in person.keypoints_3d]
    return out


