"""Score one finished run against an object's ground truth.

For each truth feature, the scorer looks for a parameter in the final part.py
whose name matches one of the feature's patterns (in the order given) and
compares its value with the truth. Parameters for edge treatments, fit
allowances and construction helpers (chamfers, fillets, clearances, gaps,
overlaps) are never a feature's dimension, so they are skipped: without that,
``od_chamfer_w`` would stand in for a bearing's width. A value inside the feature's ``band_mm``
counts as exact: an M3 hole drawn at 3.0 (nominal) or 3.4 (clearance) are both
right. A feature with no matching parameter counts as not found.

It also compares the final mesh's bounding box with the truth's, sorted so the
pose doesn't matter. That catches scale errors whatever the parameters are
called; clearances move it by a few tenths of a millimetre.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np

from photo_to_part.params import find_parameters
from photo_to_part.render import load_mesh


@dataclass
class FeatureScore:
    name: str
    truth_mm: float
    parameter: str
    value_mm: float | None
    error_pct: float | None  # None when not found


@dataclass
class Score:
    object: str
    found: int
    features: int
    mean_error_pct: float | None
    max_error_pct: float | None
    bbox_error_pct: float
    printable: bool
    rounds: int
    final_round: int
    cost_usd: float
    cost_source: str
    seconds: float
    details: list[FeatureScore]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Score:
        fields = dict(data)
        fields["details"] = [FeatureScore(**d) for d in data["details"]]
        return cls(**fields)


# Names of parameters that size an edge treatment, a fit allowance or a modelling helper rather
# than the part itself. A name that ends in a diameter (``screw_clearance_d``) is a hole sized
# for clearance, which is a dimension, so it is kept.
NOT_A_DIMENSION = re.compile(
    r"chamfer|fillet|clearance|overlap|cut_over|lead_in|(^|_)gap(_|$)", flags=re.IGNORECASE
)
DIAMETER = re.compile(r"(_d|_dia|_diameter)$", flags=re.IGNORECASE)


def is_dimension(name: str) -> bool:
    return not NOT_A_DIMENSION.search(name) or (
        DIAMETER.search(name) is not None
        and re.search("chamfer|fillet", name, flags=re.IGNORECASE) is None
    )


def match(feature: dict[str, Any], parameters: dict[str, float]) -> tuple[str, float] | None:
    candidates = {k: v for k, v in parameters.items() if is_dimension(k)}
    for pattern in feature["patterns"]:
        for name, value in candidates.items():
            if re.search(pattern, name, flags=re.IGNORECASE):
                return name, value
    return None


def feature_error(feature: dict[str, Any], value: float) -> float:
    low, high = feature.get("band_mm", [feature["truth_mm"], feature["truth_mm"]])
    if low <= value <= high:
        return 0.0
    nearest = low if value < low else high
    return float(abs(value - nearest) / feature["truth_mm"] * 100)


def score_run(truth: dict[str, Any], out_dir: Path, report: dict[str, Any]) -> Score:
    program = (out_dir / "part.py").read_text(encoding="utf-8")
    # Header clearances are parameters too, but they are not dimensions of the part.
    parameters = {p.name: p.value for p in find_parameters(program) if not p.name.isupper()}
    details = []
    for feature in truth["features"]:
        hit = match(feature, parameters)
        if hit is None:
            details.append(FeatureScore(feature["name"], feature["truth_mm"], "", None, None))
            continue
        name, value = hit
        details.append(
            FeatureScore(
                feature["name"],
                feature["truth_mm"],
                name,
                value,
                round(feature_error(feature, value), 2),
            )
        )
    errors = [d.error_pct for d in details if d.error_pct is not None]

    mesh = load_mesh(out_dir / "part.stl")
    extents = np.sort(np.asarray(mesh.extents))
    expected = np.sort(np.asarray(truth["bbox_mm"], dtype=float))
    bbox_error = float((np.abs(extents - expected) / expected).max() * 100)

    usage = report["usage"]["total"]
    return Score(
        object=truth["id"],
        found=len(errors),
        features=len(details),
        mean_error_pct=round(sum(errors) / len(errors), 2) if errors else None,
        max_error_pct=round(max(errors), 2) if errors else None,
        bbox_error_pct=round(bbox_error, 2),
        printable=bool(report["printability"]["printable"]),
        rounds=len(report["rounds"]),
        final_round=int(report["final_round"]),
        cost_usd=round(float(usage["cost_usd"]), 4),
        cost_source=str(usage["cost_source"]),
        seconds=float(report["seconds"]),
        details=details,
    )
