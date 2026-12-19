from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from photo_to_part.grok import (
    ASSUMED_REASONING_TOKENS,
    Budget,
    BudgetExceededError,
    Image,
    ReplayModel,
    Usage,
    estimate_cost,
    estimate_image_tokens,
)
from photo_to_part.spec import PartSpec, Review

BRACKET = Path(__file__).parent / "fixtures" / "bracket"


def test_image_token_rule() -> None:
    assert estimate_image_tokens(448, 448) == 2 * 256
    assert estimate_image_tokens(1024, 768) == (3 * 2 + 1) * 256
    assert estimate_image_tokens(4000, 4000) == 7 * 256  # capped at 6 tiles


def test_cost_estimate_uses_the_price_table() -> None:
    usage = Usage(prompt_text_tokens=1_000_000, completion_tokens=500_000, reasoning_tokens=500_000)
    assert estimate_cost(usage, "grok-4.7") == pytest.approx(2.0 + 6.0)
    cached = Usage(prompt_text_tokens=1_000_000, cached_prompt_tokens=1_000_000)
    assert estimate_cost(cached, "grok-4.7") == pytest.approx(0.5)


def test_usage_add_marks_estimates() -> None:
    total = Usage()
    total.add(Usage(prompt_text_tokens=10, cost_usd=0.1))
    total.add(Usage(prompt_text_tokens=5, cost_usd=0.2, cost_source="estimate"))
    assert total.prompt_text_tokens == 15
    assert total.cost_usd == pytest.approx(0.3)
    assert total.cost_source == "estimate"


def test_budget_stops_before_the_call() -> None:
    budget = Budget(cap_usd=1.0)
    budget.check()
    budget.spent_usd = 1.0
    with pytest.raises(BudgetExceededError):
        budget.check()


def test_replay_parses_and_estimates(tmp_path: Path) -> None:
    model = ReplayModel(BRACKET)
    jpeg = (BRACKET / "photo-1.jpg").read_bytes()
    spec, usage = model.ask("read", "system", [Image(jpeg, "Photo 1:"), "go"], PartSpec)
    assert spec.name == "Shelf bracket"
    assert usage.prompt_image_tokens == estimate_image_tokens(768, 768)
    assert usage.reasoning_tokens == ASSUMED_REASONING_TOKENS["high"]
    assert usage.cost_source == "estimate" and usage.cost_usd > 0
    assert [e.step for e in model.log] == ["read"]


def test_replay_keeps_live_usage(tmp_path: Path) -> None:
    record = json.loads((BRACKET / "review-3.json").read_text())
    record["origin"] = "live"
    record["usage"] = {
        "prompt_text_tokens": 100,
        "prompt_image_tokens": 2000,
        "completion_tokens": 50,
        "cost_usd": 0.0123,
    }
    (tmp_path / "review-1.json").write_text(json.dumps(record))
    _review, usage = ReplayModel(tmp_path).ask("review-1", "s", [], Review)
    assert usage.cost_usd == 0.0123 and usage.cost_source == "api"


def test_replay_rejects_a_fixture_of_the_wrong_shape(tmp_path: Path) -> None:
    (tmp_path / "read.json").write_text(
        json.dumps({"response": {"summary": "x", "mismatches": []}})
    )
    with pytest.raises(ValidationError):
        ReplayModel(tmp_path).ask("read", "s", [], PartSpec)
