"""The delivery gate: models in pieces or nearly empty are not sent as a finished model."""

import numpy as np
import trimesh

from forge_bot.render.quality import MIN_FACES, mesh_quality


def _glb(*meshes: trimesh.Trimesh) -> bytes:
    return trimesh.Scene(list(meshes)).export(file_type="glb")


def test_one_solid_piece_passes():
    q = mesh_quality(_glb(trimesh.creation.icosphere(subdivisions=4)))
    assert q.ok and q.parts == 1 and q.largest_share == 1.0 and q.faces >= MIN_FACES


def test_a_few_specks_are_tolerated():
    body = trimesh.creation.icosphere(subdivisions=4)  # 5120 faces
    speck = trimesh.creation.box(extents=[0.01] * 3)
    speck.apply_translation([2, 0, 0])
    q = mesh_quality(_glb(body, speck))
    assert q.ok and q.parts == 2


def test_fragments_are_rejected():
    # What thin wire comes back as: loose pieces, none of them most of the object.
    pieces = []
    for i in range(3):
        p = trimesh.creation.icosphere(subdivisions=4)
        p.apply_translation([3 * i, 0, 0])
        pieces.append(p)
    q = mesh_quality(_glb(*pieces))
    assert not q.ok and q.parts == 3 and q.largest_share < 0.8


def test_nearly_empty_mesh_is_rejected():
    q = mesh_quality(_glb(trimesh.creation.icosphere(subdivisions=2)))  # 320 faces
    assert q.parts == 1 and not q.ok


def test_a_textured_surface_in_two_parts_is_one_piece():
    # A model with a texture on one side and vertex colors on the other is two meshes that share every
    # position on the seam. Counting them by index called one closed surface "in pieces" (largest 0.5).
    ball = trimesh.creation.icosphere(subdivisions=4)
    front = ball.triangles_center[:, 2] > 0
    halves = [ball.submesh([np.flatnonzero(side)], append=True) for side in (front, ~front)]
    q = mesh_quality(_glb(*halves))
    assert q.ok and q.parts == 1 and q.largest_share == 1.0 and q.faces == len(ball.faces)
