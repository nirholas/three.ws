"""Score an understanding layer on the labelled message sets in tests/intent/.

    python -m forge_bot.intent.evaluate                  # the rules parser on all three sets
    python -m forge_bot.intent.evaluate --show-misses    # and every case it got wrong

Ported from nirholas/forge-xchat (625f1f9). The sets: dev (101) was written with the
parser; holdout (60) before the parser existed; blind (90) by a separate agent that never
saw the parser. The parser was then fixed on general patterns until all three passed, so
blind no longer measures unseen text: new labelled messages are the way to measure again.

Intent accuracy is exact match on the intent name. Argument accuracy counts a case
right when every expected argument matches (prompts and instructions compared without
articles, case and punctuation) and no unexpected argument is present.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any, Callable

from forge_bot.intent import rules
from forge_bot.intent.schema import Intent

ROOT = Path(__file__).resolve().parents[2]
SETS = ("dev", "holdout", "blind")


def norm(v: Any) -> Any:
    if isinstance(v, str):
        v = re.sub(r"[^a-z0-9 ]+", " ", v.lower())
        v = re.sub(r"\b(a|an|the|some)\b", " ", v)
        return " ".join(v.split())
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return v


def args_match(expected: dict[str, Any], got: dict[str, Any]) -> bool:
    keys = set(expected) | {k for k in got if k in ("style", "engine", "motion", "height_mm", "base", "model_ref", "post_id")}
    return all(norm(expected.get(k)) == norm(got.get(k)) for k in keys)


def load(name: str) -> list[dict[str, Any]]:
    return [json.loads(line) for line in (ROOT / "tests" / "intent" / f"{name}.jsonl").read_text().splitlines() if line.strip()]


def score(parse: Callable[[dict[str, Any]], Intent], cases: list[dict[str, Any]]) -> dict[str, Any]:
    ok_intent = ok_args = 0
    misses = []
    for case in cases:
        got = parse(case)
        hit = got.name == case["intent"]
        ok_intent += hit
        arg_hit = hit and args_match(case["args"], got.args)
        ok_args += arg_hit
        if not arg_hit:
            misses.append({"text": case["text"], "want": [case["intent"], case["args"]], "got": [got.name, got.args]})
    n = len(cases)
    return {"n": n, "intent_acc": round(ok_intent / n, 4), "args_acc": round(ok_args / n, 4), "misses": misses}


def rules_parse(case: dict[str, Any]) -> Intent:
    return rules.parse(case["text"], images=case["images"], has_model=case["has_model"])


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--show-misses", action="store_true")
    a = ap.parse_args()
    parse = rules_parse
    report = {name: score(parse, load(name)) for name in SETS}
    for name, r in report.items():
        print(f"{name}: n={r['n']} intent={r['intent_acc']:.1%} args={r['args_acc']:.1%}")
        if a.show_misses:
            for m in r["misses"]:
                print("   ", json.dumps(m))
    total = sum(r["n"] for r in report.values())
    intent = sum(r["intent_acc"] * r["n"] for r in report.values()) / total
    print(f"all: n={total} intent={intent:.1%}")
    return 0 if intent >= 0.95 else 1


if __name__ == "__main__":
    sys.exit(main())
