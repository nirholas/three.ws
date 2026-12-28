"""The whole pipeline against recorded answers: no key, no network, no spend."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest
import trimesh

from photo_to_part.grok import ReplayModel
from photo_to_part.materials import DEFAULT_BED_MM, get_material
from photo_to_part.params import find_parameters, parse_known
from photo_to_part.pipeline import OUTPUTS, PipelineError, Request, Result, _output_dir, run
from photo_to_part.prompts import header

FIXTURES = Path(__file__).parent / "fixtures" / "bracket"
GOLDEN = Path(__file__).parent / "golden" / "bracket.json"


def bracket_request(out: Path, rounds: int = 3) -> Request:
    return Request(
        photos=[FIXTURES / "photo-1.jpg"],
        known=[parse_known("hole diameter = 5 mm")],
        material=get_material("PLA"),
        bed=DEFAULT_BED_MM,
        purpose="shelf bracket",
        rounds=rounds,
        out_root=out,
    )


@pytest.fixture(scope="module")
def bracket(tmp_path_factory: pytest.TempPathFactory) -> Result:
    out = tmp_path_factory.mktemp("runs")
    return run(bracket_request(out), ReplayModel(FIXTURES), say=lambda _m: None)


def test_every_step_runs_in_order(bracket: Result) -> None:
    steps = [s["step"] for s in bracket.report["usage"]["steps"]]
    assert steps == ["read", "write", "fix-1-1", "review-1", "review-2", "revise-2", "review-3"]


def test_rounds_take_the_expected_paths(bracket: Result) -> None:
    rounds = bracket.report["rounds"]
    assert [r["number"] for r in rounds] == [1, 2, 3]
    first, second, third = rounds
    assert first["fixes"] == 1 and first["high"] == 1
    assert first["next_step"] == "parameters (no model call)"
    assert first["changes"] == ["upright_h 20.0 -> 30.0 mm"]
    assert second["next_step"] == "model revision"
    assert third["high"] == 0 and third["next_step"].startswith("stop: no high")
    assert bracket.report["final_round"] == 3


def test_outputs_exist(bracket: Result) -> None:
    out = bracket.out_dir
    for name in (*OUTPUTS, "report.json", "report.html"):
        assert (out / name).stat().st_size > 0, name
    assert set(bracket.report["outputs"]) == set(OUTPUTS)
    for view in ("front", "right", "top", "iso"):
        assert (out / "renders" / f"{view}.png").exists()
    for number in (1, 2, 3):
        assert (out / "rounds" / str(number) / "sheet.png").exists()
        assert (out / "rounds" / str(number) / "view-photo-1.png").exists()
        assert not (
            out / "rounds" / str(number) / "part.step"
        ).exists()  # only the final STEP is kept
    assert (out / "photos" / "photo-1.jpg").exists()


def test_part_py_is_parametric_with_the_clearance_table(bracket: Result) -> None:
    program = (bracket.out_dir / "part.py").read_text()
    params = {p.name: p.value for p in find_parameters(program)}
    assert params["upright_h"] == 30.0
    assert params["HOLE_CLEARANCE"] == 0.25  # PLA, from materials.py
    assert {"SHAFT_CLEARANCE", "SLIDE_CLEARANCE", "gusset_t"} <= set(params)
    assert "from build123d import *" in program


def test_report_json(bracket: Result) -> None:
    report = json.loads((bracket.out_dir / "report.json").read_text())
    assert report["ok"] and report["replayed_from_fixtures"]
    assert report["usage"]["total"]["cost_source"] == "estimate"
    assert report["usage"]["total"]["cost_usd"] > 0
    assert report["printability"]["printable"] is True
    assert report["material"]["name"] == "PLA"


def test_report_html_is_self_contained(bracket: Result) -> None:
    html = (bracket.out_dir / "report.html").read_text()
    assert html.count("data:image/") >= 10
    assert "<script" not in html
    assert "http://" not in html and 'src="https' not in html
    assert "<code>part-print.stl</code> is already turned this way" in html
    assert "Every round" in html and "Printability" in html and "Parameters" in html


def test_print_stl_is_the_part_in_the_suggested_pose(bracket: Result) -> None:
    part = trimesh.load_mesh(bracket.out_dir / "part.stl")
    turned = trimesh.load_mesh(bracket.out_dir / "part-print.stl")
    assert turned.is_watertight
    assert turned.volume == pytest.approx(part.volume, rel=1e-4)
    best = bracket.report["printability"]["best"]
    assert list(turned.extents) == pytest.approx(best["size_mm"], abs=0.02)
    assert turned.bounds[0][2] == pytest.approx(0, abs=1e-4)


def test_golden_step_and_stl(bracket: Result) -> None:
    golden = json.loads(GOLDEN.read_text())
    mesh = trimesh.load_mesh(bracket.out_dir / "part.stl")
    assert mesh.is_watertight
    assert mesh.volume == pytest.approx(golden["volume_mm3"], rel=0.005)
    assert list(mesh.bounds[0]) == pytest.approx(golden["bbox_min"], abs=0.05)
    assert list(mesh.bounds[1]) == pytest.approx(golden["bbox_max"], abs=0.05)
    meta = bracket.report["rounds"][-1]
    assert meta["built"]
    step = (bracket.out_dir / "part.step").read_text(errors="replace")
    assert step.startswith("ISO-10303-21;")
    assert step.count("ADVANCED_FACE") == golden["step_faces"]
    # The STEP is the exact B-rep: read it back and check its volume and bounding box too.
    from build123d import import_step

    solid = import_step(str(bracket.out_dir / "part.step"))
    assert solid.volume == pytest.approx(golden["volume_mm3"], rel=0.001)
    box = solid.bounding_box()
    low, high = [box.min.X, box.min.Y, box.min.Z], [box.max.X, box.max.Y, box.max.Z]
    assert low == pytest.approx(golden["bbox_min"], abs=0.01)
    assert high == pytest.approx(golden["bbox_max"], abs=0.01)


def test_report_records_isolation_and_final_photo_views(bracket: Result) -> None:
    report = bracket.report
    assert report["network_isolation"] in ("unshare", "sandbox-exec", "none")
    assert report["photo_renders"] == {"photo-1": "renders/view-photo-1.png"}
    assert (bracket.out_dir / "renders" / "view-photo-1.png").is_file()


def test_round_cap_stops_the_loop(tmp_path: Path) -> None:
    result = run(bracket_request(tmp_path, rounds=1), ReplayModel(FIXTURES), say=lambda _m: None)
    rounds = result.report["rounds"]
    assert len(rounds) == 1
    assert rounds[0]["next_step"] == "stop: reached the round cap (1)"


def test_known_measurement_is_required(tmp_path: Path) -> None:
    request = bracket_request(tmp_path)
    request.known = []
    with pytest.raises(PipelineError, match="no scale"):
        run(request, ReplayModel(FIXTURES), say=lambda _m: None)


def test_a_part_that_never_builds_fails_cleanly(tmp_path: Path) -> None:
    fixtures = tmp_path / "fixtures"
    fixtures.mkdir()
    shutil.copy(FIXTURES / "read.json", fixtures)
    broken = json.loads((FIXTURES / "write.json").read_text())
    for step in ("write", "fix-1-1", "fix-1-2"):
        (fixtures / f"{step}.json").write_text(json.dumps(broken | {"step": step}))
    with pytest.raises(PipelineError, match="no round built"):
        run(bracket_request(tmp_path / "out"), ReplayModel(fixtures), say=lambda _m: None)
    (report_path,) = (tmp_path / "out").glob("*/report.json")
    report = json.loads(report_path.read_text())
    assert report["ok"] is False
    assert report["rounds"][0]["fixes"] == 2


def test_missing_fixture_names_the_step(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="'read'"):
        run(bracket_request(tmp_path), ReplayModel(tmp_path), say=lambda _m: None)


@pytest.mark.parametrize("name", ["../../etc", "/etc/passwd", "..", "a/b/../../c", "~root"])
def test_output_names_stay_inside_the_root(tmp_path: Path, name: str) -> None:
    folder = _output_dir(tmp_path, name)
    assert folder.parent == tmp_path.resolve()
    assert "/" not in folder.name and ".." not in folder.name


def test_output_names_do_not_overwrite(tmp_path: Path) -> None:
    first = _output_dir(tmp_path, "bracket")
    second = _output_dir(tmp_path, "bracket")
    assert first != second and second.name == "bracket-2"


def test_a_build_error_is_renumbered_to_the_body_grok_wrote() -> None:
    # Live grok-4.20-0309-reasoning, 2026-12-19: "part.py line 39" was body line 25 (a 14-line
    # header), and the fix prompt showed only the body, so Grok looked at the wrong line.
    from photo_to_part.pipeline import error_in_body

    head = header("bracket", get_material("PLA"), "grok-4.7")
    body = "a = 1.0\nb = Plane(origin=Pos(1, 0, 0))\nresult = b\n"
    line = head.count("\n") + 2
    message = f"part.py line {line}: TypeError: Expected floats"
    assert error_in_body(message, head, body) == (
        "line 2: TypeError: Expected floats\nLine 2 of the body is: b = Plane(origin=Pos(1, 0, 0))"
    )
    # A line in the header (or no line at all) is left as it was.
    assert error_in_body("part.py line 3: boom", head, body) == "part.py line 3: boom"
    assert error_in_body("killed: out of memory", head, body) == "killed: out of memory"
