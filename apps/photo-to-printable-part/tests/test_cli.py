from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from photo_to_part.cli import main
from photo_to_part.grok import XaiModel
from photo_to_part.params import find_parameters

BRACKET = Path(__file__).parent / "fixtures" / "bracket"
PLATE = """\
from build123d import *

plate_w = 40.0  # measured: given
hole_d = 8.0  # assumed

with BuildPart() as plate:
    Box(plate_w, 20, 5, align=(Align.CENTER, Align.CENTER, Align.MIN))
    Hole(hole_d / 2)
result = plate.part
"""


def test_known_is_required_and_explained(capsys: pytest.CaptureFixture[str]) -> None:
    assert main([str(BRACKET / "photo-1.jpg"), "--replay", str(BRACKET)]) == 2
    err = capsys.readouterr().err
    assert "--known" in err and "no scale" in err


def test_bad_known(capsys: pytest.CaptureFixture[str]) -> None:
    assert main([str(BRACKET / "photo-1.jpg"), "--known", "eight", "--replay", str(BRACKET)]) == 2
    assert "what = number unit" in capsys.readouterr().err


def test_needs_a_key_or_replay(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("XAI_API_KEY", raising=False)
    assert main([str(BRACKET / "photo-1.jpg"), "--known", "hole = 5 mm"]) == 2
    assert "XAI_API_KEY" in capsys.readouterr().err


def test_a_failed_live_run_says_what_it_spent(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import photo_to_part.cli as cli
    from photo_to_part.pipeline import PipelineError

    def paid_then_failed(request: object, model: XaiModel, say: object) -> None:
        model.budget.spent_usd = 0.0263  # the read was billed before the spec was refused
        raise PipelineError("Grok's part spec is unusable: ...")

    monkeypatch.setenv("XAI_API_KEY", "test-key-not-real")
    monkeypatch.setattr(cli, "run", paid_then_failed)
    assert main([str(BRACKET / "photo-1.jpg"), "--known", "hole = 5 mm"]) == 1
    err = capsys.readouterr().err
    assert "spec is unusable" in err and "this run spent $0.0263 before it stopped" in err


def test_unknown_material_is_refused() -> None:
    with pytest.raises(SystemExit):
        main([str(BRACKET / "photo-1.jpg"), "--known", "hole = 5 mm", "--material", "wood"])


def test_rebuild_lists_parameters(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    (tmp_path / "part.py").write_text(PLATE)
    assert main(["rebuild", str(tmp_path / "part.py")]) == 0
    out = capsys.readouterr().out
    assert "plate_w = 40.0  # measured: given" in out and "hole_d = 8.0" in out


def test_rebuild_refuses_unknown_parameter(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    (tmp_path / "part.py").write_text(PLATE)
    assert main(["rebuild", str(tmp_path / "part.py"), "--set", "width=3"]) == 2
    assert "no parameter named width" in capsys.readouterr().err


def test_rebuild_changes_the_number_and_the_files(tmp_path: Path) -> None:
    part = tmp_path / "part.py"
    part.write_text(PLATE)
    assert main(["rebuild", str(part), "--set", "hole_d=10", "--material", "PETG"]) == 0
    assert {p.name: p.value for p in find_parameters(part.read_text())}["hole_d"] == 10.0
    assert "# assumed" in part.read_text()
    for name in ("part.step", "part.stl", "part.3mf", "part-print.stl", "renders/iso.png"):
        assert (tmp_path / name).exists()


def test_rebuild_keeps_part_py_when_the_build_fails(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    part = tmp_path / "part.py"
    part.write_text(PLATE)
    assert main(["rebuild", str(part), "--set", "hole_d=60"]) == 1  # hole wider than the plate
    assert part.read_text() == PLATE


def test_rebuild_updates_report(tmp_path: Path) -> None:
    folder = tmp_path / "bracket"
    folder.mkdir()
    shutil.copy(BRACKET / "photo-1.jpg", folder)
    (folder / "part.py").write_text(PLATE)
    (folder / "report.json").write_text(
        json.dumps(
            minimal := {
                "spec": json.loads((BRACKET / "read.json").read_text())["response"],
                "material": {"name": "PLA"},
                "bed_mm": [220, 220, 250],
                "rounds": [],
                "photos": [],
                "known": [],
                "model": "grok-4.7",
                "seconds": 1.0,
                "final_round": 1,
                "usage": {
                    "total": {
                        "prompt_text_tokens": 0,
                        "prompt_image_tokens": 0,
                        "cached_prompt_tokens": 0,
                        "completion_tokens": 0,
                        "reasoning_tokens": 0,
                        "cost_usd": 0.0,
                        "cost_source": "api",
                        "seconds": 0.0,
                    },
                    "steps": [],
                },
            }
        )
    )
    assert minimal
    assert (
        main(["rebuild", str(folder / "part.py"), "--set", "plate_w=50", "--material", "PETG"]) == 0
    )
    report = json.loads((folder / "report.json").read_text())
    assert report["bed_mm"] == [220, 220, 250] and "part-print.stl" in report["outputs"]
    assert report["material"]["name"] == "PETG"  # the override is saved for the page and next time
    assert report["rebuilds"] == [
        {"set": {"plate_w": 50.0}, "seconds": pytest.approx(report["rebuilds"][0]["seconds"])}
    ]
    assert report["printability"]["printable"] is True
    assert (folder / "report.html").exists()
    # --printer sets the bed and is remembered by the next rebuild.
    again = ["rebuild", str(folder / "part.py"), "--set", "plate_w=52"]
    assert main([*again, "--printer", "bambu-a1"]) == 0
    assert main(again) == 0
    report = json.loads((folder / "report.json").read_text())
    assert report["printer"] == "bambu-a1" and report["bed_mm"] == [256, 256, 256]
    assert main([*again, "--bed", "300x300x300"]) == 0
    report = json.loads((folder / "report.json").read_text())
    assert report["printer"] == "" and report["bed_mm"] == [300, 300, 300]


def test_resume_needs_record(capsys: pytest.CaptureFixture[str]) -> None:
    args = [str(BRACKET / "photo-1.jpg"), "--known", "hole = 5 mm", "--resume"]
    assert main(args) == 2
    assert main([*args, "--replay", str(BRACKET)]) == 2
    assert "--resume goes with --record" in capsys.readouterr().err


def test_resume_reuses_recorded_steps_without_calling_grok(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Every step is already in the record folder, so a resumed run makes no API call.
    def no_call(*args: object, **kwargs: object) -> None:
        raise AssertionError("a recorded step was sent to the API")

    record = tmp_path / "rec"
    shutil.copytree(BRACKET, record)
    monkeypatch.setenv("XAI_API_KEY", "test-key-not-real")
    monkeypatch.setattr(XaiModel, "_call", no_call)
    args = [str(BRACKET / "photo-1.jpg"), "--known", "hole diameter = 5 mm"]
    args += ["--record", str(record), "--resume", "--out", str(tmp_path / "out"), "--name", "b"]
    assert main(args) == 0
    assert (tmp_path / "out" / "b" / "part.stl").exists()
