from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from photo_to_part.grok import (
    ASSUMED_REASONING_TOKENS,
    DEFAULT_MODEL,
    ApiError,
    Budget,
    BudgetExceededError,
    CallTimedOutError,
    Image,
    RecordingModel,
    ReplayModel,
    ResumingModel,
    Usage,
    XaiModel,
    cutoff_cost_bound,
    estimate_cost,
    estimate_image_tokens,
    price,
    takes_reasoning_effort,
    written_by_grok,
)
from photo_to_part.materials import get_material
from photo_to_part.prompts import header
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


def test_replay_adds_up_the_time_of_live_recordings(tmp_path: Path) -> None:
    for step, seconds in (("review-1", 600.0), ("review-2", 45.5)):
        record = json.loads((BRACKET / "review-3.json").read_text())
        record["origin"] = "live"
        record["usage"] = {"cost_usd": 0.01, "seconds": seconds}
        (tmp_path / f"{step}.json").write_text(json.dumps(record))
    live = ReplayModel(tmp_path)
    _review, usage = live.ask("review-1", "s", [], Review)
    live.ask("review-2", "s", [], Review)
    assert usage.seconds == 0.0 and live.recorded_seconds == 645.5
    authored = ReplayModel(BRACKET)
    authored.ask("review-3", "s", [], Review)
    assert authored.recorded_seconds == 0.0


def test_replay_rejects_a_fixture_of_the_wrong_shape(tmp_path: Path) -> None:
    (tmp_path / "read.json").write_text(
        json.dumps({"response": {"summary": "x", "mismatches": []}})
    )
    with pytest.raises(ValidationError):
        ReplayModel(tmp_path).ask("read", "s", [], PartSpec)


class _FakeChat:
    """Stands in for ``xai_sdk`` chat: raises the queued errors, then answers."""

    def __init__(self, errors: list[str | Exception], content: str | None = None) -> None:
        self.errors = errors
        self.calls = 0
        self.efforts: list[str | None] = []
        self.content = content

    def sample(self) -> SimpleNamespace:
        self.calls += 1
        if self.errors:
            error = self.errors.pop(0)
            raise error if isinstance(error, Exception) else RuntimeError(error)
        record = json.loads((BRACKET / "review-3.json").read_text())
        usage = SimpleNamespace(
            prompt_text_tokens=100,
            prompt_image_tokens=0,
            cached_prompt_text_tokens=0,
            completion_tokens=10,
            reasoning_tokens=0,
        )
        content = self.content if self.content is not None else json.dumps(record["response"])
        return SimpleNamespace(usage=usage, cost_usd=0.001, content=content)


def _fake_client(monkeypatch: pytest.MonkeyPatch, chat: _FakeChat) -> None:
    import xai_sdk

    class Client:
        def __init__(self, timeout: float) -> None:
            def create(**kwargs: object) -> _FakeChat:
                effort = kwargs.get("reasoning_effort")
                chat.efforts.append(None if effort is None else str(effort))
                assert kwargs["response_format"] is not None
                return chat

            self.chat = SimpleNamespace(create=create)

    monkeypatch.setattr(xai_sdk, "Client", Client)
    monkeypatch.setenv("XAI_API_KEY", "test-key-not-real")
    monkeypatch.setattr("photo_to_part.grok.time.sleep", lambda _s: None)


def test_a_timed_out_call_is_not_retried(monkeypatch: pytest.MonkeyPatch) -> None:
    chat = _FakeChat(["<_InactiveRpcError status = StatusCode.DEADLINE_EXCEEDED>"])
    _fake_client(monkeypatch, chat)
    model = XaiModel(budget=Budget(cap_usd=1.0), timeout_s=5, fall_back=False)
    with pytest.raises(CallTimedOutError, match=r"no answer within 5 s.*may still be billed"):
        model.ask("write", "s", [], Review)
    assert chat.calls == 1
    # 5 s at 50 output tokens/s at $6/M, counted against the budget.
    assert model.budget.spent_usd == pytest.approx(cutoff_cost_bound(5, DEFAULT_MODEL))
    assert cutoff_cost_bound(5, DEFAULT_MODEL) == pytest.approx(0.0015)


def test_a_high_effort_timeout_falls_back_to_medium_once(monkeypatch: pytest.MonkeyPatch) -> None:
    chat = _FakeChat(["StatusCode.DEADLINE_EXCEEDED"])
    _fake_client(monkeypatch, chat)
    model = XaiModel(budget=Budget(cap_usd=1.0), timeout_s=5)
    _review, usage = model.ask("review-1", "s", [], Review)
    bound = cutoff_cost_bound(5, DEFAULT_MODEL)
    assert chat.efforts == ["high", "medium"]
    assert usage.cost_usd == pytest.approx(0.001 + bound) and usage.cost_source == "estimate"
    assert model.budget.spent_usd == pytest.approx(0.001 + bound)
    assert "medium effort" in usage.note and len(model.log) == 1


def test_a_medium_effort_timeout_is_not_retried(monkeypatch: pytest.MonkeyPatch) -> None:
    chat = _FakeChat(["StatusCode.DEADLINE_EXCEEDED", "StatusCode.DEADLINE_EXCEEDED"])
    _fake_client(monkeypatch, chat)
    model = XaiModel(budget=Budget(cap_usd=1.0), timeout_s=5)
    with pytest.raises(CallTimedOutError, match="effort high, nor at medium"):
        model.ask("write", "s", [], Review)
    assert chat.efforts == ["high", "medium"]
    assert model.budget.spent_usd == pytest.approx(2 * cutoff_cost_bound(5, DEFAULT_MODEL))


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


def test_resuming_replays_recorded_steps_and_records_the_rest(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    record = json.loads((BRACKET / "review-3.json").read_text())
    record["origin"] = "live"
    record["usage"] = {"completion_tokens": 50, "cost_usd": 0.2, "seconds": 600.0}
    (tmp_path / "review-1.json").write_text(json.dumps(record))
    chat = _FakeChat([])
    _fake_client(monkeypatch, chat)
    live = XaiModel(budget=Budget(cap_usd=1.0))
    model = ResumingModel(RecordingModel(live, tmp_path))

    _review, replayed = model.ask("review-1", "s", [], Review)
    assert chat.calls == 0 and replayed.cost_usd == 0.2 and replayed.seconds == 600.0
    assert live.budget.spent_usd == 0.0 and model.replayed_seconds == 600.0

    _review, recorded = model.ask("review-2", "s", [], Review)
    assert chat.calls == 1 and recorded.cost_usd == 0.001 and live.budget.spent_usd == 0.001
    assert json.loads((tmp_path / "review-2.json").read_text())["origin"] == "live"


def test_only_answers_from_grok_count_as_written_by_grok(tmp_path: Path) -> None:
    authored = ReplayModel(BRACKET)
    authored.ask("read", "s", [], PartSpec)
    assert not written_by_grok(authored)
    record = json.loads((BRACKET / "read.json").read_text())
    record["origin"] = "live"
    (tmp_path / "read.json").write_text(json.dumps(record))
    live = ReplayModel(tmp_path)
    live.ask("read", "s", [], PartSpec)
    assert written_by_grok(live)
    assert written_by_grok(XaiModel())
    assert "written with Grok (grok-4.7)" in header("x", get_material("PLA"), "grok-4.7")
    assert "Grok" not in header("x", get_material("PLA"), "grok-4.7", by_grok=False)


def test_prices_cover_aliases_and_the_grok_4_20_family() -> None:
    assert price("grok-4.7-latest") == price("grok-4.7") == (2.00, 0.50, 6.00)
    for name in (
        "grok-4.20-0309-reasoning",
        "grok-4.20-0309-non-reasoning",
        "grok-4.20-multi-agent-0309",
    ):
        assert price(name) == (1.25, 0.20, 2.50)
    assert price("grok-4.3") == (1.25, 0.20, 2.50)
    assert price("some-future-model") == price(DEFAULT_MODEL)  # unknown: the default's price


def test_grok_4_20_models_are_called_without_reasoning_effort(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert takes_reasoning_effort("grok-4.7") and takes_reasoning_effort("grok-4.3")
    assert not takes_reasoning_effort("grok-4.20-0309-reasoning")
    assert not takes_reasoning_effort("grok-4.20-multi-agent-0309")
    chat = _FakeChat([])
    _fake_client(monkeypatch, chat)
    model = XaiModel("grok-4.20-0309-reasoning", budget=Budget(cap_usd=1.0))
    model.ask("review-1", "s", [], Review, effort="low")
    assert chat.efforts == [None]


def test_a_model_that_refuses_reasoning_effort_is_asked_again_without(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The form in which the xAI API reports an unsupported parameter.
    refusal = (
        "<_InactiveRpcError of RPC that terminated with: status = StatusCode.INVALID_ARGUMENT "
        'details = "Model some-model does not support parameter reasoningEffort.">'
    )
    chat = _FakeChat([refusal])
    _fake_client(monkeypatch, chat)
    model = XaiModel("some-model", budget=Budget(cap_usd=1.0))
    model.ask("read", "s", [], Review)
    model.ask("review-1", "s", [], Review)
    assert chat.efforts == ["high", None, None] and not model.takes_effort
    assert model.budget.spent_usd == pytest.approx(0.002)


def test_a_timeout_without_reasoning_effort_does_not_fall_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    chat = _FakeChat(["StatusCode.DEADLINE_EXCEEDED"])
    _fake_client(monkeypatch, chat)
    model = XaiModel("grok-4.20-0309-reasoning", budget=Budget(cap_usd=1.0), timeout_s=5)
    with pytest.raises(CallTimedOutError, match="not supported"):
        model.ask("write", "s", [], Review)
    assert chat.calls == 1


class _RpcError(Exception):
    """Shaped like grpc's error for a wrong key: a status code and details."""

    def code(self) -> SimpleNamespace:
        return SimpleNamespace(name="INVALID_ARGUMENT")

    def details(self) -> str:
        return "Incorrect API key provided."

    def __str__(self) -> str:
        return "<_InactiveRpcError of RPC that terminated with: status = INVALID_ARGUMENT ...>"


def test_a_refused_call_is_one_clear_error_not_a_grpc_dump(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    chat = _FakeChat([_RpcError()])
    _fake_client(monkeypatch, chat)
    with pytest.raises(ApiError) as caught:
        XaiModel(budget=Budget(cap_usd=1.0)).ask("read", "s", [], Review)
    assert str(caught.value) == (
        "read: the xAI API refused the call (INVALID_ARGUMENT): Incorrect API key provided."
    )
    assert isinstance(caught.value, RuntimeError) and chat.calls == 1  # not retried


def test_an_answer_of_the_wrong_shape_is_still_counted(monkeypatch: pytest.MonkeyPatch) -> None:
    chat = _FakeChat([], content='{"summary": 3}')
    _fake_client(monkeypatch, chat)
    model = XaiModel(budget=Budget(cap_usd=1.0))
    with pytest.raises(ApiError, match=r"not a valid Review \(the call is counted: \$0.0010\)"):
        model.ask("review-1", "s", [], Review)
    assert model.budget.spent_usd == pytest.approx(0.001) and model.log == []
