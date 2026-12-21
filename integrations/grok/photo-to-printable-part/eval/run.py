"""Run the test set and score it.

    python eval/run.py                  # offline: replay eval/fixtures, no key, no spend
    python eval/run.py --live           # live: call Grok, record answers, stop at the cap
    python eval/run.py --only 608-bearing --live --max-usd 2
    python eval/run.py --live --max-usd 7 --jobs 4   # four parts at a time, $0.875 each
    python eval/run.py --live --resume 20261219-092948 --only din-rail --max-usd 1
    python eval/run.py --fixtures eval/recordings/20261219-092948 --only m8-hex-nut  # replay

Offline runs replay the answers in eval/fixtures/<object>/ and write
results-offline.md. Live runs record Grok's answers into
eval/recordings/<timestamp>/<object>/ and write results-live.md. Replaying a
recording with --fixtures costs nothing, reports the time Grok took when it was
recorded, and writes results-replay.md. Live runs add their cost to eval/spend.json,
which carries the running total for the whole project against the $10 cap. That ledger is
the maintainers' own: in a fresh clone, point --spend-file at a ledger of your own (it is
created if missing) and set --project-cap to your budget. A live run's cap is split evenly
between its parts, so parts can run in parallel (--jobs) without sharing a budget.

    python eval/run.py --live --spend-file ~/ptp-spend.json --project-cap 5 \
        --recordings /tmp/ptp-recordings --jobs 8
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import UTC, datetime
from multiprocessing import get_context
from pathlib import Path
from typing import Any

from photo_to_part.grok import (
    Budget,
    BudgetExceededError,
    Model,
    RecordingModel,
    ReplayModel,
    ResumingModel,
    XaiModel,
)
from photo_to_part.materials import DEFAULT_BED_MM, get_material
from photo_to_part.params import parse_known
from photo_to_part.pipeline import PipelineError, Request, run

sys.path.insert(0, str(Path(__file__).parent))
from score import Score, score_run

HERE = Path(__file__).parent
PROJECT_CAP_USD = 10.0
SPEND_FILE = HERE / "spend.json"
RECORDINGS = HERE / "recordings"


def spent_so_far(path: Path = SPEND_FILE) -> float:
    if not path.exists():
        return 0.0
    return float(json.loads(path.read_text(encoding="utf-8"))["total_usd"])


def record_spend(amount: float, note: str, path: Path = SPEND_FILE) -> None:
    data: dict[str, Any] = (
        json.loads(path.read_text(encoding="utf-8"))
        if path.exists()
        else {"total_usd": 0.0, "runs": []}
    )
    path.parent.mkdir(parents=True, exist_ok=True)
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


def run_object(
    obj: Path,
    live: bool,
    fixtures: Path,
    model_name: str,
    cap: float,
    stamp: str,
    out_root: Path,
    resume: bool = False,
    recordings: Path = RECORDINGS,
) -> dict[str, Any]:
    """Run and score one object. Top level so a process pool can call it."""
    truth: dict[str, Any] = json.loads((obj / "truth.json").read_text(encoding="utf-8"))
    budget = Budget(cap_usd=cap) if live else None
    model: Model
    resuming: ResumingModel | None = None
    if budget is not None:
        recording = RecordingModel(
            XaiModel(model_name, budget=budget), recordings / stamp / obj.name
        )
        model = recording
        if resume:
            model = resuming = ResumingModel(recording)
    else:
        model = replay = ReplayModel(fixtures / obj.name, name=model_name)
    request = Request(
        photos=sorted((obj / "photos").glob("photo-*.jpg")),
        known=[parse_known(k) for k in truth["known"]],
        material=get_material(truth.get("material", "PLA")),
        bed=DEFAULT_BED_MM,
        purpose=truth.get("purpose", ""),
        name=obj.name,
        out_root=out_root,
    )
    outcome: dict[str, Any] = {"name": obj.name, "score": None, "error": None, "origins": []}
    try:
        result = run(request, model, say=lambda m: print(f"  [{obj.name}] {m}", flush=True))
        if result.report["stopped"]:
            # It kept the best round so far, but an unfinished part must not be scored as done.
            raise PipelineError(
                f"stopped (go on with --resume {stamp}): {result.report['stopped']}"
            )
        score = score_run(truth, result.out_dir, result.report)
        if resuming is not None:
            # Steps replayed from the earlier run took real time then; count it.
            score.seconds += resuming.replayed_seconds
        if budget is None and replay.origins == {"live"}:
            # A replayed live recording: report the time Grok took when it was recorded.
            score.seconds += replay.recorded_seconds
        outcome["score"] = score
    except BudgetExceededError as error:
        outcome["error"] = f"stopped at the ${cap:.2f} cap for this part: {error}"
    except (PipelineError, FileNotFoundError, ValueError, RuntimeError) as error:
        # RuntimeError covers API failures, such as a call cut off by the timeout.
        outcome["error"] = str(error)
    except Exception as error:
        # Anything else still ends this part only: its spend must reach the ledger, and the
        # other parts in the pool must go on.
        outcome["error"] = f"{type(error).__name__}: {error}"
    outcome["spent"] = budget.spent_usd if budget else 0.0
    if budget is None:
        outcome["origins"] = sorted(replay.origins)
    return outcome


def replay_label(origins: set[str], fixtures: Path, model_name: str) -> tuple[str, str]:
    """The heading for a replayed run's results, and the results file name to write."""
    if origins == {"live"}:
        return f"Replay of live recordings in {fixtures.name}, {model_name}", "results-replay"
    if "live" in origins:
        return (
            f"Replay of {fixtures.name}: mixed live and hand-authored answers",
            "results-replay",
        )
    if origins == {"authored"}:
        return (
            "Offline replay of hand-authored fixtures (not Grok output; see eval/README.md)",
            "results-offline",
        )
    # No answer was replayed at all (a wrong --fixtures path, or a read that never got
    # recorded): never let that overwrite the committed offline results.
    return f"Replay of {fixtures.name}: no recorded answers found", "results-replay"


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--live", action="store_true", help="call the xAI API (needs XAI_API_KEY)")
    parser.add_argument(
        "--fixtures", type=Path, default=HERE / "fixtures", help="folder of recorded answers"
    )
    parser.add_argument("--only", nargs="*", help="object ids to run")
    parser.add_argument(
        "--max-usd", type=float, default=None, help="cap for this live run, split evenly per part"
    )
    parser.add_argument("--jobs", type=int, default=1, help="objects to run at once (processes)")
    parser.add_argument("--out", type=Path, help="where runs go (default: a temporary folder)")
    parser.add_argument(
        "--resume",
        metavar="STAMP",
        help="live: go on with eval/recordings/STAMP, replaying the steps it already recorded",
    )
    parser.add_argument("--model", default=os.environ.get("XAI_MODEL", "grok-4.7"))
    parser.add_argument(
        "--spend-file",
        type=Path,
        default=SPEND_FILE,
        help="live: the spend ledger checked against --project-cap and added to "
        "(default eval/spend.json, the maintainers' ledger; created if missing)",
    )
    parser.add_argument(
        "--project-cap",
        type=float,
        default=PROJECT_CAP_USD,
        help=f"live: refuse to start once the ledger reaches this (default {PROJECT_CAP_USD:.0f})",
    )
    parser.add_argument(
        "--recordings",
        type=Path,
        default=RECORDINGS,
        help="live: where answers are recorded, in STAMP/OBJECT/ (default eval/recordings)",
    )
    args = parser.parse_args()

    objects = sorted(p for p in (HERE / "objects").iterdir() if (p / "truth.json").exists())
    if args.only:
        objects = [p for p in objects if p.name in args.only]
    if not objects:
        raise SystemExit("No objects to run.")
    out_root = args.out or Path(tempfile.mkdtemp(prefix="photo-to-part-eval-"))
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    if args.resume:
        if not args.live:
            raise SystemExit("--resume goes with --live.")
        if not (args.recordings / args.resume).is_dir():
            raise SystemExit(f"No recordings at {args.recordings / args.resume}.")
        stamp = args.resume

    per_part = 0.0
    if args.live:
        if not os.environ.get("XAI_API_KEY"):
            raise SystemExit("--live needs XAI_API_KEY. Create a key at https://console.x.ai.")
        left = args.project_cap - spent_so_far(args.spend_file)
        cap = min(left, args.max_usd) if args.max_usd is not None else left
        if cap <= 0:
            raise SystemExit(
                f"The ${args.project_cap:.2f} project cap is used up (see {args.spend_file}). "
                "In a fresh clone, use --spend-file with a ledger of your own."
            )
        # An even share per part keeps the run under its cap with no budget shared between
        # processes (each part stops before a call once its share is spent).
        per_part = cap / len(objects)
        print(f"Live run, cap ${cap:.2f} (${per_part:.2f} per part).", flush=True)

    common = (
        args.live,
        args.fixtures,
        args.model,
        per_part,
        stamp,
        out_root,
        bool(args.resume),
        args.recordings,
    )

    outcomes: dict[str, dict[str, Any]] = {}

    def collect(outcome: dict[str, Any]) -> None:
        # Only this process writes eval/spend.json, so parallel parts can't race on it.
        if args.live:
            resumed = " (resumed)" if args.resume else ""
            record_spend(
                outcome["spent"], f"eval {stamp}{resumed} {outcome['name']}", args.spend_file
            )
        status = outcome["error"] or "done"
        print(f"== {outcome['name']}: {status}", flush=True)
        outcomes[outcome["name"]] = outcome

    if args.jobs > 1:
        # Spawn, not fork: the sandbox starts its child with preexec_fn, which is only safe in a
        # process with no other threads.
        with ProcessPoolExecutor(args.jobs, mp_context=get_context("spawn")) as pool:
            futures = [pool.submit(run_object, obj, *common) for obj in objects]
            for future in as_completed(futures):
                collect(future.result())
    else:
        for obj in objects:
            print(f"\n== {obj.name}", flush=True)
            collect(run_object(obj, *common))

    ordered = [outcomes[obj.name] for obj in objects]
    scores: list[Score] = [o["score"] for o in ordered if o["score"] is not None]
    failures = {o["name"]: o["error"] for o in ordered if o["score"] is None}
    if args.resume:
        # Keep the earlier results of this run for the parts not run again.
        earlier = HERE / "results-live.json"
        if earlier.exists():
            data = json.loads(earlier.read_text(encoding="utf-8"))
            if data["label"].startswith(f"Live run {stamp}"):
                rerun = {obj.name for obj in objects}
                scores += [Score.from_dict(d) for d in data["scores"] if d["object"] not in rerun]
                failures |= {k: v for k, v in data["failures"].items() if k not in rerun}
                scores.sort(key=lambda s: s.object)

    if args.live:
        label = f"Live run {stamp}{' (resumed)' if args.resume else ''}, {args.model}"
        results_name = "results-live"
    else:
        origins = {origin for o in ordered for origin in o["origins"]}
        label, results_name = replay_label(origins, args.fixtures, args.model)
    text = table(scores, failures, label)
    print("\n" + text)
    results = HERE / f"{results_name}.md"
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
