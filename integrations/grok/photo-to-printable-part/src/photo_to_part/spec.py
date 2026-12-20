"""The shapes of what Grok returns, as Pydantic models.

``xai_sdk``'s ``chat.parse(Model)`` sends each model's JSON schema as the
response format, so Grok's reply always parses into one of these. The schemas
avoid numeric bounds and string patterns, so they stay within what structured
output accepts; ``check()`` methods enforce the rest after parsing.
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field

Source = Literal["measured", "derived", "assumed"]
Fit = Literal["none", "hole", "shaft", "slide"]
FeatureKind = Literal[
    "plate", "block", "boss", "cylinder", "hole", "slot", "pocket", "rib",
    "fillet", "chamfer", "thread", "lip", "tab", "other",
]  # fmt: skip
Axis = Literal["x", "y", "z", "none"]

PARAMETER_NAME = re.compile(r"^[a-z][a-z0-9_]{0,39}$")


class Dimension(BaseModel):
    name: str = Field(description="snake_case parameter name the CAD program will use, like hole_d")
    value_mm: float = Field(
        description="the size in millimetres, or for a position the coordinate, which may be "
        "zero or negative"
    )
    source: Source = Field(
        description="measured: given by the person; derived: scaled from a measured size in the "
        "photo; assumed: a standard or typical value"
    )
    confidence: float = Field(description="0 to 1: how sure you are of this value")
    basis: str = Field(
        description="how you got it, e.g. 'given', '2.1 x the 8 mm hole', 'ISO 4032'"
    )


class Feature(BaseModel):
    id: str = Field(description="short snake_case name, like mounting_hole")
    kind: FeatureKind
    description: str
    dimensions: list[Dimension]
    position: str = Field(description="where it is, in the part's coordinates")
    fit: Fit = Field(
        description="hole: something passes through it; shaft: it fits into something; "
        "slide: it slides against something; none: nothing mates with it"
    )
    mates_with: str = Field(description="what it mates with, or empty")


class PhotoView(BaseModel):
    photo: int = Field(description="1-based index of the photo")
    azimuth_deg: float = Field(description="0 = seen from the front (-Y), 90 = from the right (+X)")
    elevation_deg: float = Field(description="0 = level, 90 = from straight above")


class Size(BaseModel):
    x: float
    y: float
    z: float


class PartSpec(BaseModel):
    name: str = Field(description="2 to 4 words naming the part")
    purpose: str
    overall_mm: Size = Field(description="bounding box: x width, y depth, z height, in mm")
    features: list[Feature]
    symmetry: list[str] = Field(description="planes or axes of symmetry, e.g. 'mirror across X=0'")
    load_axis: Axis = Field(description="the main direction the part is loaded in use, if any")
    load_note: str
    stress_axes: list[Axis] = Field(
        description="the part's axes along which its material is stretched or bent in use; a "
        "shelf bracket's base and upright bend along y and z. Empty if nothing is loaded much."
    )
    photo_views: list[PhotoView]
    questions: list[str] = Field(
        description="what you are unsure about, as questions for the person"
    )

    def dimensions(self) -> list[Dimension]:
        return [d for f in self.features for d in f.dimensions]

    def check(self) -> list[str]:
        """Problems a parsed spec can still have. Empty when it is usable."""
        problems = []
        if not self.features:
            problems.append("the spec has no features")
        seen: dict[str, float] = {}
        for dim in self.dimensions():
            if not PARAMETER_NAME.match(dim.name):
                problems.append(f"dimension name {dim.name!r} is not snake_case")
            # A name listed under two features with the same value is one shared parameter
            # (both flanges' plate_t, both holes' hole_d: grok-4.20 writes specs this way).
            # Only different values under one name conflict, since the program has one variable.
            if dim.name in seen and seen[dim.name] != dim.value_mm:
                problems.append(
                    f"dimension name {dim.name!r} is used twice, with different values "
                    f"({seen[dim.name]:g} and {dim.value_mm:g} mm)"
                )
            seen.setdefault(dim.name, dim.value_mm)
            # Positions are dimensions too (brace_shelf_y = -20 on a live gusset-bracket read,
            # 2026-12-20), so zero and negative values are allowed. A size that comes out
            # negative fails the build and goes to the fix step like any other build error.
            if not -2000 < dim.value_mm < 2000:
                problems.append(f"{dim.name} = {dim.value_mm} mm is out of range")
            if not 0 <= dim.confidence <= 1:
                problems.append(f"{dim.name} confidence {dim.confidence} is not between 0 and 1")
        for size in (self.overall_mm.x, self.overall_mm.y, self.overall_mm.z):
            if not 0 < size < 2000:
                problems.append(f"overall size {size} mm is out of range")
        return problems


class CadProgram(BaseModel):
    notes: str = Field(description="one or two sentences on how the part is built")
    code: str = Field(description="the program body: parameters first, then the model, then result")


class Revision(BaseModel):
    changes: list[str] = Field(description="each change you make, in a few words, before the code")
    code: str = Field(description="the full corrected program body")


Kind = Literal["missing", "extra", "wrong_size", "wrong_position"]
Severity = Literal["high", "medium", "low"]


class Mismatch(BaseModel):
    feature: str
    kind: Kind
    severity: Severity = Field(
        description="high: the part would not fit or work; medium: visibly off; low: cosmetic"
    )
    description: str
    parameter: str = Field(description="the parameter to change, or empty if the code must change")
    suggested_value_mm: float | None = Field(
        description="the new value for that parameter, or null"
    )


class Review(BaseModel):
    summary: str
    mismatches: list[Mismatch]

    def high(self) -> list[Mismatch]:
        return [m for m in self.mismatches if m.severity == "high"]
