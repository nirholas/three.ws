"""Filters, loop maker, writers (re-import and check), mapping, retargeting and foot lock."""

import copy

import numpy as np
import pytest

from v2m import outputs
from v2m.io import bvh
from v2m.io.gltf import GLB, GLTFError, read_animation
from v2m.motion import quat as Q
from v2m.motion.clip import Motion
from v2m.motion.filters import _alpha, fill_gaps, gaussian, one_euro_points
from v2m.motion.loop import find_window, make_loop
from v2m.motion.skeleton import STANDARD, forward_kinematics, world_to_local
from v2m.rigs.humanoid import RigError, map_humanoid
from v2m.rigs.retarget import retarget

J = STANDARD.index
RNG = np.random.default_rng(7)


# ---------------------------------------------------------------- filters
def test_fill_gaps_interpolates_and_flags_long_gaps():
    x = np.arange(10, dtype=float)[:, None]
    valid = np.ones(10, bool)
    valid[3:5] = False
    valid[6:10] = False
    out, long_gap = fill_gaps(x, valid, max_gap=2)
    assert np.allclose(out[3:5, 0], [3, 4])
    assert np.allclose(out[6:, 0], 5)  # trailing gap holds the last value
    assert not long_gap[3:5].any() and long_gap[6:].all()


def _causal(x, fps, min_cutoff, beta):
    out = np.empty_like(x)
    out[0] = x[0]
    v = 0.0
    for t in range(1, len(x)):
        sp = np.linalg.norm(x[t] - out[t - 1]) * fps
        v = v + _alpha(1.0, fps) * (sp - v)
        out[t] = out[t - 1] + _alpha(min_cutoff + beta * v, fps) * (x[t] - out[t - 1])
    return out


# Measured tradeoff (RMS error): clear gains for normal limb motion, break-even for a fast small shake.
@pytest.mark.parametrize("freq,amp,bound", [(0.5, 0.4, 0.8), (1.0, 0.3, 0.8), (2.0, 0.15, 0.95), (3.0, 0.08, 1.12)])
def test_one_euro_removes_jitter_without_lag(freq, amp, bound):
    fps = 30
    t = np.arange(300) / fps
    clean = np.zeros((len(t), 1, 3))
    clean[:, 0, 0] = amp * np.sin(2 * np.pi * freq * t)  # a limb swinging
    noisy = clean + RNG.normal(0, 0.01, clean.shape)  # 1 cm landmark noise
    zp = one_euro_points(noisy, fps, 1.5, 5.0)  # the pipeline's settings
    err = lambda y: np.sqrt(((y - clean) ** 2).sum(-1).mean())  # noqa: E731
    assert err(zp) < bound * err(noisy)
    causal = _causal(noisy[:, 0], fps, 1.5, 5.0)[:, None]
    lag = lambda y: abs(np.corrcoef((y - clean)[:, 0, 0], np.gradient(clean[:, 0, 0]))[0, 1])  # noqa: E731
    assert lag(zp) < lag(causal)


def test_one_euro_points_adapts_to_speed():
    fps = 30
    pts = np.zeros((60, 1, 3))
    pts[30:, 0, 0] = np.linspace(0, 3, 30)  # fast move
    out = one_euro_points(pts + RNG.normal(0, 0.005, pts.shape), fps, 1.5, 5.0)
    assert np.abs(out[:25, 0, 0]).max() < 0.01  # still part is quiet
    assert abs(out[-1, 0, 0] - 3.0) < 0.15  # fast part keeps up


def test_gaussian_holds_edges():
    x = np.ones(20) * 5
    assert np.allclose(gaussian(x, 3), 5)


# ---------------------------------------------------------------- helpers
def cyclic_motion(period_s=1.0, seconds=4.0, fps=30.0, travel=0.0):
    t = np.arange(int(seconds * fps)) / fps
    loc = np.tile(Q.IDENTITY, (len(t), len(STANDARD.names), 1))
    ph = 2 * np.pi * t / period_s
    loc[:, J("leftUpperArm")] = Q.from_axis_angle(np.tile([0, 0, 1.0], (len(t), 1)), -0.6 + 0.5 * np.sin(ph))
    loc[:, J("rightUpperArm")] = Q.from_axis_angle(np.tile([0, 0, 1.0], (len(t), 1)), 0.6 + 0.5 * np.sin(ph))
    loc[:, J("leftUpperLeg")] = Q.from_axis_angle(np.tile([1, 0, 0.0], (len(t), 1)), 0.4 * np.sin(ph))
    loc[:, J("rightUpperLeg")] = Q.from_axis_angle(np.tile([1, 0, 0.0], (len(t), 1)), -0.4 * np.sin(ph))
    loc[:, J("leftLowerLeg")] = Q.from_axis_angle(np.tile([1, 0, 0.0], (len(t), 1)), 0.3 + 0.3 * np.sin(ph))
    wr, _ = forward_kinematics(STANDARD, loc, np.zeros((len(t), 3)))
    hips = np.stack([np.zeros_like(t), 0.95 + 0.02 * np.sin(2 * ph), travel * t], axis=-1)
    contacts = np.zeros((len(t), 2), bool)
    contacts[:, 0] = np.sin(ph) > 0.2
    contacts[:, 1] = np.sin(ph) < -0.2
    return Motion(fps, wr, hips, contacts, np.zeros(len(t), bool), 0.82, np.ones(len(t)), {})


# ---------------------------------------------------------------- loop
def test_loop_window_finds_whole_periods():
    m = cyclic_motion(period_s=1.0)
    a, b, info = find_window(m, min_seconds=0.8)
    period = (b - a) / m.fps
    assert abs(period - round(period)) < 0.07, period
    assert info["pose_error_cm"] < 1.0


def test_loop_is_seamless():
    m = cyclic_motion(period_s=1.1)
    m.rot = m.rot + RNG.normal(0, 0.002, m.rot.shape)  # imperfect capture
    m.rot = Q.normalize(m.rot)
    out, info = make_loop(m)
    assert info["seam_jump_deg"] <= 3 * info["typical_frame_step_deg"] + 0.5
    assert np.allclose(out.hips[0, [0, 2]], 0)
    # closing key: the clip ends on its first pose, so engines loop it without a hitch
    assert out.frames == info["frames"] + 1
    assert np.degrees(Q.angle_between(out.rot[-1], out.rot[0])).max() < 1e-6
    assert np.allclose(out.hips[-1], out.hips[0])


@pytest.mark.parametrize("in_place", [True, False])
def test_seam_jump_is_the_step_into_the_closing_key(in_place):
    m = cyclic_motion(period_s=1.0)
    out, info = make_loop(m, 0.0, 0.5, in_place=in_place)  # half a period: the end is nothing like the start
    step = np.degrees(Q.angle_between(out.rot[1:], out.rot[:-1])).mean(1)
    assert info["seam_jump_deg"] == pytest.approx(step[-1], abs=0.006)
    assert info["typical_frame_step_deg"] == pytest.approx(step[:-1].mean(), abs=0.006)


def test_loop_in_place_removes_travel():
    m = cyclic_motion(period_s=1.0, travel=1.2)
    out, info = make_loop(m, in_place=True)
    assert info["travel_per_cycle_m"] > 1.0
    drift = np.linalg.norm(out.hips[-2, [0, 2]] - out.hips[0, [0, 2]])
    assert drift < 1.2 * 1.0 / out.frames * 3  # within a few frames' worth of travel
    assert np.allclose(out.hips[-1], out.hips[0])


def test_loop_given_window_validated():
    m = cyclic_motion()
    with pytest.raises(ValueError):
        make_loop(m, start=3.0, end=1.0)


# ---------------------------------------------------------------- writers
def test_bvh_round_trip_reproduces_rotations():
    m = cyclic_motion(seconds=1.0)
    posed = outputs.standard_posed(m)
    text = outputs.bvh_text(posed)
    sk, local, root, fps = bvh.read(text)
    assert abs(fps - m.fps) < 1e-3
    assert sk.names[0] == "hips" and len(sk.names) == len(STANDARD.names) - 1
    for name in ("leftUpperArm", "rightUpperLeg", "leftLowerLeg"):
        node = posed.rig.mapping[name]
        got = local[:, sk.names.index(name)]
        err = np.degrees(Q.angle_between(got, posed.local[node]))
        assert err.max() < 0.05, name
    assert np.allclose(root, posed.hips_t, atol=1e-5)


def test_glb_round_trip_tracks():
    m = cyclic_motion(seconds=1.0)
    g, rig = outputs.bundled_rig("mannequin")
    data, posed = outputs.animated_glb(m, g, rig)
    g2 = GLB.parse(data)
    times, tracks = read_animation(g2)
    assert len(times) == m.frames and abs(times[1] - times[0] - 1 / m.fps) < 1e-6
    for node, q in posed.local.items():
        got = tracks[(node, "rotation")]
        assert np.degrees(Q.angle_between(got, q)).max() < 0.01
    assert np.allclose(tracks[(rig.mapping["hips"], "translation")], posed.hips_t, atol=1e-5)


def test_glb_parser_rejects_hostile_files():
    with pytest.raises(GLTFError):
        GLB.parse(b"not a glb at all")
    g = GLB.parse(outputs.bundled_glb_bytes("mannequin"))
    bad = copy.deepcopy(g.json)
    bad["buffers"] = [{"byteLength": 4, "uri": "http://169.254.169.254/latest"}]
    with pytest.raises(GLTFError):
        GLB(bad, g.bin)._validate()
    cyc = copy.deepcopy(g.json)
    cyc["nodes"][1]["children"] = cyc["nodes"][1].get("children", []) + [0]
    with pytest.raises(GLTFError):
        GLB(cyc, g.bin)._validate()
    oob = copy.deepcopy(g.json)
    oob["bufferViews"][0]["byteLength"] = 10 ** 9
    with pytest.raises(GLTFError):
        GLB(oob, g.bin)._validate()


# ---------------------------------------------------------------- mapping
def _renamed(names: dict[str, str], key="mannequin"):
    g = GLB.parse(outputs.bundled_glb_bytes(key))
    for n in g.json["nodes"]:
        if n.get("name") in names:
            n["name"] = names[n["name"]]
    return g


UE = {"hips": "pelvis", "spine": "spine_01", "chest": "spine_02", "upperChest": "spine_03", "neck": "neck_01",
      "head": "head", "leftShoulder": "clavicle_l", "leftUpperArm": "upperarm_l", "leftLowerArm": "lowerarm_l",
      "leftHand": "hand_l", "rightShoulder": "clavicle_r", "rightUpperArm": "upperarm_r", "rightLowerArm": "lowerarm_r",
      "rightHand": "hand_r", "leftUpperLeg": "thigh_l", "leftLowerLeg": "calf_l", "leftFoot": "foot_l", "leftToes": "ball_l",
      "rightUpperLeg": "thigh_r", "rightLowerLeg": "calf_r", "rightFoot": "foot_r", "rightToes": "ball_r"}


def test_mapping_unreal_names():
    m, src = map_humanoid(_renamed(UE))
    assert src == "names"
    g = GLB.parse(outputs.bundled_glb_bytes("mannequin"))
    names = [n.get("name") for n in g.json["nodes"]]
    for b in ("hips", "leftUpperArm", "rightLowerLeg", "leftToes", "upperChest"):
        assert m[b] == names.index(b)


def test_mapping_vrm_extension_wins():
    g = _renamed({n: f"bone{i}" for i, n in enumerate(STANDARD.names)})
    names = [n.get("name") for n in GLB.parse(outputs.bundled_glb_bytes("mannequin")).json["nodes"]]
    g.json["extensions"] = {"VRMC_vrm": {"humanoid": {"humanBones": {b: {"node": names.index(b)} for b in STANDARD.names if b != "root"}}}}
    m, src = map_humanoid(g)
    assert src == "vrm" and m["leftHand"] == names.index("leftHand")


def test_mapping_structure_fallback_on_meaningless_names():
    g = _renamed({n: f"joint_{i:02d}" for i, n in enumerate(STANDARD.names)})
    m, src = map_humanoid(g)
    names = [n.get("name") for n in GLB.parse(outputs.bundled_glb_bytes("mannequin")).json["nodes"]]
    assert src == "structure"
    for b in ("hips", "head", "leftUpperArm", "leftLowerArm", "leftHand", "rightUpperLeg", "rightFoot"):
        assert m[b] == names.index(b), b


def test_mapping_rejects_non_humanoid():
    g = GLB({"asset": {"version": "2.0"}, "nodes": [{"name": "a", "children": [1]}, {"name": "b", "translation": [0, 1, 0]}]})
    with pytest.raises(RigError):
        map_humanoid(g)


# ---------------------------------------------------------------- retarget
def _bone_dirs(posed, rig, names):
    """World directions of bones on a retargeted rig at every frame."""
    from v2m.rigs.retarget import _Pose
    pose = _Pose(rig, posed.hips_t.shape[0])
    for n, q in posed.local.items():
        pose.animated.add(n)
    # rebuild worlds from locals in order
    for n in pose.nodes:
        p = rig.parents[n]
        loc = posed.local.get(n, np.broadcast_to(rig.rest_r[n], (pose.T, 4)))
        pose.W[n] = loc if p < 0 else Q.mul(pose.W[p], loc)
    pos = pose.positions([rig.mapping[b] for b in names])
    return pos


def test_retarget_apose_rig_matches_standard_directions():
    m = cyclic_motion(seconds=1.0)
    _, srig = outputs.bundled_rig("skeleton")
    std = retarget(m, srig, foot_lock=False)  # IK legitimately bends legs per rig; compare the pure retarget
    g, rig = outputs.bundled_rig("blocky")  # A-pose, mixamo names, z-up cm armature
    pb = retarget(m, rig, foot_lock=False)
    pairs = [("leftUpperArm", "leftLowerArm"), ("rightLowerArm", "rightHand"), ("leftUpperLeg", "leftLowerLeg"),
             ("rightLowerLeg", "rightFoot"), ("spine", "upperChest")]
    names = sorted({b for pr in pairs for b in pr})
    ps = _bone_dirs(std, std.rig, names)
    pbp = _bone_dirs(pb, rig, names)
    for a, b in pairs:
        ds = Q.normalize_vec(ps[std.rig.mapping[b]] - ps[std.rig.mapping[a]])
        db = Q.normalize_vec(pbp[rig.mapping[b]] - pbp[rig.mapping[a]])
        ang = np.degrees(np.arccos(np.clip(np.sum(ds * db, -1), -1, 1)))
        assert ang.max() < 2.0, (a, b, ang.max())


def test_foot_lock_reduces_slip():
    m = cyclic_motion(seconds=3.0)
    # add sliding noise to the root path
    m.hips = m.hips + np.stack([0.03 * np.sin(np.arange(m.frames) * 0.9), np.zeros(m.frames), 0.03 * np.cos(np.arange(m.frames) * 0.7)], -1)
    g, rig = outputs.bundled_rig("mannequin")
    locked = retarget(m, rig, foot_lock=True)
    from v2m.rigs.retarget import _Pose, foot_slip
    raw = retarget(m, rig, foot_lock=False)

    def slip(posed):
        pose = _Pose(rig, m.frames)
        for n, q in posed.local.items():
            pose.animated.add(n)
        for n in pose.nodes:
            p = rig.parents[n]
            loc = posed.local.get(n, np.broadcast_to(rig.rest_r[n], (m.frames, 4)))
            pose.W[n] = loc if p < 0 else Q.mul(pose.W[p], loc)
        pose.hips_world = posed.hips_t + rig.world[rig.parents[rig.mapping["hips"]], :3, 3] * 0
        return foot_slip(pose, [m.contacts[:, 0], m.contacts[:, 1]], m.fps)

    assert slip(locked) < 0.3 * slip(raw)
    assert locked.report["foot_slip_mm_s"] < 30


def legs_to(hips_xz, feet_xz, contacts, fps=30.0, leg=0.82):
    """A motion whose straight legs reach from the moving hips to feet_xz (T, 2 feet, xz), given under the hip joints."""
    t_count = len(hips_xz)
    loc = np.tile(Q.IDENTITY, (t_count, len(STANDARD.names), 1))
    for f, side in enumerate(("left", "right")):
        d = np.column_stack([feet_xz[:, f, 0] - hips_xz[:, 0], np.zeros(t_count), feet_xz[:, f, 1] - hips_xz[:, 1]])
        d[:, 1] = -np.sqrt(leg**2 - (d**2).sum(1))
        q = Q.shortest_arc(np.tile([0.0, -1.0, 0.0], (t_count, 1)), d / leg)
        loc[:, J(f"{side}UpperLeg")], loc[:, J(f"{side}Foot")] = q, Q.conj(q)
    wr, _ = forward_kinematics(STANDARD, loc, np.zeros((t_count, 3)))
    hips = np.column_stack([hips_xz[:, 0], np.full(t_count, 0.95), hips_xz[:, 1]])
    return Motion(fps, wr, hips, contacts, np.zeros(t_count, bool), leg, np.ones(t_count), {})


def idle_motion(sway=0.06, period_s=3.0, seconds=6.0, fps=30.0):
    """Both feet stay put while the hips sway sideways."""
    t = np.arange(int(seconds * fps) + 1) / fps
    hips = np.column_stack([sway * np.sin(2 * np.pi * t / period_s), 0 * t])
    return legs_to(hips, np.zeros((len(t), 2, 2)), np.ones((len(t), 2), bool))


def walking_motion(speed=1.0, step_s=0.5, seconds=4.0, fps=30.0):
    """A steady walk: each foot stands on its spot for a step while the other swings to the next one."""
    ph = np.arange(int(seconds * fps) + 1) / fps / step_s
    k, u = np.floor(ph + 1e-9), ph - np.floor(ph + 1e-9)
    feet, contacts = np.zeros((len(ph), 2, 2)), np.zeros((len(ph), 2), bool)
    for f in range(2):
        contacts[:, f] = k % 2 == f
        spot = np.where(contacts[:, f], k + 0.5, k - 0.5 + 2 * u * u * (3 - 2 * u))
        feet[:, f, 1] = spot * step_s * speed
    return legs_to(np.column_stack([0 * ph, ph * step_s * speed]), feet, contacts, fps)


def side_step_motion(step=0.3, step_s=0.5, seconds=6.0, fps=30.0):
    """Two steps out to the side and two back, over and over; each foot stands on its spot for its step."""
    ph = np.arange(int(seconds * fps) + 1) / fps / step_s
    k = np.floor(ph + 1e-9).astype(int)
    u = ph - k
    at = step * np.array([0.0, 1.0, 2.0, 1.0])  # the hips at the start of each step
    hips = at[k % 4] * (1 - u) + at[(k + 1) % 4] * u
    feet, contacts = np.zeros((len(ph), 2, 2)), np.zeros((len(ph), 2), bool)
    for f in range(2):
        contacts[:, f] = k % 2 == f
        spot, before, after = ((at[j % 4] + at[(j + 1) % 4]) / 2 for j in (k, k - 1, k + 1))
        ease = u * u * (3 - 2 * u)
        feet[:, f, 0] = np.where(contacts[:, f], spot, before * (1 - ease) + after * ease)
    return legs_to(np.column_stack([hips, 0 * ph]), feet, contacts, fps)


def posed_pose(posed):
    """The finished clip's joints, from its own keys."""
    from v2m.rigs.retarget import _Pose

    rig, t_count = posed.rig, len(posed.hips_t)
    pose = _Pose(rig, t_count)
    pose.animated = set(posed.local)
    for n in pose.nodes:
        p = rig.parents[n]
        loc = posed.local.get(n, np.broadcast_to(rig.rest_r[n], (t_count, 4)))
        pose.W[n] = loc if p < 0 else Q.mul(pose.W[p], loc)
    parent = rig.world[rig.parents[rig.mapping["hips"]]]
    pose.hips_world = posed.hips_t @ parent[:3, :3].T + parent[:3, 3]
    return pose


def hips_path(posed):
    """Horizontal hips path in metres of the performer."""
    up = posed.rig.up
    return posed_pose(posed).hips_world @ (np.eye(3) - np.outer(up, up)) / posed.report["scale"]


def slip_mm_s(posed, m):
    from v2m.rigs.retarget import foot_slip

    slip = foot_slip(posed_pose(posed), [m.contacts[:, 0], m.contacts[:, 1]], m.fps)
    return slip * 1000 / posed.report["scale"]


# In place, on the mannequin: hips range left-right and front-back (m), end to start (m), foot slip (mm/s).
IN_PLACE_LIMITS = {
    "sample_igbo_dance": (0.0, 0.0, 0.0, 0.0),
    "sample_igbo_dance_walk": (0.020, 0.061, 0.004, 129.3),
    "sample_poi_juggling": (0.061, 0.098, 0.043, 65.5),
    "sample_poi_juggling loop": (0.065, 0.091, 0.0, 69.4),
    "walk": (0.0, 0.653, 0.608, 98.8),
    "walk loop": (0.0, 0.260, 0.0, 624.8),
    "idle": (0.103, 0.0, 0.044, 4.6),
    "idle loop": (0.103, 0.0, 0.0, 15.2),
}


@pytest.mark.parametrize("clip", IN_PLACE_LIMITS)
def test_retarget_in_place_stays_near_the_start(clip):
    from v2m.service.jobs import _load_motion

    name = clip.removesuffix(" loop")
    m = {"walk": walking_motion, "idle": idle_motion}.get(name, lambda: _load_motion(None, name))()
    if clip.endswith(" loop"):
        m, _ = make_loop(m, *{"walk": (1.0, 2.0), "idle": (0.0, 3.0)}.get(name, ()))
    _, rig = outputs.bundled_rig("mannequin")
    still = retarget(m, rig, root_motion=False)
    path = hips_path(still)
    x, _, z = np.ptp(path, axis=0)
    limit_x, limit_z, limit_end, limit_slip = IN_PLACE_LIMITS[clip]
    assert x < limit_x + 0.002 and z < limit_z + 0.002
    assert np.linalg.norm(path[-1] - path[0]) < limit_end + 0.002
    assert slip_mm_s(still, m) < limit_slip * 1.01 + 0.1


@pytest.mark.parametrize("clip", ["idle", "sample_poi_juggling"])
def test_a_swaying_loop_keeps_its_sway_over_the_feet(clip):
    from v2m.service.jobs import _load_motion

    m, _ = make_loop(idle_motion(), 0.0, 3.0) if clip == "idle" else make_loop(_load_motion(None, clip))
    _, rig = outputs.bundled_rig("mannequin")
    posed = retarget(m, rig)
    want = np.ptp(m.hips, axis=0)[[0, 2]]
    assert np.allclose(np.ptp(hips_path(posed), axis=0)[[0, 2]], want, atol=0.02)
    assert slip_mm_s(posed, m) < (1 if clip == "idle" else 70)


@pytest.mark.parametrize("step", [0.15, 0.2, 0.22, 0.3, 0.4])
def test_a_side_step_loop_keeps_its_steps_with_root_motion(step):
    m, _ = make_loop(side_step_motion(step), 2.0, 4.0)
    _, rig = outputs.bundled_rig("mannequin")
    posed = retarget(m, rig)
    path = hips_path(posed)
    assert np.ptp(path[:, 0]) == pytest.approx(2 * step, abs=0.01)
    assert np.linalg.norm(np.diff(path, axis=0), axis=1).max() * m.fps < 2 * step * 1.1  # two steps a second, no jumps
    assert slip_mm_s(posed, m) < 2


@pytest.mark.parametrize("speed", [0.6, 1.0, 1.4])
def test_a_walk_loop_needs_its_travel_to_keep_its_feet_planted(speed):
    m = walking_motion(speed)
    _, rig = outputs.bundled_rig("mannequin")
    still, _ = make_loop(m)
    slides = [slip_mm_s(retarget(still, rig, root_motion=root), still) for root in (True, False)]
    assert slides[0] == pytest.approx(slides[1], abs=0.2) and slides[0] > 300
    travels, _ = make_loop(m, in_place=False)
    assert slip_mm_s(retarget(travels, rig), travels) < slides[0] / 6


# Foot slip (mm/s) with root motion of in-place loops cut from the travelling dance.
@pytest.mark.parametrize("start, end, limit", [(0.5, 3.5, 3.41), (1.5, 3.5, 2.15), (0.5, 6.5, 3.57)])
def test_a_loop_of_a_travelling_dance_keeps_its_feet_planted(start, end, limit):
    from v2m.service.jobs import _load_motion

    m, _ = make_loop(_load_motion(None, "sample_igbo_dance_walk"), start, end)
    _, rig = outputs.bundled_rig("mannequin")
    posed = retarget(m, rig)
    assert slip_mm_s(posed, m) < limit * 1.01 + 0.1
    assert np.allclose(np.ptp(hips_path(posed), axis=0)[[0, 2]], np.ptp(m.hips, axis=0)[[0, 2]], atol=0.05)


@pytest.mark.parametrize("root_motion", [True, False])
@pytest.mark.parametrize("clip", ["walk", "walk loop", "idle", "idle loop"])
def test_reported_foot_slip_is_that_of_the_finished_clip(clip, root_motion):
    m = walking_motion() if clip.startswith("walk") else idle_motion()
    if clip.endswith("loop"):
        m, _ = make_loop(m, 0.0, 3.0)
    _, rig = outputs.bundled_rig("mannequin")
    posed = retarget(m, rig, root_motion=root_motion)
    assert posed.report["foot_slip_mm_s"] == pytest.approx(slip_mm_s(posed, m), abs=0.2)


@pytest.mark.parametrize("root_motion", [True, False])
def test_an_in_place_loop_retargets_as_asked(tmp_path, root_motion):
    """make_loop, then retarget_motion, through the real jobs: the hips keep their path or hold near the start."""
    from v2m.service.jobs import run_loop, run_retarget
    from v2m.service.store import Store

    st = Store(str(tmp_path), 3600)

    def job(kind, run, params):
        made, _ = st.create_job(kind, params, "c")
        run(st, made.id, params, lambda *_: None)
        st.set_status(made.id, "done")
        return made.id

    loop = job("loop", run_loop, {"motion_id": "sample_igbo_dance_walk", "rig": "mannequin"})
    _, rig = outputs.bundled_rig("mannequin")
    hips = (rig.mapping["hips"], "translation")
    for source in (loop, "sample_igbo_dance"):
        done = job("retarget", run_retarget, {"motion_id": source, "rig": "mannequin", "root_motion": root_motion})
        with open(f"{st.job_dir(done)}/avatar.glb", "rb") as f:
            keys = read_animation(GLB.parse(f.read()))[1][hips]
        reach = np.ptp(keys[:, [0, 2]], axis=0).max()
        assert reach > 0.2 if root_motion else reach < 0.05
        assert np.allclose(keys[0], keys[-1], atol=1e-5)


@pytest.mark.parametrize("shape", ["sphere", "squashed sphere", "capsule", "box"])
def test_primitive_faces_point_outward(shape):
    from v2m.rigs.build import box, capsule, sphere

    a, b = np.array([0.1, 0.2, 0.3]), np.array([0.3, 0.9, 0.1])
    verts, norms, idx, _ = {"sphere": lambda: sphere(a, 0.2), "squashed sphere": lambda: sphere(a, 0.2, sx=1.1, sy=0.7, sz=0.8),
                            "capsule": lambda: capsule(a, b, 0.06, 0.04), "box": lambda: box(a, b, 0.1, 0.2)}[shape]()
    tri = verts[idx.reshape(-1, 3)]
    face = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    real = np.linalg.norm(face, axis=1) > 1e-12  # the rings at a sphere's poles are points
    assert (np.sum(face * norms[idx.reshape(-1, 3)].sum(1), axis=1)[real] > 0).all()


@pytest.mark.parametrize("key", ["mannequin", "blocky", "skeleton"])
def test_served_rig_files_are_the_bundled_rigs(key):
    """list_rigs hands these files out; scripts/build_assets.py writes them."""
    import os

    from v2m.service import app

    with open(os.path.join(os.path.dirname(app.__file__), "static", "rigs", f"{key}.glb"), "rb") as f:
        got = GLB.parse(f.read())
    want = GLB.parse(outputs.bundled_glb_bytes(key))
    assert len(got.json["accessors"]) == len(want.json["accessors"])
    for i in range(len(want.json["accessors"])):
        assert np.allclose(got.read_accessor(i), want.read_accessor(i), atol=1e-5)


@pytest.mark.parametrize("sample", ["sample_igbo_dance", "sample_igbo_dance_walk", "sample_poi_juggling"])
def test_sample_characters_have_the_bundled_mesh(sample):
    import json
    import os

    from v2m.service.samples import sample_dir

    d = sample_dir(sample)
    with open(os.path.join(d, "manifest.json")) as f:
        rig = json.load(f)["rig"]
    with open(os.path.join(d, "character.glb"), "rb") as f:
        got = GLB.parse(f.read())
    want = GLB.parse(outputs.bundled_glb_bytes(rig))
    for g_mesh, w_mesh in zip(got.json["meshes"], want.json["meshes"], strict=True):
        for g_prim, w_prim in zip(g_mesh["primitives"], w_mesh["primitives"], strict=True):
            assert np.array_equal(got.read_accessor(g_prim["indices"]), want.read_accessor(w_prim["indices"]))


def test_retarget_keeps_feet_on_floor():
    m = cyclic_motion(seconds=2.0)
    m.hips[:, 1] += 0.4  # capture thinks the person floats
    g, rig = outputs.bundled_rig("mannequin")
    posed = retarget(m, rig)
    from v2m.rigs.retarget import _Pose
    pose = _Pose(rig, m.frames)
    for n in posed.local:
        pose.animated.add(n)
    for n in pose.nodes:
        p = rig.parents[n]
        loc = posed.local.get(n, np.broadcast_to(rig.rest_r[n], (m.frames, 4)))
        pose.W[n] = loc if p < 0 else Q.mul(pose.W[p], loc)
    pose.hips_world = posed.hips_t
    names = ["leftFoot", "rightFoot", "leftToes", "rightToes"]
    pos = pose.positions([rig.mapping[b] for b in names])
    above = np.stack([pos[rig.mapping[b]][:, 1] - rig.foot_clear[b] for b in names], 1).min(1)
    assert np.abs(above).max() < 0.02  # the lowest heel/toe point rests on the floor every frame


def test_motion_serialization_round_trip():
    m = cyclic_motion(seconds=0.5)
    m2 = Motion.from_bytes(m.to_bytes())
    assert m2.frames == m.frames and np.allclose(m2.rot, m.rot, atol=1e-6) and m2.leg_length == m.leg_length


def test_world_to_local_inverts_fk():
    loc = Q.normalize(np.tile(Q.IDENTITY, (3, len(STANDARD.names), 1)) + RNG.normal(0, 0.2, (3, len(STANDARD.names), 4)))
    wr, _ = forward_kinematics(STANDARD, loc, np.zeros((3, 3)))
    back = world_to_local(STANDARD, wr)
    assert np.degrees(Q.angle_between(back, loc)).max() < 1e-4


@pytest.mark.parametrize("stride,count", [(-64, 2), (0, 2), (2, 2), (256, 2), (6, 2), (64, 0), (64, -3)])
def test_accessor_rejects_bad_stride_and_count(stride, count):
    """A hostile byteStride (negative, zero, unaligned, huge) or count must never read outside the accessor."""
    g = GLB.parse(outputs.bundled_glb_bytes("mannequin"))
    skin = g.json["skins"][0]
    acc = copy.deepcopy(g.json["accessors"][skin["inverseBindMatrices"]])
    bv = copy.deepcopy(g.json["bufferViews"][acc["bufferView"]])
    bv["byteStride"] = stride
    g.json["bufferViews"].append(bv)
    acc.update({"bufferView": len(g.json["bufferViews"]) - 1, "count": count})
    g.json["accessors"].append(acc)
    with pytest.raises(GLTFError):
        g.read_accessor(len(g.json["accessors"]) - 1)


def test_accessor_strided_read_is_exact():
    g = GLB({"asset": {"version": "2.0"}})
    data = np.arange(12, dtype=np.float32).reshape(4, 3)
    interleaved = np.concatenate([data, np.full((4, 1), -1.0, np.float32)], 1)  # 16-byte stride, 12-byte items
    g.bin = bytearray(interleaved.tobytes())
    g.json["bufferViews"] = [{"buffer": 0, "byteOffset": 0, "byteLength": 64, "byteStride": 16}]
    g.json["accessors"] = [{"bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3"}]
    assert np.array_equal(g.read_accessor(0), data)


def test_loop_window_too_short_is_a_value_error():
    m = cyclic_motion(period_s=1.0, seconds=3.0, fps=30.0)
    with pytest.raises(ValueError):
        make_loop(m, 0.0, 0.04)


def test_loop_tail_hold_keeps_heading_at_the_seam():
    """A turning motion whose best window starts at frame 0 (no lead-in) must not snap at the seam."""
    from v2m.motion import quat as Q

    m = cyclic_motion(period_s=1.0, seconds=2.2, fps=30.0)
    turn = Q.from_axis_angle(np.broadcast_to(np.array([0.0, 1.0, 0.0]), (m.frames, 3)),
                             np.radians(40.0) * np.arange(m.frames) / 30.0)
    m.rot = Q.mul(turn[:, None, :], m.rot)
    for in_place in (True, False):
        out, info = make_loop(m, 0.0, 1.0, in_place=in_place)
        assert info["blend_mode"] == "tail_hold"
        assert info["seam_jump_deg"] < 3 * info["typical_frame_step_deg"] + 1, info


def test_local_floor_follows_a_sloped_walk():
    """Camera tilt turns walking toward the camera into a slope; feet are measured against the floor under them."""
    from v2m.motion.stage import foot_contacts, local_floor

    fps, t_count = 30.0, 150
    pts = np.zeros((t_count, 33, 3))
    slope = np.linspace(0.0, 0.25, t_count)  # 25 cm of apparent rise over the clip
    phase = (np.arange(t_count) // 15) % 2  # feet alternate every half second
    lift = 0.12 * np.sin(np.pi * (np.arange(t_count) % 15) / 15)
    for side, (heel, toe) in enumerate(((29, 31), (30, 32))):
        h = np.where(phase == side, lift, 0.0)
        pts[:, heel, 1] = pts[:, toe, 1] = slope + h
        pts[:, toe, 2] = 0.2
    valid = np.ones(t_count, dtype=bool)
    flat = pts.copy()
    flat[:, :, 1] -= local_floor(pts, valid, fps)[:, None]
    contacts, airborne = foot_contacts(flat, fps)
    assert contacts.any(axis=1).mean() > 0.8 and airborne.mean() < 0.1
    raw_contacts, raw_air = foot_contacts(pts, fps)  # without the local floor most of the clip looks airborne
    assert raw_air.mean() > 0.3


def test_loop_files_close_exactly_after_foot_lock():
    """Grounding and foot lock treat the clip as a line; the loop's closing key must still equal its first key in
    loop.bvh and both loop GLBs (a live walk loop.bvh was 0.2 degrees and 2.3 cm off before)."""
    m = cyclic_motion(period_s=1.0, seconds=4.0, travel=1.2)
    m.hips = m.hips + np.stack([0.03 * np.sin(np.arange(m.frames) * 0.9), np.zeros(m.frames),
                                0.03 * np.cos(np.arange(m.frames) * 0.7)], -1)  # a sliding capture
    out, _ = make_loop(m, in_place=True)
    files = outputs.loop_files(out, "blocky")
    _, local, root, _ = bvh.read(files["loop.bvh"].decode())
    assert np.degrees(Q.angle_between(local[0], local[-1])).max() < 2e-3
    assert np.linalg.norm(root[0] - root[-1]) < 2e-6  # metres (the file has 4 decimals of a centimetre)
    for name in ("loop.glb", "loop_animation.glb"):
        g = GLB.parse(files[name])
        _, tracks = read_animation(g)
        for (_, path), v in tracks.items():
            if path == "rotation":
                assert np.abs(Q.dot(Q.normalize(v[0]), Q.normalize(v[-1]))).min() > 1 - 1e-6, name
            else:
                assert np.abs(v[0] - v[-1]).max() < 1e-6, name
    # a capture that is not a loop is left alone
    assert not m.meta.get("loop")


def test_retarget_keeps_the_models_own_clips():
    """A user's GLB with its own animations gets the captured clip added first; its clips stay, intact and used
    (before, Xbot.glb's 7 clips were dropped and their 1415 accessors were left unused)."""
    from v2m.io.gltf import add_animation
    from v2m.rigs.retarget import Rig, write_animation

    g, rig = outputs.bundled_rig("mannequin")
    own = GLB(copy.deepcopy(g.json), bytearray(g.bin))
    hips = rig.mapping["hips"]
    for clip in ("idle", "capture"):
        add_animation(own, clip, np.array([0.0, 1.0]), {hips: np.tile(Q.IDENTITY, (2, 1))}, replace=False)
    before = [own.read_accessor(s["output"]).copy() for a in own.json["animations"] for s in a["samplers"]]
    rig2 = Rig.from_glb(own)
    out = GLB.parse(write_animation(retarget(cyclic_motion(seconds=1.0), rig2), own, "capture").to_bytes())
    anims = out.json["animations"]
    assert [a["name"] for a in anims] == ["capture_2", "idle", "capture"]
    after = [out.read_accessor(s["output"]) for a in anims[1:] for s in a["samplers"]]
    assert all(np.array_equal(x, y) for x, y in zip(before, after, strict=True))
    used = {s[k] for a in anims for s in a["samplers"] for k in ("input", "output")}
    used |= {v for m in out.json.get("meshes", []) for p in m["primitives"] for v in
             [*p["attributes"].values(), *([p["indices"]] if "indices" in p else [])]}
    used |= {s["inverseBindMatrices"] for s in out.json.get("skins", []) if "inverseBindMatrices" in s}
    assert used == set(range(len(out.json["accessors"])))  # nothing left unused


@pytest.mark.parametrize("key", ["mannequin", "blocky", "skeleton"])
def test_bundled_characters_have_no_zero_weight_joints(key):
    """glTF validators warn (ACCESSOR_JOINTS_USED_ZERO_WEIGHT) when a joint index has weight 0 and is not 0."""
    g = GLB.parse(outputs.bundled_glb_bytes(key))
    for mesh in g.json["meshes"]:
        for p in mesh["primitives"]:
            joints = g.read_accessor(p["attributes"]["JOINTS_0"])
            weights = g.read_accessor(p["attributes"]["WEIGHTS_0"])
            assert not ((weights == 0) & (joints != 0)).any()
