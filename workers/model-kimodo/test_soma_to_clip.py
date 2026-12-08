"""Fixed-input tests for the Kimodo SOMA -> platform clip conversion.

No torch, no Kimodo, no GPU: the skeleton is built from the SOMA 77-joint
rest offsets Kimodo ships (kimodo/assets/skeletons/somaskel77, T-pose, arms
along +-X, centimetres) and posed by hand, so every assertion has one right
answer. Run from this directory:  python3 -m unittest test_soma_to_clip
"""

from __future__ import annotations

import math
import os
import re
import unittest

import numpy as np

from motion_decode import _quat_conjugate, _quat_multiply, _quat_rotate
from smpl_to_clip import SMPL_TO_WOLF3D
from soma_to_clip import (
    HUMANML3D_PARENTS,
    SOMA30_JOINTS,
    SOMA77_JOINTS,
    SOMA_TO_HUMANML3D,
    T2M_RAW_OFFSETS,
    soma_motion_to_clip,
    soma_to_humanml3d_positions,
)

# SOMA 77 T-pose rest offsets of the body joints, child relative to parent, in
# centimetres, from Kimodo's somaskel77 BVH. Face and finger joints are not in
# the HumanML3D topology and the conversion drops them; they get small offsets
# off their parent so the array has the real 77-joint shape (a test below
# proves moving them changes nothing).
SOMA_BODY_OFFSETS_CM = {
    "Hips": (None, (0.0, 100.0, 0.0)),
    "Spine1": ("Hips", (-0.0137, 5.0038, -0.0537)),
    "Spine2": ("Spine1", (0.0, 7.1253, -0.0298)),
    "Chest": ("Spine2", (0.0, 7.5501, -0.8160)),
    "Neck1": ("Chest", (-0.1817, 26.3113, -0.5533)),
    "Neck2": ("Neck1", (0.0, 7.7094, 2.3026)),
    "Head": ("Neck2", (0.0, 6.1289, 1.9537)),
    "HeadEnd": ("Head", (0.0036, 16.0654, -1.8354)),
    "LeftShoulder": ("Chest", (1.6217, 23.2372, 5.1134)),
    "LeftArm": ("LeftShoulder", (14.9198, 0.0, -5.5023)),
    "LeftForeArm": ("LeftArm", (28.7393, 0.0, -0.0026)),
    "LeftHand": ("LeftForeArm", (27.0940, 0.0, 0.0026)),
    "RightShoulder": ("Chest", (-1.3801, 23.1803, 5.2142)),
    "RightArm": ("RightShoulder", (-15.0372, 0.0, -5.5456)),
    "RightForeArm": ("RightArm", (-28.7366, 0.0, -0.0026)),
    "RightHand": ("RightForeArm", (-27.1336, 0.0, 0.0026)),
    "LeftLeg": ("Hips", (10.0432, -8.4345, 2.5957)),
    "LeftShin": ("LeftLeg", (0.0, -43.2218, -0.8029)),
    "LeftFoot": ("LeftShin", (0.0, -42.1551, -3.4815)),
    "LeftToeBase": ("LeftFoot", (0.0, -5.0595, 13.2315)),
    "LeftToeEnd": ("LeftToeBase", (-0.0096, -1.6476, 6.5130)),
    "RightLeg": ("Hips", (-10.0473, -8.2953, 2.6203)),
    "RightShin": ("RightLeg", (0.0, -43.3622, -0.8056)),
    "RightFoot": ("RightShin", (0.0, -42.1174, -3.4784)),
    "RightToeBase": ("RightFoot", (0.0, -5.0796, 13.2842)),
    "RightToeEnd": ("RightToeBase", (0.0095, -1.6344, 6.4606)),
}


def _detail_parent(name: str) -> str:
    if name in ("Jaw", "LeftEye", "RightEye"):
        return "Head"
    side = "Left" if name.startswith("Left") else "Right"
    return f"{side}Hand"


def soma77_rest_tpose_m() -> tuple:
    """(names, parents, global rest positions in metres) of the SOMA 77 T-pose."""
    parents = []
    local = []
    for name in SOMA77_JOINTS:
        if name in SOMA_BODY_OFFSETS_CM:
            parent, offset = SOMA_BODY_OFFSETS_CM[name]
        else:
            parent = _detail_parent(name)
            sign = -1.0 if name.startswith("Right") else 1.0
            offset = (sign * 4.0, 0.0, 1.0) if parent.endswith("Hand") else (0.0, 4.0, 6.0)
        parents.append(SOMA77_JOINTS.index(parent) if parent else -1)
        local.append(offset)
    local = np.asarray(local, dtype=np.float64) / 100.0
    glob = np.zeros_like(local)
    for j, p in enumerate(parents):
        glob[j] = local[j] if p < 0 else glob[p] + local[j]
    return SOMA77_JOINTS, parents, glob


def _children(parents) -> list:
    kids = [[] for _ in parents]
    for j, p in enumerate(parents):
        if p >= 0:
            kids[p].append(j)
    return kids


def _subtree(parents, root: int) -> list:
    kids = _children(parents)
    out, stack = [], [root]
    while stack:
        j = stack.pop()
        out.append(j)
        stack.extend(kids[j])
    return out


def _axis_angle_matrix(axis, degrees: float) -> np.ndarray:
    axis = np.asarray(axis, dtype=np.float64)
    axis = axis / np.linalg.norm(axis)
    x, y, z = axis
    c, s = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
    t = 1.0 - c
    return np.array(
        [
            [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
            [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
            [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
        ]
    )


def rotate_subtree(positions: np.ndarray, parents, joint: int, matrix: np.ndarray) -> np.ndarray:
    """Rotate everything below `joint` about `joint` (one frame, (J,3))."""
    out = positions.copy()
    pivot = positions[joint]
    for j in _subtree(parents, joint):
        if j != joint:
            out[j] = pivot + matrix @ (positions[j] - pivot)
    return out


def walking_soma(n_frames: int = 60, *, distance: float = 1.5, joints=SOMA77_JOINTS) -> np.ndarray:
    """A T-posed body gliding `distance` metres along +Z, arms swinging."""
    _, parents, rest = soma77_rest_tpose_m()
    frames = []
    for t in range(n_frames):
        phase = 2.0 * math.pi * t / max(n_frames - 1, 1)
        pose = rotate_subtree(rest, parents, SOMA77_JOINTS.index("LeftArm"), _axis_angle_matrix((0, 0, 1), -60 + 20 * math.sin(phase)))
        pose = rotate_subtree(pose, parents, SOMA77_JOINTS.index("RightArm"), _axis_angle_matrix((0, 0, 1), 60 - 20 * math.sin(phase)))
        pose = pose + np.array([0.0, 0.0, distance * t / max(n_frames - 1, 1)])
        frames.append(pose)
    motion = np.stack(frames)
    if joints is SOMA30_JOINTS:
        motion = motion[:, [SOMA77_JOINTS.index(n) for n in SOMA30_JOINTS], :]
    return motion


def clip_local_quats(clip: dict) -> tuple:
    """(T,22,4) local quaternions in HumanML3D order and (T,3) Hips.position."""
    tracks = {t["name"]: t for t in clip["tracks"]}
    n = len(tracks["Hips.position"]["times"])
    quats = np.tile(np.array([0.0, 0.0, 0.0, 1.0]), (n, 22, 1))
    for joint, bone in SMPL_TO_WOLF3D.items():
        quats[:, joint] = np.asarray(tracks[f"{bone}.quaternion"]["values"]).reshape(n, 4)
    root = np.asarray(tracks["Hips.position"]["values"]).reshape(n, 3)
    return quats, root


def clip_global_quats(clip: dict) -> np.ndarray:
    local, _ = clip_local_quats(clip)
    glob = local.copy()
    for j in range(1, 22):
        glob[:, j] = _quat_multiply(glob[:, HUMANML3D_PARENTS[j]], local[:, j])
    return glob


def bone_direction(clip: dict, joint: int) -> np.ndarray:
    """World direction of the bone ending at `joint`, by forward kinematics of
    the clip over HumanML3D's raw rest directions (what the API rebases from)."""
    glob = clip_global_quats(clip)
    rest = T2M_RAW_OFFSETS[joint] / np.linalg.norm(T2M_RAW_OFFSETS[joint])
    parent = glob[:, HUMANML3D_PARENTS[joint]]
    return _quat_rotate(parent, np.broadcast_to(rest, parent.shape[:-1] + (3,)).copy())


def _unit(v):
    v = np.asarray(v, dtype=np.float64)
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def _angle_deg(a, b) -> np.ndarray:
    return np.degrees(np.arccos(np.clip(np.sum(_unit(a) * _unit(b), axis=-1), -1.0, 1.0)))


def _quat_angle_deg(q) -> np.ndarray:
    return np.degrees(2.0 * np.arccos(np.clip(np.abs(np.asarray(q)[..., 3]), 0.0, 1.0)))


def _swing(q, axis) -> np.ndarray:
    """`q` with its twist about unit `axis` removed (q = swing * twist)."""
    q = np.asarray(q, dtype=np.float64)
    axis = _unit(axis)
    proj = np.sum(q[..., :3] * axis, axis=-1, keepdims=True) * axis
    twist = np.concatenate([proj, q[..., 3:4]], axis=-1)
    twist = twist / np.linalg.norm(twist, axis=-1, keepdims=True)
    return _quat_multiply(q, _quat_conjugate(twist))


# Bones whose parent has more than one child (pelvis, chest): that parent's
# rotation is one best fit across its children, so each child's own short bone
# can only point where HumanML3D's rest says it should. Every other bone is
# solved exactly, the limbs below these included. The spine and neck are the
# primary children (the API's PRIMARY_CHILD) and come out within a degree. The
# hips and collars carry the rest-shape gap, the same kind of gap SMPL's joints
# leave in every clip the current engine decodes: SOMA's hip joints sit about
# 40 degrees below the pelvis (SMPL's about 54) against a level rest direction,
# and SOMA's shoulder joints sit 23 cm straight above the chest joint against
# a sideways rest direction. On a rig that gap never shows: an animation only
# rotates bones, the rig's own rest offsets place its hip and collar joints,
# and the pelvis and chest rotations the API rebases follow their primary
# child (spine, neck), which is exact.
MULTI_CHILD_LIMIT_DEG = {1: 45.0, 2: 45.0, 3: 1.0, 12: 1.0, 13: 90.0, 14: 90.0}


class JointMapTest(unittest.TestCase):
    def test_map_names_real_soma_joints_in_both_skeletons(self):
        self.assertEqual(len(SOMA_TO_HUMANML3D), 22)
        self.assertEqual(len(set(SOMA_TO_HUMANML3D)), 22)
        for joint in SOMA_TO_HUMANML3D:
            self.assertIn(joint, SOMA30_JOINTS)
            self.assertIn(joint, SOMA77_JOINTS)
        self.assertEqual(len(SOMA30_JOINTS), 30)
        self.assertEqual(len(SOMA77_JOINTS), 77)

    def test_rest_directions_match_the_api_table(self):
        # api/_lib/motion-seed.js rebases a raw clip from these exact rest
        # directions; a drift here would bend every Kimodo clip on the rig.
        here = os.path.dirname(os.path.abspath(__file__))
        with open(os.path.join(here, "..", "..", "api", "_lib", "motion-seed.js"), encoding="utf-8") as fh:
            source = fh.read()
        block = source.split("export const HUMANML3D_REST_DIRECTION = Object.freeze({", 1)[1].split("});", 1)[0]
        table = {m.group(1): [float(x) for x in m.group(2).split(",")] for m in re.finditer(r"(\w+):\s*\[([^\]]+)\]", block)}
        self.assertEqual(len(table), 21)
        for joint, bone in SMPL_TO_WOLF3D.items():
            if joint == 0:
                continue
            self.assertEqual(table[bone], T2M_RAW_OFFSETS[joint].tolist(), bone)

    def test_rest_tpose_has_the_axes_the_conversion_assumes(self):
        names, _, rest = soma77_rest_tpose_m()
        pos = dict(zip(names, rest))
        self.assertGreater(pos["LeftLeg"][0] - pos["Hips"][0], 0.05)  # body's left is +X
        self.assertGreater(pos["LeftToeBase"][2] - pos["LeftFoot"][2], 0.1)  # toes point +Z
        self.assertGreater(pos["LeftHand"][0] - pos["LeftForeArm"][0], 0.25)  # left arm along +X
        self.assertAlmostEqual(float(pos["LeftFoot"][1]), 0.06, delta=0.03)  # ankle just off the floor


class TPoseTest(unittest.TestCase):
    def setUp(self):
        _, _, rest = soma77_rest_tpose_m()
        self.posed = np.stack([rest, rest, rest])
        self.clip = soma_motion_to_clip(self.posed, fps=30, name="t-pose")
        self.hml = soma_to_humanml3d_positions(self.posed)

    def test_every_bone_points_where_the_input_bone_points(self):
        for joint in range(1, 22):
            measured = self.hml[:, joint] - self.hml[:, HUMANML3D_PARENTS[joint]]
            err = _angle_deg(bone_direction(self.clip, joint), measured)
            limit = MULTI_CHILD_LIMIT_DEG.get(joint, 1e-4)
            self.assertLess(float(err.max()), limit, f"{SMPL_TO_WOLF3D[joint]} off by {err.max():.4f} deg")

    def test_t_pose_stays_a_t_pose(self):
        x, y, z = np.eye(3)
        # left arm and forearm along +X, right along -X, thighs and shins down,
        # the head up (SOMA's rest head leans about 17 degrees forward)
        for joint, want, limit in (
            (18, x, 12), (20, x, 1), (19, -x, 12), (21, -x, 1),
            (4, -y, 3), (5, -y, 3), (7, -y, 6), (8, -y, 6), (15, y, 20),
        ):
            err = _angle_deg(bone_direction(self.clip, joint), want)
            self.assertLess(float(err.max()), limit, f"{SMPL_TO_WOLF3D[joint]} off by {err.max():.2f} deg")
        # toes forward
        self.assertLess(float(_angle_deg(bone_direction(self.clip, 10), z + [0, -0.4, 0]).max()), 15.0)

    def test_root_is_upright_and_facing_forward(self):
        local, root = clip_local_quats(self.clip)
        self.assertLess(float(_quat_angle_deg(local[:, 0]).max()), 10.0)
        np.testing.assert_allclose(root, self.hml[:, 0], atol=1e-12)
        self.assertAlmostEqual(float(root[0, 1]), 1.0, places=6)

    def test_clip_has_the_raw_contract_shape(self):
        names = [t["name"] for t in self.clip["tracks"]]
        self.assertEqual(names[-1], "Hips.position")
        self.assertEqual(sorted(names[:-1]), sorted(f"{b}.quaternion" for b in SMPL_TO_WOLF3D.values()))
        self.assertEqual(self.clip["blendMode"], 2500)
        self.assertAlmostEqual(self.clip["duration"], 2 / 30)
        for track in self.clip["tracks"]:
            self.assertEqual(track["times"], [0.0, 1 / 30, 2 / 30])
            width = 3 if track["type"] == "vector" else 4
            self.assertEqual(len(track["values"]), 3 * width)
            self.assertTrue(all(math.isfinite(v) for v in track["values"]))


class ElbowBendTest(unittest.TestCase):
    """A 90 degree left elbow bend lands on LeftForeArm, about the elbow's
    vertical axis, and on nothing else."""

    def setUp(self):
        names, parents, rest = soma77_rest_tpose_m()
        self.elbow = names.index("LeftForeArm")
        # forearm swings from +X (T-pose) to +Z (pointing forward)
        bend = _axis_angle_matrix((0, 1, 0), -90.0)
        bent = rotate_subtree(rest, parents, self.elbow, bend)
        np.testing.assert_allclose(
            _unit(bent[names.index("LeftHand")] - bent[self.elbow]), [0, 0, 1], atol=1e-3
        )
        self.t_clip = soma_motion_to_clip(np.stack([rest, rest]), name="t")
        self.b_clip = soma_motion_to_clip(np.stack([bent, bent]), name="b")

    def test_only_the_left_forearm_track_changes(self):
        t_local, t_root = clip_local_quats(self.t_clip)
        b_local, b_root = clip_local_quats(self.b_clip)
        np.testing.assert_allclose(t_root, b_root, atol=1e-12)
        for joint in range(22):
            same = np.allclose(t_local[:, joint], b_local[:, joint], atol=1e-9) or np.allclose(
                t_local[:, joint], -b_local[:, joint], atol=1e-9
            )
            if joint == 18:
                self.assertFalse(same, "LeftForeArm must carry the bend")
            else:
                self.assertTrue(same, f"{SMPL_TO_WOLF3D[joint]} changed for an elbow-only bend")

    def test_bend_is_ninety_degrees_about_world_down(self):
        t_glob = clip_global_quats(self.t_clip)[:, 18]
        b_glob = clip_global_quats(self.b_clip)[:, 18]
        delta = _quat_multiply(b_glob, _quat_conjugate(t_glob))  # world-frame rotation
        # A one-child bone's twist about its own axis is free in the raw clip
        # (positions carry no twist; the API's libraryReadyClip re-chooses it
        # nearest rest), so the bend is the swing about the forearm's T-pose
        # direction, +X.
        delta = _swing(delta, bone_direction(self.t_clip, 20))
        np.testing.assert_allclose(_quat_angle_deg(delta), [90.0, 90.0], atol=0.5)
        axis = _unit(delta[:, :3] * np.sign(delta[:, 3:4]))
        np.testing.assert_allclose(axis, [[0, -1, 0], [0, -1, 0]], atol=0.02)
        np.testing.assert_allclose(bone_direction(self.b_clip, 20), [[0, 0, 1], [0, 0, 1]], atol=1e-3)


class ForwardTest(unittest.TestCase):
    def test_walking_forward_moves_the_root_along_plus_z(self):
        clip = soma_motion_to_clip(walking_soma(60, distance=1.5), fps=30, name="walk")
        _, root = clip_local_quats(clip)
        self.assertAlmostEqual(float(root[-1, 2] - root[0, 2]), 1.5, places=6)
        self.assertLess(float(np.abs(root[:, 0]).max()), 0.01)
        self.assertTrue(np.all(np.diff(root[:, 2]) > 0))

    def test_a_body_turned_to_face_plus_x_yaws_the_hips_by_ninety_degrees(self):
        _, _, rest = soma77_rest_tpose_m()
        yaw = _axis_angle_matrix((0, 1, 0), 90.0)  # +Z -> +X
        hips = rest[0]
        turned = hips + (rest - hips) @ yaw.T
        clip = soma_motion_to_clip(np.stack([turned, turned]), name="turned")
        local, _ = clip_local_quats(clip)
        facing = _quat_rotate(local[:, 0], np.array([[0.0, 0.0, 1.0], [0.0, 0.0, 1.0]]))
        self.assertLess(float(_angle_deg(facing * [1, 0, 1], [1, 0, 0]).max()), 10.0)


class SkeletonVariantsTest(unittest.TestCase):
    def test_thirty_and_seventy_seven_joint_inputs_give_the_same_clip(self):
        clip77 = soma_motion_to_clip(walking_soma(20), name="walk")
        clip30 = soma_motion_to_clip(walking_soma(20, joints=SOMA30_JOINTS), name="walk")
        self.assertEqual(clip77, clip30)

    def test_face_and_finger_joints_do_not_affect_the_clip(self):
        motion = walking_soma(12)
        dropped = [i for i, n in enumerate(SOMA77_JOINTS) if n not in SOMA_TO_HUMANML3D]
        moved = motion.copy()
        moved[:, dropped, :] += np.random.default_rng(3).standard_normal((12, len(dropped), 3)) * 0.2
        self.assertEqual(soma_motion_to_clip(motion), soma_motion_to_clip(moved))


class ResampleTest(unittest.TestCase):
    def test_resamples_to_the_requested_frame_count_and_fps(self):
        motion = walking_soma(120, distance=2.0)  # 4 s at Kimodo's 30 fps
        clip = soma_motion_to_clip(motion, fps=24, n_frames=96, name="walk")
        self.assertAlmostEqual(clip["duration"], 95 / 24)
        _, root = clip_local_quats(clip)
        self.assertEqual(root.shape, (96, 3))
        self.assertAlmostEqual(float(root[-1, 2] - root[0, 2]), 2.0, places=6)
        quats, _ = clip_local_quats(clip)
        np.testing.assert_allclose(np.linalg.norm(quats, axis=-1), 1.0, atol=1e-9)

    def test_same_frame_count_is_a_no_op(self):
        motion = walking_soma(30)
        self.assertEqual(soma_motion_to_clip(motion, n_frames=30), soma_motion_to_clip(motion))


class RejectionTest(unittest.TestCase):
    def test_rejects_wrong_joint_count(self):
        with self.assertRaisesRegex(ValueError, "30 or 77 joints, got 24"):
            soma_motion_to_clip(np.zeros((4, 24, 3)))

    def test_rejects_wrong_rank_and_width(self):
        with self.assertRaisesRegex(ValueError, r"\(T, J, 3\)"):
            soma_motion_to_clip(np.zeros((1, 4, 77, 3)))
        with self.assertRaisesRegex(ValueError, r"\(T, J, 3\)"):
            soma_motion_to_clip(np.zeros((4, 77, 4)))

    def test_rejects_a_single_frame(self):
        with self.assertRaisesRegex(ValueError, "two frames"):
            soma_motion_to_clip(walking_soma(1))

    def test_rejects_non_finite_values(self):
        motion = walking_soma(5)
        motion[2, 0, 1] = np.nan
        with self.assertRaisesRegex(ValueError, "non-finite"):
            soma_motion_to_clip(motion)

    def test_rejects_too_few_output_frames(self):
        with self.assertRaisesRegex(ValueError, "at least 2"):
            soma_motion_to_clip(walking_soma(5), n_frames=1)


if __name__ == "__main__":
    unittest.main()
