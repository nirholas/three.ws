from __future__ import annotations

import pytest

from photo_to_part.materials import MATERIALS, clearance_for, get_material


def test_fdm_hole_clearances_are_in_the_usual_range() -> None:
    for material in MATERIALS.values():
        if material.process == "FDM" and material.name != "TPU":
            assert 0.2 <= material.hole_clearance_mm <= 0.3, material.name


def test_resin_is_tighter_than_fdm() -> None:
    resin = get_material("resin")
    assert all(
        resin.hole_clearance_mm < m.hole_clearance_mm
        for m in MATERIALS.values()
        if m.process == "FDM"
    )


def test_flexible_filament_needs_more_room_and_thicker_walls() -> None:
    tpu, pla = get_material("TPU"), get_material("PLA")
    assert tpu.hole_clearance_mm > pla.hole_clearance_mm
    assert tpu.min_wall_mm > pla.min_wall_mm


def test_fdm_walls_are_at_least_two_lines_of_a_04_nozzle() -> None:
    for material in MATERIALS.values():
        if material.process == "FDM":
            assert material.min_wall_mm >= 0.8


def test_densities_are_plausible() -> None:
    for material in MATERIALS.values():
        assert 1.0 <= material.density_g_cm3 <= 1.3


def test_clearance_for_each_fit() -> None:
    pla = get_material("pla")
    assert clearance_for(pla, "hole") == 0.25
    assert clearance_for(pla, "shaft") == 0.20
    assert clearance_for(pla, "slide") == 0.20
    assert clearance_for(pla, "none") == 0.0
    with pytest.raises(ValueError):
        clearance_for(pla, "press")


def test_unknown_material() -> None:
    with pytest.raises(ValueError, match="Choose one of"):
        get_material("unobtainium")
