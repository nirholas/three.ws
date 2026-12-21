"""Talk to Grok, or replay a recorded conversation.

Every request goes through one method, ``Model.ask``: a step name, a system
prompt, a list of text and images, and the Pydantic shape of the answer. Three
implementations share it:

- ``XaiModel`` calls the xAI API with the official ``xai-sdk`` and
  ``chat.parse()``, and reads the real token counts and cost from the response.
- ``RecordingModel`` wraps it and saves each answer as a JSON fixture.
- ``ReplayModel`` answers from those fixtures, so the whole pipeline runs
  offline in tests, with no key and no spend.
"""

from __future__ import annotations

import base64
import json
import math
import os
import sys
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal, Protocol, TypeVar

from pydantic import BaseModel

DEFAULT_MODEL = "grok-4.7"
Effort = Literal["low", "medium", "high"]
T = TypeVar("T", bound=BaseModel)

# USD per million tokens, from https://docs.grok.com/docs/models (2026-12-18) and
# GET /v1/language-models (2026-12-19), for prompts under 200k tokens: input, cached input,
# output (reasoning tokens bill as output). A name is matched by its longest listed prefix, so
# aliases like grok-4.7-latest and the dated grok-4.20-0309-* names find their price.
PRICES = {
    "grok-4.7": (2.00, 0.50, 6.00),
    "grok-4.6": (2.00, 0.50, 6.00),
    "grok-4.5": (2.00, 0.30, 6.00),
    "grok-4.3": (1.25, 0.20, 2.50),
    "grok-4.20": (1.25, 0.20, 2.50),  # -0309-reasoning, -0309-non-reasoning, -multi-agent-0309
}

# Models that refuse the reasoning_effort parameter (INVALID_ARGUMENT "does not support
# parameter reasoningEffort", checked live 2026-12-19). They are called without it. Any other
# model that refuses it is found at its first call and asked again without it.
NO_REASONING_EFFORT = ("grok-4.20",)


def price(model: str) -> tuple[float, float, float]:
    """Input, cached input and output USD per million tokens; unknown models at the default's."""
    matches = [key for key in PRICES if model == key or model.startswith(key + "-")]
    return PRICES[max(matches, key=len)] if matches else PRICES[DEFAULT_MODEL]


def takes_reasoning_effort(model: str) -> bool:
    return not any(model == p or model.startswith(p + "-") for p in NO_REASONING_EFFORT)


@dataclass(frozen=True)
class Image:
    """A JPEG to send. ``label`` is said in the text just before it."""

    jpeg: bytes
    label: str


Part = str | Image


@dataclass
class Usage:
    prompt_text_tokens: int = 0
    prompt_image_tokens: int = 0
    cached_prompt_tokens: int = 0
    completion_tokens: int = 0
    reasoning_tokens: int = 0
    cost_usd: float = 0.0
    cost_source: str = "api"  # "api" when the server reported it, else "estimate"
    seconds: float = 0.0
    note: str = ""  # set when the answer came at a lower effort after a timeout

    def add(self, other: Usage) -> None:
        for name in (
            "prompt_text_tokens", "prompt_image_tokens", "cached_prompt_tokens",
            "completion_tokens", "reasoning_tokens",
        ):  # fmt: skip
            setattr(self, name, getattr(self, name) + getattr(other, name))
        self.cost_usd += other.cost_usd
        self.seconds += other.seconds
        if other.cost_source != "api":
            self.cost_source = "estimate"


def estimate_cost(usage: Usage, model: str) -> float:
    price_in, price_cached, price_out = price(model)
    prompt = usage.prompt_text_tokens + usage.prompt_image_tokens - usage.cached_prompt_tokens
    output = usage.completion_tokens + usage.reasoning_tokens
    return (
        prompt * price_in + usage.cached_prompt_tokens * price_cached + output * price_out
    ) / 1e6


def estimate_image_tokens(width: int, height: int) -> int:
    """xAI's last published rule: 448 px tiles, 256 tokens each, plus one tile, at most 6 tiles.

    Current docs no longer publish a rule, so this is only used to estimate
    costs for runs replayed from fixtures. Live runs use the API's own count.
    """
    tiles = min(6, math.ceil(width / 448) * math.ceil(height / 448))
    return (tiles + 1) * 256


# Reasoning tokens assumed for a replayed answer that has no recorded count, from the 33 live
# grok-4.7 calls in eval/recordings/20261219-092948: high is the median of the 29 read, write
# and review calls (19,998; range 565-77,257), low the median of the 4 fix and revise calls
# (1,983; range 830-10,056). No live call ran at medium effort, so medium is set midway.
ASSUMED_REASONING_TOKENS = {"low": 2000, "medium": 11000, "high": 20000}


# Output tokens per second while reasoning, an upper bound: live grok-4.7 calls ran at 39-41
# tokens/s (2026-12-19). Used only to bound the cost of a call cut off by the timeout.
MAX_TOKENS_PER_SECOND = 50


def cutoff_cost_bound(seconds: float, model: str) -> float:
    """The most a call cut off after ``seconds`` could cost: every second spent on output."""
    _price_in, _price_cached, price_out = price(model)
    return seconds * MAX_TOKENS_PER_SECOND * price_out / 1e6


class BudgetExceededError(RuntimeError):
    pass


class ApiError(RuntimeError):
    """An xAI API call that failed for a reason retrying won't fix (a wrong key, no credit left,
    a refused request), or an answer that doesn't fit the shape asked for. The SDK raises
    ``grpc.RpcError``, which is not a ``RuntimeError``; this one is, so the CLI and the eval
    runner report it cleanly instead of crashing."""


def api_error(step: str, error: Exception) -> ApiError:
    """A one-line message from a gRPC error (its status code and details), not a dump of it."""
    code = getattr(error, "code", None)
    details = getattr(error, "details", None)
    status = getattr(code(), "name", str(code())) if callable(code) else type(error).__name__
    message = details() if callable(details) else str(error)
    return ApiError(f"{step}: the xAI API refused the call ({status}): {message}")


class CallTimedOutError(RuntimeError):
    def __init__(self, message: str, charged_usd: float) -> None:
        super().__init__(message)
        self.charged_usd = charged_usd


@dataclass
class Budget:
    """Stops before a request once the running total reaches the cap."""

    cap_usd: float
    spent_usd: float = 0.0

    def check(self) -> None:
        if self.spent_usd >= self.cap_usd:
            raise BudgetExceededError(
                f"spent ${self.spent_usd:.4f} of the ${self.cap_usd:.2f} cap; "
                "stopping before the next call"
            )


@dataclass
class Exchange:
    step: str
    response: dict[str, object]
    usage: Usage


class Model(Protocol):
    @property
    def name(self) -> str: ...

    log: list[Exchange]

    def ask(
        self, step: str, system: str, parts: list[Part], shape: type[T], effort: Effort = "high"
    ) -> tuple[T, Usage]: ...


def _data_url(jpeg: bytes) -> str:
    return "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")


@dataclass
class XaiModel:
    """The live model, through ``xai-sdk``."""

    name: str = DEFAULT_MODEL
    budget: Budget = field(default_factory=lambda: Budget(cap_usd=1.0))
    # Live high-effort calls took 190-660 s on a simple bracket (2026-12-19), and a T-slot
    # profile ran past 900 s, so each call gets up to 30 minutes.
    timeout_s: float = 1800.0
    fall_back: bool = True  # after a high-effort timeout, try once more at medium effort
    log: list[Exchange] = field(default_factory=list)
    takes_effort: bool = True  # set from the name, and cleared if the API refuses the parameter

    def __post_init__(self) -> None:
        self.takes_effort = self.takes_effort and takes_reasoning_effort(self.name)

    def ask(
        self, step: str, system: str, parts: list[Part], shape: type[T], effort: Effort = "high"
    ) -> tuple[T, Usage]:
        try:
            parsed, usage = self._call(step, system, parts, shape, effort)
        except CallTimedOutError as error:
            if effort != "high" or not self.fall_back or not self.takes_effort:
                raise  # the same call again would time out the same way
            # A high-effort call that runs past the deadline is mostly overthinking; one more try
            # at medium effort usually answers in minutes. The cut-off call stays counted.
            print(f"{error} Trying once more at medium effort.", file=sys.stderr, flush=True)
            try:
                parsed, usage = self._call(step, system, parts, shape, "medium")
            except CallTimedOutError as again:
                charged = error.charged_usd + again.charged_usd
                raise CallTimedOutError(
                    f"{step}: no answer within {self.timeout_s:.0f} s at reasoning effort high, "
                    f"nor at medium. The cut-off calls may still be billed, so this run counts "
                    f"${charged:.2f} for them, an upper bound.",
                    charged,
                ) from again
            usage.cost_usd += error.charged_usd
            usage.cost_source = "estimate"
            usage.seconds += self.timeout_s
            usage.note = (
                f"answered at medium effort after the high-effort call timed out "
                f"(counted at ${error.charged_usd:.2f}, an upper bound)"
            )
        self.log.append(Exchange(step, parsed.model_dump(), usage))
        return parsed, usage

    def _call(
        self, step: str, system: str, parts: list[Part], shape: type[T], effort: Effort
    ) -> tuple[T, Usage]:
        from xai_sdk import Client
        from xai_sdk.chat import image, user
        from xai_sdk.chat import system as system_message

        self.budget.check()
        if not os.environ.get("XAI_API_KEY"):
            raise RuntimeError("XAI_API_KEY is not set. Create a key at https://console.x.ai.")
        client = Client(timeout=self.timeout_s)
        content: list[object] = []
        for part in parts:
            if isinstance(part, Image):
                content.append(part.label)
                content.append(image(_data_url(part.jpeg), detail="high"))
            else:
                content.append(part)

        def create() -> Any:
            options: dict[str, object] = {}
            if self.takes_effort:
                options["reasoning_effort"] = effort
            # response_format + sample(), not parse(): parse() raises before returning the
            # response when the answer doesn't validate, and the call's cost would be lost.
            return client.chat.create(
                model=self.name,
                messages=[system_message(system), user(*content)],
                response_format=shape,
                **options,
            )

        chat = create()
        started = time.monotonic()
        attempt = 0
        while True:
            try:
                response = chat.sample()
                break
            except Exception as error:
                text = str(error)
                if "DEADLINE_EXCEEDED" in text:
                    # Not retried: a call that reasoned past the deadline will most likely do it
                    # again. It may still be billed, so the budget counts an upper bound for it.
                    charged = cutoff_cost_bound(self.timeout_s, self.name)
                    self.budget.spent_usd += charged
                    raise CallTimedOutError(
                        f"{step}: no answer within {self.timeout_s:.0f} s (reasoning effort "
                        f"{effort if self.takes_effort else 'not supported'}). The cut-off call "
                        f"may still be billed, so this run counts ${charged:.2f} for it, an "
                        "upper bound.",
                        charged,
                    ) from error
                if self.takes_effort and "INVALID_ARGUMENT" in text and "reasoningEffort" in text:
                    # Refused before any work, so not billed: ask again without the parameter.
                    print(
                        f"{self.name} does not take reasoning_effort; calling it without.",
                        file=sys.stderr,
                        flush=True,
                    )
                    self.takes_effort = False
                    chat = create()
                    continue
                attempt += 1
                if "UNAVAILABLE" in text and attempt == 3:
                    raise ApiError(f"{step}: the xAI API was unavailable 3 times") from error
                if "UNAVAILABLE" not in text:
                    raise api_error(step, error) from error
                time.sleep(2**attempt)
        raw = response.usage
        usage = Usage(
            prompt_text_tokens=raw.prompt_text_tokens,
            prompt_image_tokens=raw.prompt_image_tokens,
            cached_prompt_tokens=raw.cached_prompt_text_tokens,
            completion_tokens=raw.completion_tokens,
            reasoning_tokens=raw.reasoning_tokens,
            seconds=time.monotonic() - started,
        )
        cost = response.cost_usd
        if cost is None:
            usage.cost_usd, usage.cost_source = estimate_cost(usage, self.name), "estimate"
        else:
            usage.cost_usd = cost
        self.budget.spent_usd += usage.cost_usd
        try:
            parsed = shape.model_validate_json(response.content)
        except ValueError as error:  # pydantic's ValidationError, or JSON that doesn't decode
            raise ApiError(
                f"{step}: {self.name}'s answer is not a valid {shape.__name__} (the call is "
                f"counted: ${usage.cost_usd:.4f}): " + " ".join(str(error).split())[:300]
            ) from error
        return parsed, usage


def write_answer(folder: Path, model: str, exchange: Exchange) -> None:
    """Save one live answer as ``folder/<step>.json``, the fixture ``ReplayModel`` reads."""
    folder.mkdir(parents=True, exist_ok=True)
    record = {
        "step": exchange.step,
        "model": model,
        "origin": "live",
        "response": exchange.response,
        "usage": asdict(exchange.usage),
    }
    (folder / f"{exchange.step}.json").write_text(
        json.dumps(record, indent=2) + "\n", encoding="utf-8"
    )


@dataclass
class RecordingModel:
    """Wraps a live model and writes every answer to ``folder/<step>.json``."""

    inner: XaiModel
    folder: Path
    log: list[Exchange] = field(default_factory=list)

    @property
    def name(self) -> str:
        return self.inner.name

    def ask(
        self, step: str, system: str, parts: list[Part], shape: type[T], effort: Effort = "high"
    ) -> tuple[T, Usage]:
        parsed, usage = self.inner.ask(step, system, parts, shape, effort)
        exchange = Exchange(step, parsed.model_dump(), usage)
        write_answer(self.folder, self.inner.name, exchange)
        self.log.append(exchange)
        return parsed, usage


@dataclass
class ResumingModel:
    """Replays the answers a live run already recorded in ``inner.folder`` and records the
    rest live, so a run that stopped part-way goes on without paying again for finished steps.

    Replayed steps keep their recorded cost (they are part of what the part cost) but add
    nothing to the budget, which was charged when they ran. ``replayed_seconds`` is their
    recorded time, for reporting the part's true total.
    """

    inner: RecordingModel
    log: list[Exchange] = field(default_factory=list)
    replayed_seconds: float = 0.0

    @property
    def name(self) -> str:
        return self.inner.name

    def ask(
        self, step: str, system: str, parts: list[Part], shape: type[T], effort: Effort = "high"
    ) -> tuple[T, Usage]:
        path = self.inner.folder / f"{step}.json"
        if path.exists():
            parsed, usage = ReplayModel(self.inner.folder, name=self.name).ask(
                step, system, parts, shape, effort
            )
            recorded = json.loads(path.read_text(encoding="utf-8")).get("usage", {})
            usage.seconds = float(recorded.get("seconds", 0.0))
            self.replayed_seconds += usage.seconds
        else:
            parsed, usage = self.inner.ask(step, system, parts, shape, effort)
        self.log.append(Exchange(step, parsed.model_dump(), usage))
        return parsed, usage


@dataclass
class ReplayModel:
    """Answers from recorded fixtures: ``folder/<step>.json``, written by ``RecordingModel``.

    A fixture whose ``origin`` is ``authored`` was written by hand (see
    eval/README.md); its token counts are estimates, so its cost is too.
    ``recorded_seconds`` adds up how long the live answers took when they were
    recorded, so a replayed live run can report its true time.
    """

    folder: Path
    name: str = DEFAULT_MODEL
    log: list[Exchange] = field(default_factory=list)
    origins: set[str] = field(default_factory=set)  # "live" or "authored", per answer replayed
    recorded_seconds: float = 0.0

    def ask(
        self, step: str, system: str, parts: list[Part], shape: type[T], effort: Effort = "high"
    ) -> tuple[T, Usage]:
        path = self.folder / f"{step}.json"
        if not path.exists():
            raise FileNotFoundError(
                f"no recorded answer for step {step!r} at {path}. Record one with a live run "
                "(eval/run.py --live) or add the fixture."
            )
        record = json.loads(path.read_text(encoding="utf-8"))
        parsed = shape.model_validate(record["response"])
        self.origins.add(str(record.get("origin", "authored")))
        usage = Usage(**record.get("usage", {}))
        if record.get("origin") != "live" or not usage.cost_usd:
            usage.prompt_image_tokens = usage.prompt_image_tokens or sum(
                estimate_image_tokens(*_jpeg_size(p.jpeg)) for p in parts if isinstance(p, Image)
            )
            usage.prompt_text_tokens = usage.prompt_text_tokens or sum(
                len(p) // 4 for p in [system, *parts] if isinstance(p, str)
            )
            usage.completion_tokens = (
                usage.completion_tokens or len(json.dumps(record["response"])) // 4
            )
            usage.reasoning_tokens = usage.reasoning_tokens or ASSUMED_REASONING_TOKENS[effort]
            usage.cost_usd = estimate_cost(usage, self.name)
            usage.cost_source = "estimate"
        if record.get("origin") == "live":
            self.recorded_seconds += usage.seconds
        usage.seconds = 0.0
        self.log.append(Exchange(step, parsed.model_dump(), usage))
        return parsed, usage


def written_by_grok(model: Model) -> bool:
    """Whether the answers so far came from Grok: live, or replayed from a live recording."""
    if isinstance(model, ReplayModel):
        return model.origins == {"live"}
    return True


def _jpeg_size(jpeg: bytes) -> tuple[int, int]:
    import io

    from PIL import Image as PILImage

    with PILImage.open(io.BytesIO(jpeg)) as image:
        return image.size
