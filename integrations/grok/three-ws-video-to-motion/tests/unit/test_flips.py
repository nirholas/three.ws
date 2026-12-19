"""Left/right flip correction (pipeline.fix_flips).

Regression from the Grok Imagine live run (2026-12-19): in a slow bow toward the camera the tracker briefly lost
the hips (hip line collapsed to 2 to 7 cm and pointing anywhere). Chaining the correction frame to frame through
those frames locked it the wrong way round, so 1.2 s of good frames came out with the character facing away and
the report claimed "very fast turns". The yaw sequence below is the tracker's raw hip-line yaw from that clip.
"""

import numpy as np

from v2m.pipeline import fix_flips

# (raw hip-line yaw in degrees, hip width seen from above in metres), frames 37 to 55 of the clip
BOW = [(-17, .14), (-2, .21), (-3, .21), (2, .15), (173, .06), (-32, .06), (-139, .02), (-148, .07), (-60, .04),
       (-167, .05), (-13, .12), (0, .16), (-111, .05), (175, .06), (3, .18), (1, .21), (4, .21), (3, .21), (4, .21)]


def _clip(seq):
    t = len(seq)
    world = np.zeros((t, 33, 3))
    for i, (yaw, width) in enumerate(seq):
        a = np.radians(yaw)
        half = 0.5 * width * np.array([np.cos(a), 0.0, np.sin(a)])
        world[i, 23], world[i, 24] = half, -half  # left hip, right hip
        world[i, 11], world[i, 12] = half + [0, 0.5, 0], -half + [0, 0.5, 0]  # shoulders follow the hips
    image = np.zeros((t, 33, 3))
    vis = np.ones((t, 33))
    vis[:, 23] = 0.9  # a marker to see the swap in vis too
    return world, image, vis, np.ones(t, bool)


def _yaw(world):
    h = world[:, 23] - world[:, 24]
    return np.degrees(np.arctan2(h[:, 2], h[:, 0]))


def test_collapsed_hips_do_not_lock_the_correction_backwards():
    seq = [(0, .22)] * 10 + BOW + [(3, .22)] * 20
    world, image, vis, ok = _clip(seq)
    out, _, out_vis, flips = fix_flips(world, image, vis, ok)
    yaw = _yaw(out)
    trusted = np.array([w >= 0.11 for _, w in seq])
    # every frame whose hips were clearly seen faces the camera, as it did in the video
    assert np.all(np.abs(yaw[trusted]) < 30), yaw.round()
    assert np.all(np.abs(yaw[-20:]) < 10)
    assert flips <= 6


def test_a_real_label_swap_is_undone_and_counted_once():
    seq = [(0, .22)] * 10 + [(180, .22)] * 5 + [(0, .22)] * 10
    world, image, vis, ok = _clip(seq)
    out, _, out_vis, flips = fix_flips(world, image, vis, ok)
    assert np.all(np.abs(_yaw(out)) < 1)
    assert flips == 1
    assert np.allclose(out_vis[10:15, 24], 0.9) and np.allclose(out_vis[10:15, 23], 1.0)


def test_a_steady_spin_is_not_a_flip():
    seq = [(-20 * i, .22) for i in range(60)]  # 20 degrees a frame, three full turns
    world, image, vis, ok = _clip(seq)
    out, _, _, flips = fix_flips(world, image, vis, ok)
    assert flips == 0
    assert np.allclose(out, world)
