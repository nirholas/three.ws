"""Typical glTF material factors and prompt words for a few kinds of surface."""

from __future__ import annotations

from typing import NamedTuple, Optional


class Material(NamedTuple):
    metallic: float
    roughness: float
    prompt: str


MATERIALS = {
    "person": Material(0.0, 0.52, "realistic human skin texture, subtle pores, soft even lighting"),
    "metal": Material(0.9, 0.35, "brushed metal, subtle micro-scratches, realistic metallic reflections"),
    "wood": Material(0.0, 0.72, "natural wood grain, matte varnish, realistic wood texture"),
    "fabric": Material(0.0, 0.88, "woven fabric texture, soft matte cloth, visible weave"),
    "plastic": Material(0.0, 0.35, "smooth injection-molded plastic, slight glossy sheen"),
    "glass": Material(0.0, 0.05, "clear glass, subtle reflections, glossy transparent surface"),
}
DEFAULT = Material(0.0, 0.8, "")


def material(name: Optional[str]) -> Material:
    return MATERIALS[name] if name else DEFAULT
