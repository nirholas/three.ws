"""Run the test set and score it.

    python eval/run.py                  # offline: replay eval/fixtures, no key, no spend
    python eval/run.py --live           # live: call Grok, record answers, stop at the cap
    python eval/run.py --only 608-bearing --live --max-usd 2

Offline runs replay the answers in eval/fixtures/<object>/. Live runs record
Grok's answers into eval/recordings/<timestamp>/<object>/ (replay them later
with --fixtures) and add their cost to eval/spend.json, which carries the
running total for the whole project against the $10 cap.
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from photo_to_part.grok import (
    Budget,
    BudgetExceededError,
    Model,
    RecordingModel,
    ReplayModel,
    XaiModel,
)
from photo_to_part.materials import DEFAULT_BED_MM, get_material
from photo_to_part.params import parse_known
from photo_to_part.pipeline import PipelineError, Request, run

sys.path.insert(0, str(Path(__file__).parent))
from score import Score, score_run

HERE = Path(__file__).parent
PROJECT_CAP_USD = 10.0


def spend_file() -> Path:
    return HERE / "spend.json"


def spent_so_far() -> float:
    path = spend_file()
    if not path.exists():
        return 0.0
    return float(json.loads(path.read_text(encoding="utf-8"))["total_usd"])


def record_spend(amount: float, note: str) -> None:
    path = spend_file()
    data: dict[str, Any] = (
        json.loads(path.read_text(encoding="utf-8"))
        if path.exists()
        else {"total_usd": 0.0, "runs": []}
    )
    data["total_usd"] = round(data["total_usd"] + amount, 6)
    data["runs"].append(
        {
            "at": datetime.now(UTC).isoformat(timespec="seconds"),
            "usd": round(amount, 6),
            "note": note,
        }
    )
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def table(scores: list[Score], failures: dict[str, str], label: str) -> str:
    def pct(value: float | None) -> str:
        return "-" if value is None else f"{value:.1f}%"

    lines = [
        f"### {label}",
        "",
        "| Object | Photos | Features found | Mean error | Max error | Bounding box error "
        "| Printable | Rounds (kept) | Cost | Time |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for s in scores:
        truth = json.loads((HERE / "objects" / s.object / "truth.json").read_text(encoding="utf-8"))
        cost = f"${s.cost_usd:.3f}" + (" est." if s.cost_source != "api" else "")
        lines.append(
            f"| {s.object} | {truth['photo_source']}, {len(truth['photos'])} "
            f"| {s.found}/{s.features} | "
            f"{pct(s.mean_error_pct)} | {pct(s.max_error_pct)} | {s.bbox_error_pct:.1f}% | "
            f"{'yes' if s.printable else 'no'} | {s.rounds} ({s.final_round}) | {cost} "
            f"| {s.seconds:.0f} s |"
        )
    for name, error in failures.items():
        lines.append(f"| {name} | | failed: {error[:120]} | | | | | | | |")
    if scores:
        costs = sorted(s.cost_usd for s in scores)
        times = sorted(s.seconds for s in scores)
        means = [s.mean_error_pct for s in scores if s.mean_error_pct is not None]
        lines += [
            "",
            f"Features found: {sum(s.found for s in scores)}/{sum(s.features for s in scores)}. "
            f"Mean of per-object mean errors: {statistics.mean(means):.1f}%. "
            f"Printable: {sum(s.printable for s in scores)}/{len(scores)}.",
            f"Cost per part: min ${costs[0]:.3f}, median ${statistics.median(costs):.3f}, "
            f"max ${costs[-1]:.3f}. Time per part: min {times[0]:.0f} s, "
            f"median {statistics.median(times):.0f} s, max {times[-1]:.0f} s.",
        ]
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--live", action="store_true", help="call the xAI API (needs XAI_API_KEY)")
    parser.add_argument(
        "--fixtures", type=Path, default=HERE / "fixtures", help="folder of recorded answers"
    )
    parser.add_argument("--only", nargs="*", help="object ids to run")
    parser.add_argument("--max-usd", type=float, default=None, help="cap for this live run")
    parser.add_argument("--out", type=Path, help="where runs go (default: a temporary folder)")
    parser.add_argument("--model", default=os.environ.get("XAI_MODEL", "grok-4.7"))
    args = parser.parse_args()

    objects = sorted(p for p in (HERE / "objects").iterdir() if (p / "truth.json").exists())
    if args.only:
        objects = [p for p in objects if p.name in args.only]
    out_root = args.out or Path(tempfile.mkdtemp(prefix="photo-to-part-eval-"))
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")

    budget = None
    if args.live:
        if not os.environ.get("XAI_API_KEY"):
            raise SystemExit("--live needs XAI_API_KEY. Create a key at https://console.x.ai.")
        left = PROJECT_CAP_USD - spent_so_far()
        cap = min(left, args.max_usd) if args.max_usd is not None else left
        if cap <= 0:
            raise SystemExit(
                f"The ${PROJECT_CAP_USD:.0f} project cap is used up (see eval/spend.json)."
            )
        budget = Budget(cap_usd=cap)
        print(f"Live run, cap ${cap:.2f}.")

    scores: list[Score] = []
    failures: dict[str, str] = {}
    for obj in objects:
        truth: dict[str, Any] = json.loads((obj / "truth.json").read_text(encoding="utf-8"))
        model: Model
        if args.live:
            assert budget is not None
            model = RecordingModel(
                XaiModel(args.model, budget=budget), HERE / "recordings" / stamp / obj.name
            )
        else:
            model = ReplayModel(args.fixtures / obj.name, name=args.model)
        request = Request(
            photos=sorted((obj / "photos").glob("photo-*.jpg")),
            known=[parse_known(k) for k in truth["known"]],
            material=get_material(truth.get("material", "PLA")),
            bed=DEFAULT_BED_MM,
            purpose=truth.get("purpose", ""),
            name=obj.name,
            out_root=out_root,
        )
        print(f"\n== {obj.name}")
        before = budget.spent_usd if budget else 0.0
        try:
            result = run(request, model, say=lambda m: print("  " + m))
            scores.append(score_run(truth, result.out_dir, result.report))
        except BudgetExceededError as error:
            failures[obj.name] = str(error)
            print(f"  stopped: {error}")
            break
        except (PipelineError, FileNotFoundError, ValueError) as error:
            failures[obj.name] = str(error)
            print(f"  failed: {error}")
        finally:
            if budget:
                record_spend(budget.spent_usd - before, f"eval {stamp} {obj.name}")

    label = (
        f"Live run {stamp}, {args.model}"
        if args.live
        else "Offline replay of hand-authored fixtures (not Grok output; see eval/README.md)"
    )
    text = table(scores, failures, label)
    print("\n" + text)
    results = HERE / ("results-live.md" if args.live else "results-offline.md")
    results.write_text(text, encoding="utf-8")
    (results.with_suffix(".json")).write_text(
        json.dumps(
            {"label": label, "scores": [s.to_dict() for s in scores], "failures": failures},
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"Runs are in {out_root}; results in {results}")


if __name__ == "__main__":
    main()
