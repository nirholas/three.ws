"""The standard humanoid: bone names, hierarchy and rest pose.

Bone names follow the VRM humanoid specification so the rig maps 1:1 onto VRM
avatars and close to Unity's Mecanim humanoid. The rest pose is a T-pose in
metres for a 1.70 m figure: Y up, facing +Z, the character's left on +X, and
every bone's rest LOCAL rotation is identity. That last property makes a
bone's animated world rotation equal to its rotation away from the T-pose,
which is the quantity retargeting needs.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

# (name, parent, rest WORLD position of the joint)
_BONES: list[tuple[str, str | None, tuple[float, float, float]]] = [
    ("root", None, (0.0, 0.0, 0.0)),
    ("hips", "root", (0.0, 0.95, 0.0)),
    ("spine", "hips", (0.0, 1.05, 0.0)),
    ("chest", "spine", (0.0, 1.18, 0.0)),
    ("upperChest", "chest", (0.0, 1.31, 0.0)),
    ("neck", "upperChest", (0.0, 1.47, 0.0)),
    ("head", "neck", (0.0, 1.57, 0.0)),
    ("leftShoulder", "upperChest", (0.02, 1.41, 0.0)),
    ("leftUpperArm", "leftShoulder", (0.18, 1.41, 0.0)),
    ("leftLowerArm", "leftUpperArm", (0.46, 1.41, 0.0)),
    ("leftHand", "leftLowerArm", (0.72, 1.41, 0.0)),
    ("rightShoulder", "upperChest", (-0.02, 1.41, 0.0)),
    ("rightUpperArm", "rightShoulder", (-0.18, 1.41, 0.0)),
    ("rightLowerArm", "rightUpperArm", (-0.46, 1.41, 0.0)),
    ("rightHand", "rightLowerArm", (-0.72, 1.41, 0.0)),
    ("leftUpperLeg", "hips", (0.09, 0.90, 0.0)),
    ("leftLowerLeg", "leftUpperLeg", (0.09, 0.48, 0.0)),
    ("leftFoot", "leftLowerLeg", (0.09, 0.08, 0.0)),
    ("leftToes", "leftFoot", (0.09, 0.02, 0.13)),
    ("rightUpperLeg", "hips", (-0.09, 0.90, 0.0)),
    ("rightLowerLeg", "rightUpperLeg", (-0.09, 0.48, 0.0)),
    ("rightFoot", "rightLowerLeg", (-0.09, 0.08, 0.0)),
    ("rightToes", "rightFoot", (-0.09, 0.02, 0.13)),
]

# End points used for bone directions and for drawing/meshing; not joints.
TIPS: dict[str, tuple[float, float, float]] = {
    "head": (0.0, 1.75, 0.0),
    "leftHand": (0.90, 1.41, 0.0),
    "rightHand": (-0.90, 1.41, 0.0),
    "leftToes": (0.09, 0.0, 0.20),
    "rightToes": (-0.09, 0.0, 0.20),
}

# Which child defines each bone's direction (bones with several children).
PRIMARY_CHILD = {
    "root": "hips",
    "hips": "spine",
    "upperChest": "neck",
}

HEEL = {"left": (0.09, 0.0, -0.05), "right": (-0.09, 0.0, -0.05)}


@dataclass(frozen=True)
class Skeleton:
    names: tuple[str, ...]
    parents: tuple[int, ...]  # -1 for the root
    rest_world: np.ndarray  # (J, 3)
    rest_offset: np.ndarray  # (J, 3) joint position relative to parent (rest local translation)

    def index(self, name: str) -> int:
        return self.names.index(name)

    def children(self, j: int) -> list[int]:
        return [i for i, p in enumerate(self.parents) if p == j]

    def direction(self, j: int) -> np.ndarray:
        """Unit rest direction of bone ``j`` (towards its primary child or tip)."""
        name = self.names[j]
        if name in TIPS:
            tip = np.array(TIPS[name])
        else:
            child = PRIMARY_CHILD.get(name)
            kids = self.children(j)
            if child is not None:
                tip = self.rest_world[self.index(child)]
            elif kids:
                tip = self.rest_world[kids[0]]
            else:
                return np.array([0.0, 1.0, 0.0])
        d = tip - self.rest_world[j]
        n = np.linalg.norm(d)
        return d / n if n > 1e-9 else np.array([0.0, 1.0, 0.0])

    @property
    def hip_height(self) -> float:
        return float(self.rest_world[self.index("hips"), 1])


def standard() -> Skeleton:
    names = tuple(b[0] for b in _BONES)
    parents = tuple(-1 if b[1] is None else names.index(b[1]) for b in _BONES)
    world = np.array([b[2] for b in _BONES], dtype=np.float64)
    offset = np.array([world[j] - (world[p] if p >= 0 else 0.0) for j, p in enumerate(parents)])
    return Skeleton(names, parents, world, offset)


STANDARD = standard()
BONES = STANDARD.names


def forward_kinematics(sk: Skeleton, local_rot: np.ndarray, root_pos: np.ndarray,
                       offsets: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray]:
    """World rotations and positions from local rotations.

    ``local_rot``: (..., J, 4); ``root_pos``: (..., 3) world position of joint 0.
    Returns (world_rot (..., J, 4), world_pos (..., J, 3)).
    """
    from . import quat as Q

    offsets = sk.rest_offset if offsets is None else offsets
    lead = local_rot.shape[:-2]
    wr = np.empty(lead + (len(sk.names), 4))
    wp = np.empty(lead + (len(sk.names), 3))
    for j, p in enumerate(sk.parents):
        if p < 0:
            wr[..., j, :] = local_rot[..., j, :]
            wp[..., j, :] = root_pos
        else:
            wr[..., j, :] = Q.mul(wr[..., p, :], local_rot[..., j, :])
            wp[..., j, :] = wp[..., p, :] + Q.rotate(wr[..., p, :], np.broadcast_to(offsets[j], lead + (3,)))
    return wr, wp


def world_to_local(sk: Skeleton, world_rot: np.ndarray) -> np.ndarray:
    from . import quat as Q

    out = np.empty_like(world_rot)
    for j, p in enumerate(sk.parents):
        out[..., j, :] = world_rot[..., j, :] if p < 0 else Q.mul(Q.conj(world_rot[..., p, :]), world_rot[..., j, :])
    return Q.normalize(out)
