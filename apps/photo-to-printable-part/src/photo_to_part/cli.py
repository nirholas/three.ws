"""Command line: make a part from photos, or rebuild one with new numbers.

photo-to-part photos/*.jpg --known "hole diameter = 8 mm" --material PLA
photo-to-part rebuild output/<name>/part.py --set hole_d=8.4
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from pydantic import ValidationError

from .grok import (
    DEFAULT_MODEL,
    Budget,
    BudgetExceededError,
    Model,
    RecordingModel,
    ReplayModel,
    ResumingModel,
    XaiModel,
)
from .materials import DEFAULT_BED_MM, DEFAULT_MATERIAL, MATERIALS, get_material
from .params import find_parameters, format_number, parse_assignments, parse_known, set_parameters
from .photos import PhotoError
from .pipeline import ANSWERS, DEFAULT_ROUNDS, OUTPUTS, PRINT_STL, PipelineError, Request, run
from .printability import analyze, turned_for_printing
from .printers import PRINTERS, get_printer
from .render import load_mesh, render_photo_views, render_views
from .sandbox import SandboxError, run_program

KNOWN_HELP = (
    "a real size you measured, like 'hole diameter = 8 mm' or 'width: 1.5 in'. Required, and "
    "repeatable: a photo has no scale of its own, so without one true size every dimension "
    "would be a guess."
)


def _bed(text: str) -> tuple[float, float, float]:
    try:
        x, y, z = (float(v) for v in text.lower().replace("mm", "").split("x"))
    except ValueError as error:
        raise argparse.ArgumentTypeError("use WxDxH in mm, like 220x220x250") from error
    if min(x, y, z) <= 0:
        raise argparse.ArgumentTypeError("bed sizes must be positive, like 220x220x250")
    return (x, y, z)


def _printer(text: str) -> str:
    try:
        return get_printer(text)[0]
    except ValueError as error:
        raise argparse.ArgumentTypeError(str(error)) from error


def make_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="photo-to-part",
        description="Turn 1-4 photos of a part and one known measurement into parametric "
        "build123d CAD, STEP, STL and 3MF files, and a printability report, with Grok.",
        epilog="Rebuild with new numbers, without the model: "
        "photo-to-part rebuild output/<name>/part.py --set hole_d=8.4",
    )
    parser.add_argument("photos", nargs="+", type=Path, help="1 to 4 photos of the same part")
    parser.add_argument(
        "--known", action="append", default=[], metavar="'WHAT = N mm'", help=KNOWN_HELP
    )
    parser.add_argument(
        "--material",
        default=DEFAULT_MATERIAL,
        type=str.upper,
        choices=sorted(MATERIALS),
        help="what it will be printed in; sets clearances and minimum wall (default PLA)",
    )
    parser.add_argument("--purpose", default="", help="what the part is for, in a few words")
    size = parser.add_mutually_exclusive_group()
    size.add_argument(
        "--printer",
        type=_printer,
        metavar="ID",
        help="your printer, for its bed size: " + ", ".join(PRINTERS),
    )
    size.add_argument(
        "--bed",
        type=_bed,
        help="printer bed WxDxH in mm, if --printer doesn't list yours (default 220x220x250)",
    )
    parser.add_argument("--name", default="", help="output folder name (default: from the part)")
    parser.add_argument(
        "--out", type=Path, default=Path("output"), help="output root (default ./output)"
    )
    parser.add_argument(
        "--rounds", type=int, default=DEFAULT_ROUNDS, help="review rounds, 1-6 (default 3)"
    )
    parser.add_argument(
        "--model",
        default=os.environ.get("XAI_MODEL", DEFAULT_MODEL),
        help="xAI model (default grok-4.7, or XAI_MODEL)",
    )
    parser.add_argument(
        "--max-usd",
        type=float,
        default=1.0,
        help="stop before a call once this run has spent this much (default 1.00)",
    )
    parser.add_argument(
        "--record", type=Path, help="save every model answer here as a JSON fixture"
    )
    parser.add_argument(
        "--replay", type=Path, help="answer from fixtures in this folder instead of calling the API"
    )
    parser.add_argument(
        "--resume",
        action="store_true",
        help="with --record: reuse the answers already saved there and call Grok only for the "
        "steps that are missing, so a run that stopped part-way doesn't pay twice",
    )
    return parser


def make_rebuild_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="photo-to-part rebuild",
        description="Change parameters in a part.py and rebuild its files, "
        "without calling the model.",
    )
    parser.add_argument("program", type=Path, help="the part.py to change")
    parser.add_argument(
        "--set",
        action="append",
        default=[],
        metavar="NAME=MM",
        help="new value for a parameter; repeatable",
    )
    parser.add_argument(
        "--material",
        type=str.upper,
        choices=sorted(MATERIALS),
        help="default: from report.json, else PLA",
    )
    size = parser.add_mutually_exclusive_group()
    size.add_argument(
        "--printer", type=_printer, metavar="ID", help="your printer, like bambu-a1 or prusa-mk4s"
    )
    size.add_argument("--bed", type=_bed, help="default: from report.json, else 220x220x250")
    parser.add_argument("--list", action="store_true", help="list the parameters and exit")
    return parser


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv and argv[0] == "rebuild":
        return rebuild(argv[1:])
    args = make_parser().parse_args(argv)
    if not args.known:
        print(
            "photo-to-part: give at least one --known measurement, for example\n"
            "  --known 'hole diameter = 8 mm'\n"
            "A photo has no scale: without one real size, the model can only guess how big "
            "the part is.",
            file=sys.stderr,
        )
        return 2
    if not 1 <= args.rounds <= 6:
        print("photo-to-part: --rounds must be between 1 and 6", file=sys.stderr)
        return 2
    try:
        known = [parse_known(k) for k in args.known]
    except ValueError as error:
        print(f"photo-to-part: {error}", file=sys.stderr)
        return 2

    if args.resume and (args.replay or not args.record):
        print("photo-to-part: --resume goes with --record DIR, not --replay", file=sys.stderr)
        return 2

    model: Model
    live: XaiModel | None = None
    if args.replay:
        model = ReplayModel(args.replay, name=args.model)
    else:
        if not os.environ.get("XAI_API_KEY"):
            print(
                "photo-to-part: set XAI_API_KEY (create one at https://console.x.ai), "
                "or use --replay.",
                file=sys.stderr,
            )
            return 2
        live = XaiModel(args.model, budget=Budget(cap_usd=args.max_usd))
        model = RecordingModel(live, args.record) if args.record else live
        if args.resume and isinstance(model, RecordingModel):
            model = ResumingModel(model)

    request = Request(
        photos=args.photos,
        known=known,
        material=get_material(args.material),
        bed=PRINTERS[args.printer].bed_mm if args.printer else args.bed or DEFAULT_BED_MM,
        printer=args.printer or "",
        purpose=args.purpose,
        name=args.name,
        rounds=args.rounds,
        out_root=args.out,
    )
    try:
        # Flushed, so progress shows when the output goes to a file or a pipe: a live run takes
        # minutes per step.
        result = run(request, model, say=lambda message: print(message, flush=True))
    except (PipelineError, PhotoError, BudgetExceededError, FileNotFoundError) as error:
        print(f"photo-to-part: {error}", file=sys.stderr)
        _say_spend(live)
        if folder := getattr(error, "out_dir", None):
            _say_resume(folder / ANSWERS)
        return 1
    except (RuntimeError, ValidationError) as error:  # API failures, malformed fixtures
        print(f"photo-to-part: {type(error).__name__}: {error}", file=sys.stderr)
        _say_spend(live)
        if folder := getattr(error, "out_dir", None):
            _say_resume(folder / ANSWERS)
        return 1
    measure = result.report["to_measure"]
    if measure:
        print("Measure these before you print; the photos don't settle them:")
        for d in measure:
            print(
                f"  {d['name']} = {format_number(d['value_mm'])} mm ({d['source']}: {d['basis']})"
            )
        print(f"  Then: photo-to-part rebuild {result.out_dir / 'part.py'} --set NAME=MM")
    total = result.report["usage"]["total"]
    label = "estimated" if total["cost_source"] != "api" else "API-reported"
    cost = f"{label} cost ${total['cost_usd']:.4f}"
    if result.report["stopped"]:
        print(
            f"Stopped before it was finished: {result.report['stopped']}. Kept what was built: "
            f"{result.out_dir / 'report.html'} ({cost})",
            file=sys.stderr,
        )
        _say_resume(result.out_dir / ANSWERS)
        return 1
    print(f"To print: {result.out_dir / PRINT_STL} (already turned the way the report suggests)")
    print(f"Done: {result.out_dir / 'report.html'} ({cost})")
    return 0


def _say_resume(answers: Path) -> None:
    print(
        f"photo-to-part: to go on without paying again for the finished steps, run the same "
        f"command with --record '{answers}' --resume, and a higher --max-usd if that stopped it.",
        file=sys.stderr,
    )


def _say_spend(live: XaiModel | None) -> None:
    """After a failed live run, what it spent: the calls before the failure were billed."""
    if live is not None and live.budget.spent_usd:
        print(
            f"photo-to-part: this run spent ${live.budget.spent_usd:.4f} before it stopped "
            "(API-reported, plus upper bounds for any cut-off calls).",
            file=sys.stderr,
        )


def rebuild(argv: list[str]) -> int:
    args = make_rebuild_parser().parse_args(argv)
    program_path: Path = args.program
    if not program_path.is_file():
        print(f"photo-to-part rebuild: {program_path} not found", file=sys.stderr)
        return 2
    source = program_path.read_text(encoding="utf-8")
    parameters = find_parameters(source)
    if args.list or not args.set:
        for p in parameters:
            print(
                f"{p.name} = {format_number(p.value)}" + (f"  # {p.comment}" if p.comment else "")
            )
        return 0
    try:
        changes = parse_assignments(args.set)
        new_source = set_parameters(source, changes)
    except (ValueError, KeyError) as error:
        print(f"photo-to-part rebuild: {error}", file=sys.stderr)
        return 2

    out_dir = program_path.parent
    report_path = out_dir / "report.json"
    report = json.loads(report_path.read_text(encoding="utf-8")) if report_path.is_file() else {}
    material = get_material(
        args.material or report.get("material", {}).get("name", DEFAULT_MATERIAL)
    )
    if args.printer:
        bed, printer = PRINTERS[args.printer].bed_mm, args.printer
    elif args.bed:
        bed, printer = args.bed, ""
    else:
        bed, printer = tuple(report.get("bed_mm", DEFAULT_BED_MM)), report.get("printer", "")
    stress_axes = report.get("spec", {}).get("stress_axes", [])

    try:
        result = run_program(new_source, out_dir)
    except SandboxError as error:
        print(f"photo-to-part rebuild: {error}", file=sys.stderr)
        return 1
    if not result.ok:
        print(
            f"photo-to-part rebuild: the build failed, part.py is unchanged:\n{result.error}",
            file=sys.stderr,
        )
        return 1
    program_path.write_text(new_source, encoding="utf-8")
    old = {p.name: p.value for p in parameters}
    for name, value in changes.items():
        print(f"{name}: {format_number(old[name])} -> {format_number(value)}")
    mesh = load_mesh(out_dir / "part.stl")
    views = render_views(mesh, out_dir / "renders", size=800)
    photo_views = render_photo_views(
        mesh,
        report.get("spec", {}).get("photo_views", []),
        len(report.get("photos", [])),
        out_dir / "renders",
    )
    printability = analyze(mesh, material, bed, stress_axes)
    turned_for_printing(mesh, printability.best, bed).export(out_dir / PRINT_STL)
    print(
        f"Rebuilt in {result.seconds:.1f} s: "
        f"{'printable' if printability.printable else 'needs attention'}, "
        f"{printability.estimate['grams']} g, about {printability.estimate['minutes']} min."
    )
    if printability.bigger_bed:
        print(printability.bigger_bed)
    if report:
        report["parameters"] = [
            {"name": p.name, "value": p.value, "comment": p.comment, "line": p.line}
            for p in find_parameters(new_source)
        ]
        report["printability"] = printability.to_dict()
        report["material"] = material.to_dict()
        report["bed_mm"] = list(bed)
        report["printer"] = printer
        report["outputs"] = {k: k for k in OUTPUTS}
        report["renders"] = {k: str(v.relative_to(out_dir)) for k, v in views.items()}
        report["photo_renders"] = {k: str(v.relative_to(out_dir)) for k, v in photo_views.items()}
        # A size the person just set is settled: no need to ask for it again.
        report["to_measure"] = [d for d in report.get("to_measure", []) if d["name"] not in changes]
        report.setdefault("rebuilds", []).append(
            {"set": {k: v for k, v in changes.items()}, "seconds": round(result.seconds, 1)}
        )
        report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        if (
            report.get("ok") is not False
        ):  # a failed run's report lacks the rounds and usage the page shows
            from .report import write_html

            write_html(out_dir, report)
    print(f"Updated {out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
