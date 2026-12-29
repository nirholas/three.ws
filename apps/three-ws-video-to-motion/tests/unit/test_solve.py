"""Skeleton solve: known pose in, known rotations out."""

import numpy as np
import pytest

from v2m.motion import quat as Q
from v2m.motion.skeleton import STANDARD, world_to_local
from v2m.motion.solve import solve
from v2m.motion.synthetic import posed

J = STANDARD.index
ROT_BONES = ["hips", "upperChest", "head", "leftUpperArm", "leftLowerArm", "rightUpperArm", "rightLowerArm",
             "leftUpperLeg", "leftLowerLeg", "rightUpperLeg", "rightLowerLeg", "leftFoot", "rightFoot",
             "leftHand", "rightHand"]


def deg(q):
    return np.degrees(Q.angle_between(q, np.broadcast_to(Q.IDENTITY, np.shape(q))))


def pose(**bones):
    """One frame of local rotations: bone=(axis, degrees)."""
    loc = np.tile(Q.IDENTITY, (1, len(STANDARD.names), 1))
    for name, (axis, d) in bones.items():
        loc[0, J(name)] = Q.from_axis_angle(np.array(axis, float), np.radians(d))
    return loc


def test_rest_pose_is_identity():
    _, _, lm = posed(pose())
    g = solve(lm)
    for b in ROT_BONES:
        assert deg(g[0, J(b)]) < 0.5, b


@pytest.mark.parametrize("bones", [
    dict(hips=((0, 1, 0), 40)),
    dict(leftUpperArm=((0, 0, 1), -70), leftLowerArm=((0, 1, 0), -90)),  # arm down, elbow bent forward
    dict(rightUpperArm=((0, 0, 1), 60), rightLowerArm=((0, 1, 0), 100)),
    dict(leftUpperLeg=((1, 0, 0), -60), leftLowerLeg=((1, 0, 0), 80)),  # hip flexion, knee bend
    dict(rightUpperLeg=((0, 0, 1), -20)),
    dict(hips=((0, 1, 0), -120), leftUpperArm=((0, 1, 0), -50), leftLowerArm=((0, 1, 0), -60)),
    dict(upperChest=((0, 1, 0), 25), head=((1, 0, 0), -20)),
    dict(leftFoot=((1, 0, 0), 30)),
])
def test_known_pose_recovers_world_rotations(bones):
    wr, _, lm = posed(pose(**bones))
    g = solve(lm)
    for b in ROT_BONES:
        err = np.degrees(Q.angle_between(g[0, J(b)], wr[0, J(b)]))
        assert err < 3.0, (b, err)


def test_forearm_twist_goes_to_forearm_not_wrist():
    # Pronate the left forearm 60 degrees about its own axis (+X at rest).
    wr, _, lm = posed(pose(leftLowerArm=((1, 0, 0), 60)))
    g = solve(lm)
    loc = world_to_local(STANDARD, g)
    fore = loc[0, J("leftLowerArm")]
    hand = loc[0, J("leftHand")]
    _, tw = Q.swing_twist(fore, np.array([1.0, 0.0, 0.0]))
    assert abs(np.degrees(Q.twist_angle(tw, np.array([1.0, 0, 0]))) - 60) < 3
    assert deg(hand) < 3


def test_no_stretch_bone_lengths_fixed():
    # Rotations only: FK of the solved pose reproduces rest bone lengths exactly.
    from v2m.motion.skeleton import forward_kinematics
    _, _, lm = posed(pose(leftUpperArm=((0, 0, 1), -45), rightLowerLeg=((1, 0, 0), 70)))
    g = solve(lm)
    _, wp = forward_kinematics(STANDARD, world_to_local(STANDARD, g), np.zeros((1, 3)))
    for jn, par in enumerate(STANDARD.parents):
        if par >= 0:
            assert np.isclose(np.linalg.norm(wp[0, jn] - wp[0, par]), np.linalg.norm(STANDARD.rest_offset[jn]))


def test_straight_arm_twist_is_stable_over_time():
    # A straight arm sweeping down: no sudden twist flips between frames.
    t = np.linspace(0, 1, 30)
    loc = np.tile(Q.IDENTITY, (30, len(STANDARD.names), 1))
    loc[:, J("leftUpperArm")] = Q.from_axis_angle(np.tile([0, 0, 1.0], (30, 1)), np.radians(-80 * t))
    _, _, lm = posed(loc)
    g = solve(lm)
    step = np.degrees(Q.angle_between(g[1:, J("leftUpperArm")], g[:-1, J("leftUpperArm")]))
    assert step.max() < 5
