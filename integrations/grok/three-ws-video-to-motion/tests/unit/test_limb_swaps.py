"""Per-limb left/right label swaps (pipeline.fix_limb_swaps).

Regression from a side-on running clip on motion.three.ws (2026-12-20): seen from the side, the landmark model
swapped the labels of the two legs (or the two arms) for one to three frames at a time while the hips kept theirs,
so fix_flips could not see it and the character kicked the wrong leg. Legs that really pass each other while
running must be left alone.
"""

import numpy as np

from v2m.pipeline import fix_limb_swaps

L_KNEE, R_KNEE, L_ANK, R_ANK, L_EL, R_EL = 25, 26, 27, 28, 13, 14


def _running(t_count=60, fps=30.0):
    """Side-on runner: knees and ankles swing forward and back in anti-phase, so they cross twice a stride."""
    t = np.arange(t_count) / fps
    phase = 2 * np.pi * 1.5 * t
    world = np.zeros((t_count, 33, 3))
    image = np.zeros((t_count, 33, 3))
    world[:, 11], world[:, 12] = [0.0, -0.5, 0.1], [0.0, -0.5, -0.1]  # shoulders, side-on (depth apart)
    world[:, 23], world[:, 24] = [0.0, 0.0, 0.1], [0.0, 0.0, -0.1]  # hips
    for side, sgn, z in ((0, 1.0, 0.1), (1, -1.0, -0.1)):
        swing = sgn * np.sin(phase)
        world[:, (L_KNEE, R_KNEE)[side]] = np.stack([0.3 * swing, np.full(t_count, 0.45), np.full(t_count, z)], -1)
        world[:, (L_ANK, R_ANK)[side]] = np.stack([0.4 * swing, np.full(t_count, 0.85), np.full(t_count, z)], -1)
        world[:, (L_EL, R_EL)[side]] = np.stack([-0.2 * swing, np.full(t_count, -0.25), np.full(t_count, z)], -1)
    # Image: a 200 px per metre orthographic view of x and y, body centred at (200, 200).
    image[..., :2] = 200.0 + 200.0 * world[..., :2]
    vis = np.ones((t_count, 33))
    vis[:, L_ANK] = 0.7  # a marker to see the swap in vis too
    return world, image, vis, np.ones(t_count, bool)


def _swap(a, frames, pairs):
    a = a.copy()
    for left, right in pairs:
        a[frames, left], a[frames, right] = a[frames, right].copy(), a[frames, left].copy()
    return a


LEG_PAIRS = [(25, 26), (27, 28), (29, 30), (31, 32)]


def test_real_leg_crossings_are_left_alone():
    world, image, vis, ok = _running()
    out, out_img, out_vis, fixed = fix_limb_swaps(world, image, vis, ok)
    assert fixed == 0
    assert np.allclose(out, world) and np.allclose(out_img, image) and np.allclose(out_vis, vis)


def test_a_short_leg_label_swap_is_undone():
    world, image, vis, ok = _running()
    bad = [20, 21, 22]  # mid-swing, legs far apart
    out, out_img, out_vis, fixed = fix_limb_swaps(_swap(world, bad, LEG_PAIRS), _swap(image, bad, LEG_PAIRS),
                                                  _swap(vis, bad, LEG_PAIRS), ok)
    assert fixed == len(bad)
    assert np.allclose(out, world) and np.allclose(out_img, image)
    assert np.allclose(out_vis[:, L_ANK], 0.7)


def test_an_arm_swap_does_not_touch_the_legs_or_the_torso():
    world, image, vis, ok = _running()
    bad = [45, 46]  # arms at full swing, far apart
    arm_pairs = [(13, 14), (15, 16), (17, 18), (19, 20), (21, 22)]
    out, _, _, fixed = fix_limb_swaps(_swap(world, bad, arm_pairs), _swap(image, bad, arm_pairs), vis, ok)
    assert fixed == len(bad)
    assert np.allclose(out, world)


def test_lost_frames_are_skipped():
    world, image, vis, ok = _running()
    ok[10:15] = False
    world[10:15] = np.nan
    image[10:15] = np.nan
    out, _, _, fixed = fix_limb_swaps(world, image, vis, ok)
    assert fixed == 0
    assert np.allclose(out[ok], world[ok])
