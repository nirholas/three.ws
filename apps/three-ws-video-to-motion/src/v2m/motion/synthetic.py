"""Synthetic BlazePose landmarks from a posed standard skeleton.

Used by the tests ("known pose in, known rotations out") and by the
benchmark's solver self-check. Landmarks are placed where BlazePose would put
them on a body posed by forward kinematics.
"""

from __future__ import annotations

import numpy as np

from . import quat as Q
from .skeleton import STANDARD, Skeleton, forward_kinematics


def landmarks(world_rot: np.ndarray, world_pos: np.ndarray, sk: Skeleton = STANDARD) -> np.ndarray:
    """(T, 33, 3) landmarks from FK world rotations/positions of the standard skeleton."""
    j = sk.index
    t_count = world_pos.shape[0]
    p = np.zeros((t_count, 33, 3))

    def at(bone: str, local: tuple[float, float, float]) -> np.ndarray:
        return world_pos[:, j(bone)] + Q.rotate(world_rot[:, j(bone)], np.broadcast_to(np.array(local), (t_count, 3)))

    head = "head"
    p[:, 0] = at(head, (0.0, 0.08, 0.10))  # nose
    for i, (x, y, z) in {1: (0.02, 0.11, 0.09), 2: (0.035, 0.11, 0.085), 3: (0.05, 0.11, 0.08),
                         4: (-0.02, 0.11, 0.09), 5: (-0.035, 0.11, 0.085), 6: (-0.05, 0.11, 0.08),
                         7: (0.075, 0.09, 0.0), 8: (-0.075, 0.09, 0.0),
                         9: (0.025, 0.03, 0.085), 10: (-0.025, 0.03, 0.085)}.items():
        p[:, i] = at(head, (x, y, z))
    for side, s, base in (("left", 1.0, 11), ("right", -1.0, 12)):
        p[:, base] = world_pos[:, j(f"{side}UpperArm")]
        p[:, base + 2] = world_pos[:, j(f"{side}LowerArm")]
        p[:, base + 4] = world_pos[:, j(f"{side}Hand")]
        p[:, base + 6] = at(f"{side}Hand", (s * 0.17, 0.0, -0.03))  # pinky
        p[:, base + 8] = at(f"{side}Hand", (s * 0.18, 0.0, 0.03))  # index
        p[:, base + 10] = at(f"{side}Hand", (s * 0.10, 0.0, 0.06))  # thumb
    for side, base in (("left", 23), ("right", 24)):
        p[:, base] = world_pos[:, j(f"{side}UpperLeg")]
        p[:, base + 2] = world_pos[:, j(f"{side}LowerLeg")]
        p[:, base + 4] = world_pos[:, j(f"{side}Foot")]
        p[:, base + 6] = at(f"{side}Foot", (0.0, -0.08, -0.05))  # heel
        p[:, base + 8] = at(f"{side}Foot", (0.0, -0.08, 0.20))  # foot index (toe tip)
    return p


def posed(local_rot: np.ndarray, root_pos: np.ndarray | None = None, sk: Skeleton = STANDARD):
    """FK + landmarks for local rotations (T, J, 4). Returns (world_rot, world_pos, landmarks)."""
    t_count = local_rot.shape[0]
    root_pos = np.zeros((t_count, 3)) if root_pos is None else root_pos
    wr, wp = forward_kinematics(sk, local_rot, root_pos)
    return wr, wp, landmarks(wr, wp, sk)
