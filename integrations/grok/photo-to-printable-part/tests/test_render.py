from __future__ import annotations

from typing import cast

import numpy as np
import trimesh

from photo_to_part.render import (
    STANDARD_VIEWS,
    Camera,
    camera_basis,
    contact_sheet,
    photo_like,
    render,
)

BACKGROUND = np.array([244, 245, 247])


def _covered(image: np.ndarray) -> np.ndarray:
    covered: np.ndarray = np.abs(image.astype(int) - BACKGROUND).sum(axis=2) > 12
    return covered


def test_camera_axes_follow_the_convention() -> None:
    front = camera_basis(*STANDARD_VIEWS["front"])
    assert np.allclose(front[2], [0, -1, 0])  # the camera sits at -Y, in front of the part
    assert np.allclose(front[1], [0, 0, 1])  # Z is up on screen
    right = camera_basis(*STANDARD_VIEWS["right"])
    assert np.allclose(right[2], [1, 0, 0])
    top = camera_basis(*STANDARD_VIEWS["top"])
    assert np.allclose(top[2], [0, 0, 1])
    assert np.allclose(top[1], [0, 1, 0])  # the part's back is up on screen


def test_box_silhouettes_have_the_right_proportions() -> None:
    box = trimesh.creation.box((40, 10, 20))  # wide, shallow, tall
    front = np.asarray(render(box, Camera(*STANDARD_VIEWS["front"]), 400, edges=False))
    ys, xs = np.nonzero(_covered(front))
    assert abs((np.ptp(xs) + 1) / (np.ptp(ys) + 1) - 2.0) < 0.05  # 40 wide by 20 tall
    top = np.asarray(render(box, Camera(*STANDARD_VIEWS["top"]), 400, edges=False))
    ys, xs = np.nonzero(_covered(top))
    assert abs((np.ptp(xs) + 1) / (np.ptp(ys) + 1) - 4.0) < 0.1  # 40 wide by 10 deep


def test_hidden_faces_stay_hidden() -> None:
    # A small cube directly behind a big one must not show in the front view.
    front_box = trimesh.creation.box((20, 2, 20))
    back_box = trimesh.creation.box((4, 4, 4))
    back_box.apply_translation((0, 10, 0))
    scene = cast(trimesh.Trimesh, trimesh.util.concatenate([front_box, back_box]))
    image = np.asarray(render(scene, Camera(0, 0), 300, edges=False, color=(200, 0, 0)))
    alone = np.asarray(render(front_box, Camera(0, 0), 300, edges=False, color=(200, 0, 0)))
    assert np.abs(image.astype(int) - alone.astype(int)).max() <= 2


def test_through_hole_shows_background() -> None:
    ring = trimesh.creation.annulus(r_min=8, r_max=20, height=4, sections=64)
    image = np.asarray(render(ring, Camera(0, 90), 400, edges=False))
    assert _covered(image)[200, 60]
    assert not _covered(image)[200, 200]


def test_edges_are_drawn() -> None:
    box = trimesh.creation.box((20, 20, 20))
    image = np.asarray(render(box, Camera(*STANDARD_VIEWS["iso"]), 300))
    dark = (image.sum(axis=2) < 200).sum()
    assert dark > 300


def test_sheet_and_photo_sizes() -> None:
    box = trimesh.creation.box((20, 10, 5))
    assert contact_sheet(box, 200).size == (406, 406)
    assert photo_like(box, Camera(30, 30, perspective=True), 256).size == (256, 256)
