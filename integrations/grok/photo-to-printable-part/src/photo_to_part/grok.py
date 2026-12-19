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
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Literal, Protocol, TypeVar

from pydantic import BaseModel

DEFAULT_MODEL = "grok-4.7"
Effort = Literal["low", "medium", "high"]
T = TypeVar("T", bound=BaseModel)

# USD per million tokens, from https://docs.grok.com/docs/models (2026-12-18), for prompts
# under 200k tokens: input, cached input, output (reasoning tokens bill as output).
PRICES = {
    "grok-4.7": (2.00, 0.50, 6.00),
    "grok-4.6": (2.00, 0.50, 6.00),
    "grok-4.5": (2.00, 0.30, 6.00),
    "grok-4.3": (1.25, 0.20, 2.50),
}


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
    price_in, price_cached, price_out = PRICES.get(model, PRICES[DEFAULT_MODEL])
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


# Reasoning tokens assumed for a replayed answer that has no recorded count. Grok's real counts
# vary widely; these keep fixture-run estimates in a plausible range and are labelled as estimates.
ASSUMED_REASONING_TOKENS = {"low": 600, "medium": 1500, "high": 3000}


class BudgetExceededError(RuntimeError):
    pass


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
    log: list[Exchange] = field(default_factory=list)

    def ask(
        self, step: str, system: str, parts: list[Part], shape: type[T], effort: Effort = "high"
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
        chat = client.chat.create(
            model=self.name,
            messages=[system_message(system), user(*content)],
            reasoning_effort=effort,
        )
        started = time.monotonic()
        last_error: Exception | None = None
        for attempt in range(3):
            try:
                response, parsed = chat.parse(shape)
                break
            except Exception as error:
                if "DEADLINE_EXCEEDED" in str(error):
                    # Not retried: a call that reasoned past the deadline will most likely do it
                    # again, and the abandoned call may still be billed without being counted.
                    raise RuntimeError(
                        f"{step}: no answer within {self.timeout_s:.0f} s (reasoning effort "
                        f"{effort}). The cut-off call may still be billed; it is not counted "
                        "in this run's cost."
                    ) from error
                if "UNAVAILABLE" not in str(error):
                    raise
                last_error = error
                time.sleep(2 ** (attempt + 1))
        else:
            raise RuntimeError(f"{step}: the xAI API was unavailable 3 times") from last_error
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
        self.log.append(Exchange(step, parsed.model_dump(), usage))
        return parsed, usage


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
        self.folder.mkdir(parents=True, exist_ok=True)
        record = {
            "step": step,
            "model": self.inner.name,
            "origin": "live",
            "response": parsed.model_dump(),
            "usage": asdict(usage),
        }
        (self.folder / f"{step}.json").write_text(
            json.dumps(record, indent=2) + "\n", encoding="utf-8"
        )
        self.log.append(Exchange(step, parsed.model_dump(), usage))
        return parsed, usage


@dataclass
class ReplayModel:
    """Answers from recorded fixtures: ``folder/<step>.json``, written by ``RecordingModel``.

    A fixture whose ``origin`` is ``authored`` was written by hand (see
    eval/README.md); its token counts are estimates, so its cost is too.
    """

    folder: Path
    name: str = DEFAULT_MODEL
    log: list[Exchange] = field(default_factory=list)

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
        usage.seconds = 0.0
        self.log.append(Exchange(step, parsed.model_dump(), usage))
        return parsed, usage


def _jpeg_size(jpeg: bytes) -> tuple[int, int]:
    import io

    from PIL import Image as PILImage

    with PILImage.open(io.BytesIO(jpeg)) as image:
        return image.size
