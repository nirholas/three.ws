"""A run that stops part-way: what it keeps, what it says, and how it goes on."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import pytest

from photo_to_part import cli
from photo_to_part.grok import Budget, BudgetExceededError, ReplayModel, XaiModel
from photo_to_part.materials import DEFAULT_BED_MM, get_material
from photo_to_part.params import parse_known
from photo_to_part.pipeline import ANSWERS, Request, run

FIXTURES = Path(__file__).parent / "fixtures" / "bracket"
sys.path.insert(0, str(Path(__file__).parent.parent / "eval"))


class PaidModel(XaiModel):
    """A live model whose calls cost $0.10 each and answer from the fixtures."""

    asked: list[str]

    def _call(self, step: str, system: str, parts: Any, shape: Any, effort: Any) -> Any:
        self.budget.check()
        self.asked = [*getattr(self, "asked", []), step]
        parsed, usage = ReplayModel(FIXTURES).ask(step, system, parts, shape, effort)
        usage.cost_usd, usage.cost_source = 0.10, "api"
        self.budget.spent_usd += usage.cost_usd
        return parsed, usage


def _request(out: Path) -> Request:
    return Request(
        photos=[FIXTURES / "photo-1.jpg"],
        known=[parse_known("hole diameter = 5 mm")],
        material=get_material("PLA"),
        bed=DEFAULT_BED_MM,
        out_root=out,
    )


def test_a_part_already_built_is_finished_when_the_money_runs_out(tmp_path: Path) -> None:
    # read, write and one fix are paid for; the first review would be over the cap.
    model = PaidModel(budget=Budget(cap_usd=0.25))
    result = run(_request(tmp_path), model, say=lambda _m: None)
    assert model.asked == ["read", "write", "fix-1-1"]
    assert "stopping before the next call" in result.report["stopped"]
    assert result.report["usage"]["total"]["cost_usd"] == pytest.approx(0.30)
    assert result.report["final_round"] == 1 and result.report["rounds"][0]["review"] is None
    for name in ("part.py", "part.step", "part.stl", "part.3mf"):
        assert (result.out_dir / name).stat().st_size > 0
    html = (result.out_dir / "report.html").read_text(encoding="utf-8")
    assert "stopped before it was finished" in html and "no review has compared it" in html
    saved = sorted(p.stem for p in (result.out_dir / ANSWERS).glob("*.json"))
    assert saved == ["fix-1-1", "read", "write"]


def test_a_run_stopped_before_anything_is_built_keeps_its_answers(tmp_path: Path) -> None:
    model = PaidModel(budget=Budget(cap_usd=0.05))
    with pytest.raises(BudgetExceededError):
        run(_request(tmp_path), model, say=lambda _m: None)
    (report,) = tmp_path.glob("*/report.json")
    assert json.loads(report.read_text())["usage"]["total"]["cost_usd"] == pytest.approx(0.10)
    assert [p.name for p in (report.parent / ANSWERS).iterdir()] == ["read.json"]


def test_the_cli_says_why_what_it_cost_and_how_to_go_on(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(cli, "XaiModel", PaidModel)
    monkeypatch.setenv("XAI_API_KEY", "not-a-key")
    command = [str(FIXTURES / "photo-1.jpg"), "--known", "hole diameter = 5 mm"]
    out = ["--out", str(tmp_path / "out")]
    assert cli.main([*command, *out, "--max-usd", "0.05"]) == 1
    said = capsys.readouterr().err
    assert "spent $0.1000 of the $0.05 cap; stopping before the next call" in said
    assert "this run spent $0.1000" in said
    (answers,) = (tmp_path / "out").glob(f"*/{ANSWERS}")
    assert f"--record '{answers}' --resume" in said

    # The advice works: the read is not paid for again, and the cap counts only new calls.
    assert (
        cli.main([*command, *out, "--max-usd", "0.15", "--record", str(answers), "--resume"]) == 1
    )
    said = capsys.readouterr().err
    assert "Stopped before it was finished" in said and "report.html" in said
    assert "API-reported cost $0.3000" in said  # the part's whole cost, the first read included
    assert (answers / "fix-1-1.json").exists()


def test_the_test_set_never_scores_an_unfinished_part(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import run as eval_run

    truth = {"id": "x", "known": ["hole diameter = 5 mm"], "features": [], "bbox_mm": [1, 1, 1]}
    photos = tmp_path / "x" / "photos"
    photos.mkdir(parents=True)
    (photos / "photo-1.jpg").write_bytes((FIXTURES / "photo-1.jpg").read_bytes())
    (tmp_path / "x" / "truth.json").write_text(json.dumps(truth))
    monkeypatch.setattr(eval_run, "XaiModel", PaidModel)
    outcome = eval_run.run_object(
        tmp_path / "x", True, FIXTURES, "grok-4.7", 0.25, "s", tmp_path / "o",
        recordings=tmp_path / "r",
    )  # fmt: skip
    assert outcome["score"] is None and "--resume s" in outcome["error"]
    assert outcome["spent"] == pytest.approx(0.30)
