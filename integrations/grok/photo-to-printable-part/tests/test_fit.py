"""Fitting the built part to the photos' edges, on drawn photos whose true sizes are known."""

from __future__ import annotations

import math
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import trimesh
from PIL import Image as PILImage

from photo_to_part import prompts
from photo_to_part.fit import STEP, Fit, _build, _model, _stepped, fit
from photo_to_part.grok import Usage
from photo_to_part.materials import DEFAULT_BED_MM, get_material
from photo_to_part.params import find_parameters, parse_known, set_comments, set_parameters
from photo_to_part.pipeline import Request, keep_fitted_sizes, run
from photo_to_part.render import Camera, load_mesh, photo_like
from photo_to_part.sandbox import run_program
from photo_to_part.spec import CadProgram, Mismatch, PartSpec, Review

PETG = get_material("PETG")
HEADER = prompts.header("cap", PETG, "test")
# A round foot with a round post on it, bored from below where no photo can see.
TRUE = {"foot_d": 40.0, "foot_t": 5.0, "post_d": 20.0, "post_h": 16.0, "bore_d": 8.0}
READ = TRUE | {"foot_t": 8.0, "post_h": 21.0, "post_d": 17.5}
BODY = """\
foot_d = 40.0  # measured: given
foot_t = 5.0  # derived: by eye
post_d = 20.0
post_h = 16.0  # derived
bore_d = 8.0  # assumed
result = (
    Pos(0, 0, foot_t / 2) * Cylinder(foot_d / 2, foot_t)
    + Pos(0, 0, foot_t + post_h / 2) * Cylinder(post_d / 2, post_h)
    - Pos(0, 0, 1.5) * Cylinder(bore_d / 2, 3)
)
"""
ANGLES = (30.0, 30.0)


def _photo_of(mesh: trimesh.Trimesh) -> tuple[PILImage.Image, tuple[float, ...]]:
    """A drawn photo, and the box around the part as Grok would give it: a little off."""
    camera = Camera(*ANGLES, perspective=True)
    photo = photo_like(mesh, camera, 768, color=(200, 90, 40))
    pixels = np.asarray(photo).astype(int)
    ys, xs = np.nonzero(pixels[..., 0] - pixels[..., 2] > 70)
    return photo, (xs.min() + 9.0, ys.min() - 7.0, xs.max() - 6.0, ys.max() + 10.0)


@pytest.fixture(scope="module")
def cap() -> tuple[PILImage.Image, tuple[float, ...]]:
    with tempfile.TemporaryDirectory() as folder:
        built = run_program(HEADER + BODY, Path(folder), outputs=("stl",))
        assert built.ok, built.error
        return _photo_of(load_mesh(Path(folder) / "part.stl"))


def _spec(box: tuple[float, ...] | None, read: dict[str, float]) -> PartSpec:
    height = read["foot_t"] + read["post_h"]
    return PartSpec.model_validate(
        {
            "name": "cap",
            "purpose": "",
            "overall_mm": {"x": 40, "y": 40, "z": height},
            "features": [
                {
                    "id": "cap",
                    "kind": "cylinder",
                    "description": "",
                    "position": "",
                    "fit": "none",
                    "mates_with": "",
                    "dimensions": [
                        {
                            "name": name,
                            "value_mm": value,
                            "source": "measured" if name == "foot_d" else "derived",
                            "confidence": 0.7,
                            "basis": "by eye",
                        }
                        for name, value in read.items()
                    ],
                }
            ],
            "symmetry": [],
            "load_axis": "none",
            "load_note": "",
            "stress_axes": [],
            "questions": [],
            "photo_views": [
                {
                    "photo": 1,
                    "azimuth_deg": ANGLES[0] + 8,
                    "elevation_deg": ANGLES[1] - 7,
                    "part_box": box
                    and dict(zip(("left", "top", "right", "bottom"), box, strict=True)),
                }
            ],
        }
    )


def test_misread_sizes_come_back_from_the_photo(
    cap: tuple[PILImage.Image, tuple[float, ...]],
) -> None:
    photo, box = cap
    body = set_parameters(BODY, READ)
    found = fit(HEADER + body, len(HEADER), _spec(box, READ), [photo])
    assert not found.note and found.on_edge > 0.9
    for name in ("foot_t", "post_d", "post_h"):
        assert found.values[name] == pytest.approx(TRUE[name], rel=0.06), name
        assert name in found.settled()
    # What no photo shows is not settled, and the known measurement is not touched.
    assert "bore_d" not in found.settled()
    assert "foot_d" not in found.values
    (view,) = found.views
    assert view.elevation_deg == pytest.approx(ANGLES[1], abs=5)


def test_a_photo_of_something_else_is_refused(
    cap: tuple[PILImage.Image, tuple[float, ...]],
) -> None:
    ring = trimesh.creation.torus(major_radius=20, minor_radius=3)
    photo, box = _photo_of(ring)
    found = fit(HEADER + BODY, len(HEADER), _spec(box, TRUE), [photo])
    assert not found.settled()


def test_a_photo_that_does_not_match_is_left_out_and_named(
    cap: tuple[PILImage.Image, tuple[float, ...]],
) -> None:
    # Live, 2026-12-21: an extrusion's top view matched so well that a side view far off the
    # model's edges was accepted with it, and its length came out 20% short.
    photo, box = cap
    other, other_box = _photo_of(trimesh.creation.box(extents=(60, 9, 25)))
    body = set_parameters(BODY, READ)
    spec = _spec(box, READ)
    second = _spec(other_box, READ).photo_views[0]
    second.photo = 2
    spec.photo_views.append(second)
    found = fit(HEADER + body, len(HEADER), spec, [photo, other])
    assert found.off == [2] and [v.photo for v in found.views] == [1]
    assert found.values["post_h"] == pytest.approx(TRUE["post_h"], rel=0.06)


def test_without_the_whole_part_in_view_nothing_is_fitted() -> None:
    found = fit(HEADER + BODY, len(HEADER), _spec(None, READ), [PILImage.new("RGB", (64, 64))])
    assert found.note == "no photo has the whole part in view"
    assert not found.settled()


def test_a_program_without_the_known_size_is_not_fitted() -> None:
    spec = _spec((0, 0, 60, 60), READ)
    spec.features[0].dimensions[0].name = "other_d"
    found = fit(HEADER + BODY, len(HEADER), spec, [PILImage.new("RGB", (64, 64))])
    assert "no parameter for the known measurement" in found.note


class Scripted:
    """A model that answers read, write and review as told, and nothing else."""

    name = "scripted"

    def __init__(self, spec: PartSpec, body: str, review: Review) -> None:
        self.answers = {
            "read": spec,
            "write": CadProgram(notes="", code=body),
            "review-1": review,
        }
        self.log: list[Any] = []
        self.sent: dict[str, Any] = {}

    def ask(self, step: str, _system: str, parts: Any, _shape: Any, effort: Any = None) -> Any:
        self.sent[step] = parts
        return self.answers[step], Usage()


def _suggest(parameter: str, value: float | None, severity: str = "high") -> Mismatch:
    return Mismatch.model_validate(
        {
            "feature": "post",
            "kind": "wrong_size",
            "severity": severity,
            "description": "",
            "parameter": parameter,
            "suggested_value_mm": value,
        }
    )


def test_the_pipeline_corrects_the_sizes_and_a_review_cannot_undo_it(
    cap: tuple[PILImage.Image, tuple[float, ...]], tmp_path: Path
) -> None:
    photo, box = cap
    path = tmp_path / "cap.png"
    photo.save(path)
    review = Review(summary="", mismatches=[_suggest("post_h", 30.0)])
    model = Scripted(_spec(box, READ), set_parameters(BODY, READ), review)
    request = Request(
        photos=[path], known=[parse_known("foot = 40 mm")], material=PETG, bed=DEFAULT_BED_MM,
        out_root=tmp_path / "out",
    )  # fmt: skip
    result = run(request, model, say=lambda _m: None)
    source = (result.out_dir / "part.py").read_text(encoding="utf-8")
    made = {p.name: p for p in find_parameters(source)}
    assert made["post_h"].value == pytest.approx(16, rel=0.06)
    assert made["post_h"].comment == "fitted to the photos' edges; read as 21.0"
    height = load_mesh(result.out_dir / "part.stl").extents[2]
    assert height == pytest.approx(21, rel=0.05)

    (first,) = result.report["rounds"]
    assert first["fit"]["used"] and first["fit"]["changes"]
    assert first["fit_notes"] == ["the review asked for post_h = 30 mm"] and first["high"] == 0
    # The spec follows, so the reviewer compares with the new sizes and not the old ones.
    dims = {d["name"]: d for d in result.report["spec"]["features"][0]["dimensions"]}
    assert dims["post_h"]["value_mm"] == made["post_h"].value
    assert dims["post_h"]["basis"].startswith(prompts.FITTED)
    assert result.report["spec"]["overall_mm"]["z"] == pytest.approx(height, abs=0.6)
    assert [d["name"] for d in result.report["to_measure"]] == ["bore_d"]
    page = (result.out_dir / "report.html").read_text(encoding="utf-8")
    assert "Fitted to the photos" in page and "Not applied: the review asked for post_h" in page


def test_only_changes_to_fitted_sizes_are_dropped_from_a_review() -> None:
    spec = _spec(None, READ)
    spec.dimensions()[1].basis = f"{prompts.FITTED}' edges, to about 2%"  # foot_t
    asked = [_suggest("foot_t", 3.0), _suggest("foot_t", None), _suggest("post_d", 19.0)]
    notes: list[str] = []
    kept = keep_fitted_sizes(Review(summary="", mismatches=asked), spec, notes)
    assert kept.mismatches == asked[1:]
    assert notes == ["the review asked for foot_t = 3 mm"]


def test_a_fit_that_was_refused_settles_nothing() -> None:
    refused = Fit(values={"a": 1.0}, sigma={"a": 0.01}, note="refused")
    assert not refused.settled() and not refused.doubted({"a": 2.0})


def test_a_reading_far_from_what_the_edges_say_is_doubted_not_replaced() -> None:
    # Live, 2026-12-21: a pin read as 16.6 mm (8 in truth), where the edges said 9.5 +- 19%.
    found = Fit(
        values={"far": 9.5, "near": 8.3, "sure": 9.5},
        sigma={"far": 0.19, "near": 0.1, "sure": 0.01},
    )
    read = {"far": 16.6, "near": 8.0, "sure": 16.6}
    assert found.doubted(read) == {"far"} and found.settled() == {"sure"}


def test_sizes_can_change_a_lot_without_corners_getting_mixed_up() -> None:
    # Two pieces overlap by 0.05 mm, as Grok's programs often do. With corners that close, a
    # big step matched some to their neighbours, and shrinking the part bent it.
    body = """\
a_l = 16.0
b_l = 13.0
lap = 0.05
result = Pos(0, 0, a_l / 2) * Cylinder(2.5, a_l) + (
    Pos(0, 0, a_l + b_l / 2 - lap / 2) * Box(4, 4, b_l + lap)
)
"""
    source = HEADER + body
    now = {"a_l": 16.0, "b_l": 13.0}
    larger = {n: now | {n: v * math.exp(STEP)} for n, v in now.items()}
    built = _build(source, len(HEADER), [now, *larger.values()], 29.0)
    assert built is not None
    steps = {n: _stepped(v, larger[n][n]) for n, v in now.items()}
    model = _model(built[0], dict(zip(larger, built[1:], strict=True)), steps, set(now))
    shrunk = model.at({"a_l": math.log(8 / 16), "b_l": math.log(6 / 13)})
    assert shrunk.extents[2] == pytest.approx(14.0, rel=0.01)
    assert shrunk.volume == pytest.approx(math.pi * 2.5**2 * 8 + 16 * 6, rel=0.03)


def test_comments_are_replaced_and_the_code_is_not() -> None:
    done = set_comments("a = 1.0  # old: x\nb = 2\nresult = a  # keep\n", {"a": "new", "b": "two"})
    assert done == "a = 1.0  # new\nb = 2  # two\nresult = a  # keep\n"


def test_when_no_photo_matches_every_reading_is_to_be_measured(tmp_path: Path) -> None:
    photo, box = _photo_of(trimesh.creation.box(extents=(60, 9, 25)))
    path = tmp_path / "bar.png"
    photo.save(path)
    model = Scripted(
        _spec(box, READ), set_parameters(BODY, READ), Review(summary="", mismatches=[])
    )
    request = Request(
        photos=[path], known=[parse_known("foot = 40 mm")], material=PETG, bed=DEFAULT_BED_MM,
        out_root=tmp_path / "out", rounds=1,
    )  # fmt: skip
    report = run(request, model, say=lambda _m: None).report
    assert not report["rounds"][0]["fit"]["used"]
    assert {d["name"] for d in report["to_measure"]} == set(READ) - {"foot_d"}
    assert "could not be laid over the edges in photo 1" in model.sent["review-1"][-1]
    # The readings themselves stay as they were.
    dims = {d["name"]: d["value_mm"] for d in report["spec"]["features"][0]["dimensions"]}
    assert dims == READ
