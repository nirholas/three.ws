"""Print materials: fit clearances, minimum walls, densities, and speeds.

Every number the pipeline uses to make a part printable lives in this one
table, so you can check it or tune it for your printer in one place.

- ``hole_clearance_mm`` is added to the diameter of a hole that something must
  pass through (a bolt, a pin, a shaft). FDM printers draw holes slightly small,
  because the plastic is laid on the inside of each curve, so a hole drawn at
  8.0 mm usually prints at about 7.7 to 7.8 mm.
- ``shaft_clearance_mm`` is taken off the diameter of a pin or boss that must
  fit into something else.
- ``slide_clearance_mm`` is the gap per side between two faces that must slide.
- ``min_wall_mm`` is the thinnest wall that still prints solid: two extrusion
  lines of a 0.4 mm nozzle for FDM, more for flexible filament.
- ``density_g_cm3`` and ``flow_mm3_s`` feed the filament and print-time
  estimates in ``printability.py``.

The FDM values are common starting points from slicer defaults and printer
calibration guides, not guarantees. Print one test part and adjust.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class Material:
    name: str
    process: str  # "FDM" or "SLA"
    hole_clearance_mm: float
    shaft_clearance_mm: float
    slide_clearance_mm: float
    min_wall_mm: float
    density_g_cm3: float
    flow_mm3_s: float  # average volumetric rate, travel and slow perimeters included

    def to_dict(self) -> dict[str, float | str]:
        return asdict(self)


MATERIALS: dict[str, Material] = {
    m.name: m
    for m in (
        Material("PLA", "FDM", 0.25, 0.20, 0.20, 0.8, 1.24, 6.0),
        Material("PETG", "FDM", 0.30, 0.25, 0.25, 0.8, 1.27, 5.0),
        Material("ABS", "FDM", 0.30, 0.25, 0.25, 0.8, 1.04, 5.0),
        Material("ASA", "FDM", 0.30, 0.25, 0.25, 0.8, 1.07, 5.0),
        Material("TPU", "FDM", 0.40, 0.30, 0.30, 1.2, 1.21, 2.0),
        Material("NYLON", "FDM", 0.30, 0.25, 0.25, 0.8, 1.14, 4.0),
        Material("RESIN", "SLA", 0.10, 0.10, 0.10, 0.5, 1.15, 10.0),
    )
}

DEFAULT_MATERIAL = "PLA"
# A common 220 x 220 x 250 mm build volume. Pass --bed for your printer.
DEFAULT_BED_MM = (220.0, 220.0, 250.0)


def get_material(name: str) -> Material:
    """Look up a material by name, case-insensitively."""
    key = name.strip().upper()
    if key not in MATERIALS:
        known = ", ".join(MATERIALS)
        raise ValueError(f"Unknown material {name!r}. Choose one of: {known}.")
    return MATERIALS[key]


def clearance_for(material: Material, fit: str) -> float:
    """The diameter (or per-side gap) change for one kind of fit.

    ``hole`` widens a hole, ``shaft`` narrows a pin, ``slide`` opens a gap per
    side, and ``none`` keeps the nominal size.
    """
    if fit == "hole":
        return material.hole_clearance_mm
    if fit == "shaft":
        return material.shaft_clearance_mm
    if fit == "slide":
        return material.slide_clearance_mm
    if fit == "none":
        return 0.0
    raise ValueError(f"Unknown fit {fit!r}; use hole, shaft, slide, or none.")
