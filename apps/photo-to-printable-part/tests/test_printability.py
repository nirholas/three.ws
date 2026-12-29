"""Each printability check on a mesh with a known answer."""

from __future__ import annotations

from typing import cast

import numpy as np
import pytest
import trimesh

from photo_to_part.materials import DEFAULT_BED_MM, get_material
from photo_to_part.printability import (
    BED_TOLERANCE_MM,
    analyze,
    count_bodies,
    edge_counts,
    estimate,
    overhang_faces,
    rotation_to_bed,
    turned_for_printing,
    wall_thickness,
)

PLA = get_material("PLA")


def rotation(angle: float, axis: tuple[float, float, float]) -> np.ndarray:
    matrix: np.ndarray = trimesh.transformations.rotation_matrix(angle, axis)  # type: ignore[no-untyped-call]
    return matrix


def on_bed(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    mesh.apply_translation((0, 0, -mesh.bounds[0][2]))
    return mesh


def cube(size: float = 20.0) -> trimesh.Trimesh:
    return on_bed(trimesh.creation.box((size, size, size)))


def tee() -> trimesh.Trimesh:
    """A T: a 4 mm stem 20 mm tall under a 20 x 4 mm bar, 10 mm deep. Its underside overhangs."""
    points = np.array(
        [
            [-2, 0],
            [2, 0],
            [2, 20],
            [-2, 20],
            [10, 20],
            [10, 24],
            [2, 24],
            [-2, 24],
            [-10, 24],
            [-10, 20],
        ],
        dtype=float,
    )
    triangles = np.array(
        [[0, 1, 2], [0, 2, 3], [3, 2, 6], [3, 6, 7], [2, 4, 5], [2, 5, 6], [9, 3, 7], [9, 7, 8]]
    )
    mesh = trimesh.creation.extrude_triangulation(points, triangles, 10.0)
    mesh.apply_transform(rotation(np.pi / 2, (1, 0, 0)))
    return on_bed(mesh)


def test_cube_is_clean() -> None:
    report = analyze(cube(), PLA, DEFAULT_BED_MM)
    assert report.watertight and report.winding_consistent
    assert report.non_manifold_edges == 0 and report.open_edges == 0
    assert report.bodies == 1
    assert report.volume_mm3 == pytest.approx(8000)
    assert report.thinnest_wall_mm == pytest.approx(20, abs=0.5)
    assert report.best.overhang_mm2 == 0
    assert report.overhangs_as_modelled == []
    assert report.fits_bed
    assert report.printable
    assert {c["status"] for c in report.checks} == {"pass"}


def test_thin_wall_fails() -> None:
    sheet = on_bed(trimesh.creation.box((20, 20, 0.4)))
    report = analyze(sheet, PLA, DEFAULT_BED_MM)
    assert report.thinnest_wall_mm == pytest.approx(0.4, abs=0.05)
    wall = next(c for c in report.checks if c["name"] == "Thinnest wall")
    assert wall["status"] == "fail"
    assert not report.printable


def test_wall_thickness_of_a_tube() -> None:
    tube = on_bed(trimesh.creation.annulus(r_min=8, r_max=10, height=30, sections=96))
    thickness, _points = wall_thickness(tube)
    assert np.percentile(thickness, 1) == pytest.approx(2.0, abs=0.15)


def test_overhang_is_found_and_the_best_pose_removes_it() -> None:
    mesh = tee()
    assert mesh.is_watertight
    report = analyze(mesh, PLA, DEFAULT_BED_MM)
    # The bar's underside, both sides of the stem: 2 x 8 mm x 10 mm.
    assert sum(r.area_mm2 for r in report.overhangs_as_modelled) == pytest.approx(160, rel=0.01)
    assert len(report.overhangs_as_modelled) == 2
    # Lying on its profile face needs no support and is only 10 mm tall; upside down would also
    # need none but stands 24 mm tall, so it scores worse.
    assert report.best.overhang_mm2 == 0
    assert report.best.name in ("front face down", "back face down")
    upside_down = next(p for p in report.poses if p.name.startswith("upside down"))
    assert upside_down.overhang_mm2 == 0 and upside_down.score > report.best.score
    assert "needs no supports" in report.orientation_reason


def test_45_degree_rule() -> None:
    mesh = cube()
    down = overhang_faces(mesh, rotation_to_bed(np.array([0.0, 0.0, -1.0])))
    assert len(down) == 0  # the bottom face is on the bed, so it is not an overhang
    tilted = trimesh.creation.box((20, 20, 20))
    tilted.apply_transform(rotation(np.radians(30), (1, 0, 0)))
    on_bed(tilted)
    # Tilted 30 degrees, a cube balances on an edge: the two lower faces point 30 and 60 degrees
    # past straight down; only the one steeper than 45 degrees past vertical overhangs.
    faces = overhang_faces(tilted, np.eye(3))
    assert tilted.area_faces[faces].sum() == pytest.approx(400, rel=0.01)


def test_open_mesh_is_not_closed() -> None:
    mesh = cube()
    mesh.update_faces(np.arange(len(mesh.faces)) > 1)  # drop one side's two triangles
    assert edge_counts(mesh)[1] > 0
    report = analyze(mesh, PLA, DEFAULT_BED_MM)
    assert not report.watertight
    closed = next(c for c in report.checks if c["name"] == "Closed and manifold")
    assert closed["status"] == "fail"


def test_non_manifold_edge() -> None:
    a = trimesh.creation.box((20, 20, 20))
    b = trimesh.creation.box((20, 20, 20))
    b.apply_translation((20, 20, 0))  # touches the first cube along one vertical edge
    both = cast(trimesh.Trimesh, trimesh.util.concatenate([a, b]))
    both.merge_vertices()
    non_manifold, _open = edge_counts(both)
    assert non_manifold >= 1
    assert count_bodies(both) >= 1


def test_separate_bodies_are_counted() -> None:
    a = trimesh.creation.box((10, 10, 10))
    b = trimesh.creation.box((10, 10, 10))
    b.apply_translation((30, 0, 0))
    pair = cast(trimesh.Trimesh, trimesh.util.concatenate([a, b]))
    assert count_bodies(pair) == 2
    assert count_bodies(a) == 1


def test_too_big_for_the_bed() -> None:
    long_bar = on_bed(trimesh.creation.box((300, 20, 20)))
    report = analyze(long_bar, PLA, DEFAULT_BED_MM)
    assert not report.fits_bed
    assert next(c for c in report.checks if c["name"] == "Fits the bed")["status"] == "fail"
    diagonal_fit = on_bed(trimesh.creation.box((200, 20, 20)))
    assert analyze(diagonal_fit, PLA, DEFAULT_BED_MM).fits_bed


def angle_bracket() -> trimesh.Trimesh:
    """An L profile in the YZ plane (20 mm base, 30 mm upright, 4 mm thick), 40 mm along X."""
    points = np.array([[0, 0], [20, 0], [20, 4], [4, 4], [4, 30], [0, 30]], dtype=float)
    triangles = np.array([[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]])
    mesh = trimesh.creation.extrude_triangulation(points, triangles, 40.0)
    to_world = np.eye(4)
    to_world[:3, :3] = [[0, 0, 1], [1, 0, 0], [0, 1, 0]]  # profile (u, v) -> (y, z), extrusion -> x
    mesh.apply_transform(to_world)
    return on_bed(mesh)


def test_a_bent_bracket_prints_on_its_side() -> None:
    # The base and the upright bend along Y and Z. Base down or back down would put one of them
    # across the layers; on its side, the whole L lies in the layer plane.
    bracket = angle_bracket()
    assert bracket.is_watertight
    report = analyze(bracket, PLA, DEFAULT_BED_MM, stress_axes=["y", "z"])
    assert report.best.name in ("left side down", "right side down")
    assert report.best.stress_across_layers == 0
    assert "runs along the layers" in report.orientation_reason
    unloaded = analyze(bracket, PLA, DEFAULT_BED_MM)
    assert unloaded.best.name not in ("left side down", "right side down")  # 40 mm tall otherwise


def test_a_plate_bent_in_its_plane_stays_flat() -> None:
    plate = on_bed(trimesh.creation.box((40, 40, 4)))
    report = analyze(plate, PLA, DEFAULT_BED_MM, stress_axes=["x", "y"])
    assert report.best.stress_across_layers == 0
    assert report.best.height_mm == pytest.approx(4)


def test_rotation_to_bed_sends_the_normal_down() -> None:
    rng = np.random.default_rng(1)
    for normal in [*rng.normal(size=(20, 3)), np.array([0, 0, 1.0]), np.array([0, 0, -1.0])]:
        rotation = rotation_to_bed(np.asarray(normal))
        unit = normal / np.linalg.norm(normal)
        assert rotation @ unit == pytest.approx([0, 0, -1], abs=1e-9)
        assert np.linalg.det(rotation) == pytest.approx(1)


def test_estimate_formula() -> None:
    # 20 mm cube: shell = min(8000, 2400 x 0.85) = 2040; printed = 2040 + 0.2 x 5960 = 3232 mm3.
    numbers = estimate(8000, 2400, 20, PLA)
    assert numbers["printed_volume_mm3"] == pytest.approx(3232)
    assert numbers["grams"] == pytest.approx(4.0)  # 3.232 cm3 x 1.24 g/cm3
    assert numbers["layers"] == 100
    assert numbers["minutes"] == pytest.approx((3232 / 6.0 + 100 * 3) / 60, abs=0.05)
    assert numbers["filament_m"] == pytest.approx(3232 / (np.pi * 0.875**2) / 1000, abs=0.01)


def test_a_thin_fin_on_a_thick_plate_fails() -> None:
    # A 0.4 mm fin (half the PLA minimum), 6 x 3 mm, standing on a 5 mm plate. It is under 1%
    # of the surface, so the 1st percentile is still the plate; the share of thin samples
    # gives the fin away.
    plate = trimesh.creation.box((40, 40, 5))
    fin = trimesh.creation.box((0.4, 6, 3))
    fin.apply_translation((0, 0, 4))
    mesh = on_bed(cast(trimesh.Trimesh, trimesh.util.concatenate([plate, fin])))
    report = analyze(mesh, PLA, DEFAULT_BED_MM)
    assert report.thinnest_wall_mm >= PLA.min_wall_mm
    wall = next(c for c in report.checks if c["name"] == "Thinnest wall")
    assert wall["status"] == "fail", wall


def test_reason_names_what_decided_without_stress() -> None:
    # The T overhangs less upside down; with no stress axes, the reason must not blame stress.
    report = analyze(tee(), PLA, DEFAULT_BED_MM)
    assert "stress" not in report.orientation_reason
    assert report.overhangs_best_pose == [] or report.best.overhang_mm2 >= 1


def shelf_strip() -> trimesh.Trimesh:
    """Like examples/gray-bracket: 4 mm thick, 250 x 150 mm, standing on its edge."""
    return on_bed(trimesh.creation.box((4, 250, 150)))


def test_a_bigger_bed_is_suggested_when_it_gives_a_much_better_pose() -> None:
    report = analyze(shelf_strip(), PLA, DEFAULT_BED_MM, stress_axes=["y", "z"])
    assert report.fits_bed and report.best.height_mm > 100
    assert "at least 150 x 250 mm and 4 mm of height" in report.bigger_bed
    assert "side down" in report.bigger_bed and "along the layers" in report.bigger_bed
    roomy = analyze(shelf_strip(), PLA, (256, 256, 256), stress_axes=["y", "z"])
    assert roomy.best.height_mm == pytest.approx(4)
    assert roomy.bigger_bed == ""


def test_a_part_too_big_for_the_printer_says_what_it_needs() -> None:
    report = analyze(on_bed(trimesh.creation.box((400, 30, 10))), PLA, DEFAULT_BED_MM)
    assert not report.fits_bed
    assert "doesn't fit this printer any way up" in report.bigger_bed
    assert "at least 30 x 400 mm" in report.bigger_bed


def test_a_small_part_needs_no_bigger_bed() -> None:
    assert analyze(tee(), PLA, DEFAULT_BED_MM).bigger_bed == ""


def test_the_print_file_stands_in_the_suggested_pose() -> None:
    mesh = angle_bracket()
    before = mesh.bounds.copy()
    best = analyze(mesh, PLA, DEFAULT_BED_MM, stress_axes=["y", "z"]).best
    turned = turned_for_printing(mesh, best, DEFAULT_BED_MM)
    assert np.allclose(mesh.bounds, before)  # a copy: the part itself doesn't move
    assert turned.is_watertight and turned.volume == pytest.approx(mesh.volume)
    assert turned.extents == pytest.approx(best.size_mm, abs=0.01)
    assert turned.bounds[0][2] == pytest.approx(0, abs=1e-6)
    assert turned.bounds.mean(axis=0)[:2] == pytest.approx([0, 0], abs=1e-6)
    # As it stands, its overhangs and its flat face on the bed are the ones the report gives.
    faces = overhang_faces(turned, np.eye(3))
    assert turned.area_faces[faces].sum() == pytest.approx(best.overhang_mm2, abs=0.1)
    down = turned.face_normals[:, 2] < -0.999
    on_plate = down & (turned.triangles_center[:, 2] <= BED_TOLERANCE_MM)
    assert turned.area_faces[on_plate].sum() == pytest.approx(best.bed_contact_mm2, rel=0.01)


def test_the_print_file_turns_on_the_bed_when_it_only_fits_that_way() -> None:
    bed = (250.0, 210.0, 220.0)  # a Prusa MK4S
    plate = on_bed(trimesh.creation.box((200, 240, 5)))
    best = analyze(plate, PLA, bed).best
    assert best.height_mm == pytest.approx(5)
    assert turned_for_printing(plate, best, bed).extents == pytest.approx([240, 200, 5])
