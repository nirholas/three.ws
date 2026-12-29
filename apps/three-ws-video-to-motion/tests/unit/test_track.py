"""Person discovery: fragments of one person are joined; separate people stay separate."""

import numpy as np

from v2m.pose.blazepose import Detection
from v2m.pose.track import Person, _merge_fragments, choose


def det(x, y, h):
    # keypoint 0 = hip centre, keypoint 1 half a body above it
    return Detection(0.9, np.array([x - 10, y - h, x + 10, y - h + 20.0]), np.array([[x, y], [x, y - h / 2], [0, 0], [0, 0.0]]))


def test_crouch_split_is_merged():
    a = Person(times=[0.0, 0.25, 0.5], dets=[det(500, 400, 300)] * 3)
    b = Person(times=[0.75, 1.0], dets=[det(505, 470, 160)] * 2)  # crouched: lower hips, shorter body
    out = _merge_fragments([a, b])
    assert len(out) == 1 and len(out[0].dets) == 5


def test_two_people_side_by_side_not_merged():
    a = Person(times=[0.0, 0.25, 0.5], dets=[det(200, 400, 300)] * 3)
    b = Person(times=[0.0, 0.25, 0.5], dets=[det(800, 400, 300)] * 3)  # overlapping in time
    assert len(_merge_fragments([a, b])) == 2


def test_far_apart_fragments_not_merged():
    a = Person(times=[0.0, 0.25], dets=[det(100, 400, 200)] * 2)
    b = Person(times=[0.5, 0.75], dets=[det(900, 400, 200)] * 2)  # someone else entering on the other side
    assert len(_merge_fragments([a, b])) == 2


def test_choose_prefers_central_steady_person():
    centre = Person(index=0, times=[0, 1, 2], dets=[det(640, 500, 400)] * 3)
    edge = Person(index=1, times=[0, 1, 2], dets=[det(100, 500, 400), det(200, 500, 400), det(60, 500, 400)])
    assert choose([centre, edge], 3, (1280, 720), None) is centre
    assert choose([centre, edge], 3, (1280, 720), 1) is edge
