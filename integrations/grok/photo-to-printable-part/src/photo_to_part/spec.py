"""The shapes of what Grok returns, as Pydantic models.

``xai_sdk``'s ``chat.parse(Model)`` sends each model's JSON schema as the
response format, so Grok's reply always parses into one of these. The schemas
avoid numeric bounds and string patterns, so they stay within what structured
output accepts; ``check()`` methods enforce the rest after parsing.
"""

from __future__ import annotations

import math
import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

Source = Literal["measured", "derived", "assumed"]
Visibility = Literal["across", "foreshortened", "hidden", "unstated"]
Fit = Literal["none", "hole", "shaft", "slide"]
FeatureKind = Literal[
    "plate", "block", "boss", "cylinder", "hole", "slot", "pocket", "rib",
    "fillet", "chamfer", "thread", "lip", "tab", "other",
]  # fmt: skip
Axis = Literal["x", "y", "z", "none"]

# The most confidence a size that was not measured in a photo can carry. A standard's value is a
# good guess, but real parts differ from it (the 6304 in eval/ measures 18 x 17 mm, not 20 x 15).
ASSUMED_CONFIDENCE_CAP = 0.5

PARAMETER_NAME = re.compile(r"^[a-z][a-z0-9_]{0,39}$")


def _all_required(schema: dict[str, Any]) -> None:
    """Ask Grok for every field, though older recorded answers may lack the newer ones."""
    schema["required"] = list(schema["properties"])


class PixelSpan(BaseModel):
    """Where a size was measured: the two ends of it in one photo, in that photo's pixels."""

    photo: int = Field(description="1-based index of the photo")
    x1: float
    y1: float
    x2: float
    y2: float

    def length(self) -> float:
        return math.hypot(self.x2 - self.x1, self.y2 - self.y1)


class Dimension(BaseModel):
    model_config = ConfigDict(json_schema_extra=_all_required)

    name: str = Field(description="snake_case parameter name the CAD program will use, like hole_d")
    visibility: Visibility = Field(
        default="unstated",
        description="how the photos show this size: across: at full length in some photo, square "
        "to the camera; foreshortened: only at a slant; hidden: its two ends are not both visible "
        "in any photo",
    )
    span: PixelSpan | None = Field(
        default=None,
        description="the two ends of this size in the photo that shows it best, in pixels from "
        "that photo's top-left corner; null when hidden or when it is a position",
    )
    basis: str = Field(
        description="how you got it, e.g. 'given', '310 px against 620 px for the 40 mm width, "
        "photo 2', 'ISO 4032'"
    )
    source: Source = Field(
        description="measured: given by the person; derived: scaled from a measured size in the "
        "photo; assumed: a standard or typical value, or a guess at a hidden size"
    )
    confidence: float = Field(description="0 to 1: how sure you are of this value")
    value_mm: float = Field(
        description="the size in millimetres, or for a position the coordinate, which may be "
        "zero or negative"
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


class PixelBox(BaseModel):
    """A box in one photo, in that photo's pixels from its top-left corner."""

    left: float
    top: float
    right: float
    bottom: float


class PhotoView(BaseModel):
    model_config = ConfigDict(json_schema_extra=_all_required)

    photo: int = Field(description="1-based index of the photo")
    part_box: PixelBox | None = Field(
        default=None,
        description="the tightest box around the whole part in this photo, without its shadow; "
        "null if part of it is cut off or covered",
    )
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

    def settle(self) -> None:
        """Make the labels honest whatever the answer said: a hidden size is an assumption, and
        an assumption never carries more than ``ASSUMED_CONFIDENCE_CAP``."""
        for dim in self.dimensions():
            if dim.visibility == "hidden" and dim.source == "derived":
                dim.source = "assumed"
            if dim.source == "assumed":
                dim.confidence = min(dim.confidence, ASSUMED_CONFIDENCE_CAP)

    def to_measure(self) -> list[Dimension]:
        """The sizes to check with calipers before printing: assumed ones, and shaky readings."""
        unsure = {
            d.name: d
            for d in self.dimensions()
            if d.source == "assumed" or (d.source == "derived" and d.confidence < 0.5)
        }
        return list(unsure.values())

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
