"""Convert Kimodo SOMA-skeleton motion into the platform's motion clip JSON.

NVIDIA Kimodo (SOMA-SEED-v1.1) emits motion on the SOMA body skeleton: per
frame, global joint positions (`posed_joints`, metres, Y up, the body facing
+Z at frame 0, +X on the body's left) for either the 30-joint training
skeleton (`somaskel30`) or the 77-joint output skeleton (`somaskel77`, the
default since kimodo 2026-03-19, which adds finger and end joints).

The current motion worker (workers/model-text2motion) emits a very specific
clip, and everything downstream depends on it exactly: the API's
`libraryReadyClip` (api/_lib/motion-seed.js) rebases it from HumanML3D's raw
rest directions onto the library rig, and the quality gates measure it with the
same forward kinematics. So this module does not invent a new conversion. It
puts SOMA's joints onto the 22-joint HumanML3D topology the current worker's
samplers produce, then runs the SAME decode the current worker runs:

  SOMA positions -> 22 HumanML3D joint positions        (SOMA_TO_HUMANML3D)
                 -> local quaternions by Kabsch fit       (motion_decode.py, vendored byte-identical)
                 -> axis-angle -> AnimationClip JSON      (smpl_to_clip.py, vendored byte-identical)

The result has the same track names (Wolf3D bones), the same rotation basis
(identity = HumanML3D's raw rest: arms hanging, collars out, head forward of
the neck, toes forward) and the same root convention (`Hips.position` is the
pelvis world position in metres, floor at y = 0) as an MDM or MoMask clip.

Two SOMA joints have no HumanML3D counterpart and are dropped on purpose:
Neck2 (SOMA splits the neck in two; the Neck1 -> Head direction already
carries both bends) and every face, finger and end joint (HumanML3D has none,
so the library rig's hands, jaw and eyes keep their rest pose, exactly as they
do for the current engine).

Pure NumPy, so the whole conversion is tested without torch, a GPU or weights.
"""

from __future__ import annotations

from typing import Optional

import numpy as np

from motion_decode import (
    _parents_from_kinematic_chain,
    _positions_to_local_quats,
    _quat_to_axis_angle,
    _resample,
)
from smpl_to_clip import smpl_motion_to_clip

# Kimodo's frame rate (kimodo model `fps`, 30 for every released checkpoint).
KIMODO_FPS = 30

# Joint order of kimodo.skeleton.definitions.SOMASkeleton30.
SOMA30_JOINTS = (
    "Hips", "Spine1", "Spine2", "Chest", "Neck1", "Neck2", "Head", "Jaw", "LeftEye", "RightEye",
    "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "LeftHandThumbEnd", "LeftHandMiddleEnd",
    "RightShoulder", "RightArm", "RightForeArm", "RightHand", "RightHandThumbEnd", "RightHandMiddleEnd",
    "LeftLeg", "LeftShin", "LeftFoot", "LeftToeBase",
    "RightLeg", "RightShin", "RightFoot", "RightToeBase",
)


def _soma77_joints() -> tuple:
    """Joint order of kimodo.skeleton.definitions.SOMASkeleton77."""
    def hand(side: str) -> list:
        joints = [f"{side}Shoulder", f"{side}Arm", f"{side}ForeArm", f"{side}Hand"]
        joints += [f"{side}HandThumb1", f"{side}HandThumb2", f"{side}HandThumb3", f"{side}HandThumbEnd"]
        for finger in ("Index", "Middle", "Ring", "Pinky"):
            joints += [f"{side}Hand{finger}{i}" for i in range(1, 5)] + [f"{side}Hand{finger}End"]
        return joints

    def leg(side: str) -> list:
        return [f"{side}Leg", f"{side}Shin", f"{side}Foot", f"{side}ToeBase", f"{side}ToeEnd"]

    head = ["Hips", "Spine1", "Spine2", "Chest", "Neck1", "Neck2", "Head", "HeadEnd", "Jaw", "LeftEye", "RightEye"]
    return tuple(head + hand("Left") + hand("Right") + leg("Left") + leg("Right"))


SOMA77_JOINTS = _soma77_joints()

# HumanML3D joint index (the SMPL body joints 0-21, the topology both current
# samplers decode on) -> the SOMA joint that sits at the same place on the body.
# SOMA names its upper leg "Leg" and its lower leg "Shin", where SMPL says hip
# and knee: SOMA "LeftLeg" is the hip joint, "LeftShin" the knee.
SOMA_TO_HUMANML3D = (
    "Hips",           # 0  pelvis
    "LeftLeg",        # 1  left hip
    "RightLeg",       # 2  right hip
    "Spine1",         # 3  spine1
    "LeftShin",       # 4  left knee
    "RightShin",      # 5  right knee
    "Spine2",         # 6  spine2
    "LeftFoot",       # 7  left ankle
    "RightFoot",      # 8  right ankle
    "Chest",          # 9  spine3
    "LeftToeBase",    # 10 left toe (ball of the foot)
    "RightToeBase",   # 11 right toe
    "Neck1",          # 12 neck (base)
    "LeftShoulder",   # 13 left collar
    "RightShoulder",  # 14 right collar
    "Head",           # 15 head
    "LeftArm",        # 16 left shoulder
    "RightArm",       # 17 right shoulder
    "LeftForeArm",    # 18 left elbow
    "RightForeArm",   # 19 right elbow
    "LeftHand",       # 20 left wrist
    "RightHand",      # 21 right wrist
)

# HumanML3D's `paramUtil.t2m_kinematic_chain` and `paramUtil.t2m_raw_offsets`
# (github.com/EricGuo5513/HumanML3D, MIT), the topology and rest directions
# the current worker's samplers import from the MDM / MoMask checkouts. Copied
# here because this image carries neither repo. The offsets are directions,
# not a posed human; api/_lib/motion-seed.js HUMANML3D_REST_DIRECTION holds the
# same values keyed by bone, and test_soma_to_clip.py pins the two together.
T2M_KINEMATIC_CHAIN = (
    (0, 2, 5, 8, 11),
    (0, 1, 4, 7, 10),
    (0, 3, 6, 9, 12, 15),
    (9, 14, 17, 19, 21),
    (9, 13, 16, 18, 20),
)
T2M_RAW_OFFSETS = np.array(
    [
        [0, 0, 0],
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0],
        [0, -1, 0],
        [0, 1, 0],
        [0, -1, 0],
        [0, -1, 0],
        [0, 1, 0],
        [0, 0, 1],
        [0, 0, 1],
        [0, 1, 0],
        [1, 0, 0],
        [-1, 0, 0],
        [0, 0, 1],
        [0, -1, 0],
        [0, -1, 0],
        [0, -1, 0],
        [0, -1, 0],
        [0, -1, 0],
        [0, -1, 0],
    ],
    dtype=np.float64,
)
HUMANML3D_PARENTS = _parents_from_kinematic_chain(T2M_KINEMATIC_CHAIN, 22)


def soma_joint_names(n_joints: int) -> tuple:
    """The SOMA joint order for a `posed_joints` array with `n_joints` joints."""
    if n_joints == len(SOMA30_JOINTS):
        return SOMA30_JOINTS
    if n_joints == len(SOMA77_JOINTS):
        return SOMA77_JOINTS
    raise ValueError(
        f"expected SOMA motion with {len(SOMA30_JOINTS)} or {len(SOMA77_JOINTS)} joints, got {n_joints}"
    )


def soma_to_humanml3d_positions(posed_joints: np.ndarray) -> np.ndarray:
    """(T, 30|77, 3) SOMA global joint positions -> (T, 22, 3) HumanML3D order."""
    posed = np.asarray(posed_joints, dtype=np.float64)
    if posed.ndim != 3 or posed.shape[2] != 3:
        raise ValueError(f"posed_joints must be (T, J, 3); got {posed.shape}")
    if posed.shape[0] < 2:
        raise ValueError("motion needs at least two frames")
    if not np.all(np.isfinite(posed)):
        raise ValueError("posed_joints contains non-finite values")
    names = soma_joint_names(posed.shape[1])
    index = [names.index(joint) for joint in SOMA_TO_HUMANML3D]
    return posed[:, index, :]


def soma_motion_to_clip(
    posed_joints: np.ndarray,
    *,
    fps: int = KIMODO_FPS,
    n_frames: Optional[int] = None,
    name: str = "generated",
) -> dict:
    """Build the platform's AnimationClip JSON from Kimodo SOMA joint positions.

    Parameters
    ----------
    posed_joints : (T, 30, 3) or (T, 77, 3) global joint positions at KIMODO_FPS.
    fps          : frame rate of the returned clip (the request's fps).
    n_frames     : frame count of the returned clip. The motion is resampled
                   linearly in POSITION space (before the rotation fit, so
                   no rotation is ever interpolated component-wise) when it
                   differs from the source frame count.
    name         : clip name.
    """
    positions = soma_to_humanml3d_positions(posed_joints)
    if n_frames is not None:
        if int(n_frames) < 2:
            raise ValueError("n_frames must be at least 2")
        positions, _ = _resample(positions, positions[:, 0, :], int(n_frames))

    local_quat = _positions_to_local_quats(positions, HUMANML3D_PARENTS, T2M_RAW_OFFSETS)
    poses = _quat_to_axis_angle(local_quat)
    trans = positions[:, 0, :]
    return smpl_motion_to_clip(poses, trans, fps=fps, name=name)
