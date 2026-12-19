from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from photo_to_part.grok import (
    ASSUMED_REASONING_TOKENS,
    Budget,
    BudgetExceededError,
    Image,
    ReplayModel,
    Usage,
    XaiModel,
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


class _FakeChat:
    """Stands in for ``xai_sdk`` chat: raises the queued errors, then answers."""

    def __init__(self, errors: list[str]) -> None:
        self.errors = errors
        self.calls = 0

    def parse(self, shape: type[Review]) -> tuple[SimpleNamespace, Review]:
        self.calls += 1
        if self.errors:
            raise RuntimeError(self.errors.pop(0))
        record = json.loads((BRACKET / "review-3.json").read_text())
        usage = SimpleNamespace(
            prompt_text_tokens=100,
            prompt_image_tokens=0,
            cached_prompt_text_tokens=0,
            completion_tokens=10,
            reasoning_tokens=0,
        )
        return SimpleNamespace(usage=usage, cost_usd=0.001), shape.model_validate(
            record["response"]
        )


def _fake_client(monkeypatch: pytest.MonkeyPatch, chat: _FakeChat) -> None:
    import xai_sdk

    class Client:
        def __init__(self, timeout: float) -> None:
            self.chat = SimpleNamespace(create=lambda **_: chat)

    monkeypatch.setattr(xai_sdk, "Client", Client)
    monkeypatch.setenv("XAI_API_KEY", "test-key-not-real")
    monkeypatch.setattr("photo_to_part.grok.time.sleep", lambda _s: None)


def test_a_timed_out_call_is_not_retried(monkeypatch: pytest.MonkeyPatch) -> None:
    chat = _FakeChat(["<_InactiveRpcError status = StatusCode.DEADLINE_EXCEEDED>"])
    _fake_client(monkeypatch, chat)
    model = XaiModel(budget=Budget(cap_usd=1.0), timeout_s=5)
    with pytest.raises(RuntimeError, match=r"no answer within 5 s.*may still be billed"):
        model.ask("write", "s", [], Review)
    assert chat.calls == 1


def test_an_unavailable_api_is_retried(monkeypatch: pytest.MonkeyPatch) -> None:
    chat = _FakeChat(["StatusCode.UNAVAILABLE", "StatusCode.UNAVAILABLE"])
    _fake_client(monkeypatch, chat)
    model = XaiModel(budget=Budget(cap_usd=1.0))
    _review, usage = model.ask("review-1", "s", [], Review)
    assert chat.calls == 3 and usage.cost_usd == 0.001 and model.budget.spent_usd == 0.001


def test_three_unavailable_answers_give_up(monkeypatch: pytest.MonkeyPatch) -> None:
    chat = _FakeChat(["StatusCode.UNAVAILABLE"] * 3)
    _fake_client(monkeypatch, chat)
    with pytest.raises(RuntimeError, match="unavailable 3 times"):
        XaiModel(budget=Budget(cap_usd=1.0)).ask("read", "s", [], Review)
    assert chat.calls == 3
