"""Photos and one measurement in; a parametric part, its files, and a report out.

read      Grok looks at the photos and returns a PartSpec.
write     Grok turns the spec into a build123d program body.
build     The sandbox runs it; on an error, Grok fixes it (up to 2 tries).
review    The renders go back to Grok next to the photos; it lists mismatches.
          Each round's printability is checked too, and a failed check is added
          as a high-severity mismatch, so a thin wall or a broken mesh gets fixed.
revise    If every important mismatch is a parameter change, apply those
          numbers directly. Otherwise Grok rewrites the body. Repeat.
finish    Keep the best round (printable first), write the outputs.
"""

from __future__ import annotations

import json
import re
import shutil
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from PIL import Image as PILImage

from . import prompts
from .grok import Image, Model, ReplayModel, Usage, written_by_grok
from .materials import Material
from .params import Known, find_parameters, format_number, safe_name, set_parameters
from .photos import Photo, load_photos
from .printability import Report as PrintReport
from .printability import analyze
from .render import contact_sheet, load_mesh, render_photo_views, render_views
from .sandbox import SandboxError, run_program
from .spec import CadProgram, Mismatch, PartSpec, Review, Revision

MAX_FIXES = 2
DEFAULT_ROUNDS = 3


class PipelineError(RuntimeError):
    pass


@dataclass
class Request:
    photos: list[Path]
    known: list[Known]
    material: Material
    bed: tuple[float, float, float]
    purpose: str = ""
    name: str = ""
    rounds: int = DEFAULT_ROUNDS
    out_root: Path = Path("output")


@dataclass
class RoundRecord:
    number: int
    built: bool
    error: str = ""
    fixes: int = 0
    build_seconds: float = 0.0
    renders: dict[str, str] = field(default_factory=dict)
    review: dict[str, object] | None = None
    high: int = 0
    medium: int = 0
    next_step: str = ""  # how the next round's program was made: parameters, model, or stop
    changes: list[str] = field(default_factory=list)
    network_isolation: str = ""  # how the sandbox cut off the network: unshare, sandbox-exec, none
    printable: bool | None = None  # None until the round's mesh has been checked
    print_failures: list[str] = field(default_factory=list)


@dataclass
class Result:
    out_dir: Path
    report: dict[str, Any]


def _jpeg(path: Path) -> bytes:
    import io

    with PILImage.open(path) as image:
        buffer = io.BytesIO()
        image.convert("RGB").save(buffer, "JPEG", quality=90)
        return buffer.getvalue()


def _output_dir(root: Path, name: str) -> Path:
    """A fresh folder under ``root`` for this part; never outside it, never a symlink."""
    root.mkdir(parents=True, exist_ok=True)
    root = root.resolve()
    slug = safe_name(name)
    for n in range(1, 1000):
        candidate = root / (slug if n == 1 else f"{slug}-{n}")
        if candidate.resolve().parent != root:
            raise PipelineError(f"output name {name!r} escapes {root}")
        if not candidate.exists() and not candidate.is_symlink():
            candidate.mkdir()
            return candidate
    raise PipelineError(f"too many outputs named {slug} in {root}")


def run(request: Request, model: Model, say: Callable[[str], None] = print) -> Result:
    started = time.monotonic()
    if not request.known:
        raise PipelineError(
            "Give at least one known measurement, like --known 'hole diameter = 8 mm'. "
            "A photo has no scale: without one real size, every dimension is a guess."
        )
    photos = load_photos(request.photos)
    say(f"Read {len(photos)} photo(s); EXIF and location data removed.")

    # --- read ---------------------------------------------------------------------------------
    parts: list[str | Image] = [Image(p.jpeg, f"Photo {i + 1}:") for i, p in enumerate(photos)]
    parts.append(prompts.read_prompt(request.known, request.purpose, request.material, len(photos)))
    spec, _ = model.ask("read", prompts.READ_SYSTEM, parts, PartSpec)
    problems = spec.check()
    if problems:
        raise PipelineError("Grok's part spec is unusable: " + "; ".join(problems))
    say(f"Spec: {spec.name}, {len(spec.features)} features, {len(spec.dimensions())} dimensions.")

    out_dir = _output_dir(request.out_root, request.name or spec.name)
    rounds: list[RoundRecord] = []
    try:
        photo_dir = out_dir / "photos"
        photo_dir.mkdir()
        for photo in photos:
            (photo_dir / photo.name).write_bytes(photo.jpeg)

        # --- write --------------------------------------------------------------------------------
        program, _ = model.ask(
            "write",
            prompts.WRITE_SYSTEM,
            [prompts.write_prompt(spec, request.material)],
            CadProgram,
        )
        body = program.code
        header = prompts.header(spec.name, request.material, model.name, written_by_grok(model))

        bodies: dict[int, str] = {}
        reviews: dict[int, Review] = {}
        stress = [a for a in spec.stress_axes if a != "none"]
        for number in range(1, request.rounds + 1):
            round_dir = out_dir / "rounds" / str(number)
            record, body = _build_round(number, header, body, round_dir, model, say)
            rounds.append(record)
            if not record.built:
                break
            bodies[number] = body
            review = _review_round(
                number, spec, body, photos, round_dir, out_dir, record, model, request.material
            )
            check = analyze(
                load_mesh(round_dir / "part.stl"), request.material, request.bed, stress
            )
            review = _add_printability(review, check, request.material, record)
            reviews[number] = review
            say(
                f"Round {number}: {record.high} high, {record.medium} medium, "
                f"{len(review.mismatches) - record.high - record.medium} low mismatches."
            )
            if record.high == 0:
                record.next_step = "stop: no high-severity mismatches"
                break
            if number == request.rounds:
                record.next_step = f"stop: reached the round cap ({request.rounds})"
                break
            body, record.next_step, record.changes = _revise(number, body, review, model)
            say(f"Round {number} -> {number + 1}: {record.next_step}; " + "; ".join(record.changes))

        built = [r for r in rounds if r.built]
        if not built:
            _write_report(
                out_dir, _base_report(request, spec, photos, rounds, model, started) | {"ok": False}
            )
            raise PipelineError(f"no round built. Last error: {rounds[-1].error}")
        best = best_round(built)
        say(f"Keeping round {best.number}.")

        # --- finish -------------------------------------------------------------------------------
        best_dir = out_dir / "rounds" / str(best.number)
        for name in ("part.py", "part.step", "part.stl", "part.3mf"):
            shutil.copyfile(best_dir / name, out_dir / name)
        for (
            r
        ) in built:  # keep each round's source, STL and renders; the final STEP/3MF are at the top
            for name in ("part.step", "part.3mf"):
                (out_dir / "rounds" / str(r.number) / name).unlink(missing_ok=True)

        mesh = load_mesh(out_dir / "part.stl")
        views = render_views(mesh, out_dir / "renders", size=800)
        photo_views = render_photo_views(
            mesh, [v.model_dump() for v in spec.photo_views], len(photos), out_dir / "renders"
        )
        printability = analyze(mesh, request.material, request.bed, stress)
        say(
            f"Printability: {'printable' if printability.printable else 'needs attention'}; "
            f"{printability.estimate['grams']} g, about {printability.estimate['minutes']} min."
        )
        final_program = (out_dir / "part.py").read_text(encoding="utf-8")
        report = _base_report(request, spec, photos, rounds, model, started) | {
            "ok": True,
            "final_round": best.number,
            "parameters": [asdict(p) for p in find_parameters(final_program)],
            "renders": {k: str(v.relative_to(out_dir)) for k, v in views.items()},
            "photo_renders": {k: str(v.relative_to(out_dir)) for k, v in photo_views.items()},
            "outputs": {k: k for k in ("part.py", "part.step", "part.stl", "part.3mf")},
            "printability": printability.to_dict(),
        }
        _write_report(out_dir, report)
        from .report import write_html

        write_html(out_dir, report)
        say(f"Wrote {out_dir}")
        return Result(out_dir, report)
    except Exception as error:
        # Leave a record in the folder, so a failed run isn't an empty mystery.
        if not (out_dir / "report.json").exists():
            _write_report(
                out_dir,
                _base_report(request, spec, photos, rounds, model, started)
                | {"ok": False, "error": f"{type(error).__name__}: {error}"},
            )
        raise


def best_round(built: list[RoundRecord]) -> RoundRecord:
    """The round to keep: printable first, then the fewest high and medium mismatches, then the
    latest. A printable part that is a little off beats one that matches but can't be printed."""
    return min(built, key=lambda r: (r.printable is False, r.high, r.medium, -r.number))


def printability_mismatches(check: PrintReport, material: Material) -> list[Mismatch]:
    """Each failed printability check, as a high-severity mismatch for the revise step."""
    return [
        Mismatch(
            feature="printability",
            kind="wrong_size",
            severity="high",
            description=(
                f"Printability check '{c['name']}' failed ({c['value']}). {c['detail']} "
                f"Walls must be at least {format_number(material.min_wall_mm)} mm thick in "
                f"{material.name}, and the part must be one closed solid."
            ),
            parameter="",
            suggested_value_mm=None,
        )
        for c in check.checks
        if c["status"] == "fail"
    ]


def _add_printability(
    review: Review, check: PrintReport, material: Material, record: RoundRecord
) -> Review:
    record.printable = check.printable
    extra = printability_mismatches(check, material)
    if not extra:
        return review
    record.print_failures = [m.description for m in extra]
    record.high += len(extra)
    combined = review.model_copy(update={"mismatches": [*review.mismatches, *extra]})
    record.review = combined.model_dump()
    return combined


def _build_round(
    number: int, header: str, body: str, round_dir: Path, model: Model, say: Callable[[str], None]
) -> tuple[RoundRecord, str]:
    record = RoundRecord(number, built=False)
    for attempt in range(MAX_FIXES + 1):
        source = header + body
        try:
            result = run_program(source, round_dir)
        except SandboxError as error:
            ok, message, seconds = False, str(error), 0.0
        else:
            ok, message, seconds = result.ok, result.error, result.seconds
            if record.network_isolation != result.network_isolation:
                record.network_isolation = result.network_isolation
                if result.network_isolation == "none":
                    say(
                        "Warning: no network isolation for the build (neither unshare nor "
                        "sandbox-exec works here); the other sandbox layers still apply."
                    )
        record.build_seconds += seconds
        if ok:
            (round_dir / "part.py").write_text(source, encoding="utf-8")
            record.built, record.fixes, record.error = True, attempt, ""
            say(
                f"Round {number}: built in {seconds:.1f} s"
                + (f" after {attempt} fix(es)" if attempt else "")
                + "."
            )
            return record, body
        record.error = message
        say(f"Round {number}: build failed: {message.splitlines()[0][:160]}")
        if attempt == MAX_FIXES:
            break
        fixed, _ = model.ask(
            f"fix-{number}-{attempt + 1}",
            prompts.WRITE_SYSTEM,
            [prompts.fix_prompt(body, error_in_body(message, header, body))],
            CadProgram,
            effort="low",
        )
        body = fixed.code
    record.fixes = MAX_FIXES
    round_dir.mkdir(parents=True, exist_ok=True)
    (round_dir / "part.py").write_text(header + body, encoding="utf-8")
    return record, body


def error_in_body(error: str, header: str, body: str) -> str:
    """The build error as Grok should read it: it wrote only the body, but the error counts
    lines of part.py, header included. Renumber each line reference to the body's, and quote
    the first one, since build123d's own messages ("Expected floats") rarely say where."""
    offset = header.count("\n")
    lines = body.splitlines()
    quoted: list[str] = []

    def renumber(match: re.Match[str]) -> str:
        n = int(match.group(2)) - offset
        if not 1 <= n <= len(lines):
            return match.group(0)
        if not quoted:
            quoted.append(f"Line {n} of the body is: {lines[n - 1].strip()}")
        return f"line {n}"

    text = re.sub(r"(?:part\.py )?(line )(\d+)", renumber, error)
    return "\n".join([text, *quoted])


def _review_round(
    number: int,
    spec: PartSpec,
    body: str,
    photos: list[Photo],
    round_dir: Path,
    out_dir: Path,
    record: RoundRecord,
    model: Model,
    material: Material,
) -> Review:
    mesh = load_mesh(round_dir / "part.stl")
    sheet_path = round_dir / "sheet.png"
    contact_sheet(mesh, 480).save(sheet_path)
    record.renders["sheet"] = str(sheet_path.relative_to(out_dir))
    parts: list[str | Image] = []
    views = render_photo_views(
        mesh, [v.model_dump() for v in spec.photo_views], len(photos), round_dir
    )
    for key, path in views.items():
        record.renders[key] = str(path.relative_to(out_dir))
    matched = sorted(int(key.split("-")[1]) for key in views)
    for i, photo in enumerate(photos, start=1):
        parts.append(Image(photo.jpeg, f"Photo {i} of the real part:"))
        if i in matched:
            parts.append(
                Image(
                    _jpeg(round_dir / f"view-photo-{i}.png"),
                    f"The model, seen from about the angle of photo {i}:",
                )
            )
    parts.append(Image(_jpeg(sheet_path), "Four views of the model (front, right, top, iso):"))
    (x0, y0, z0), (x1, y1, z1) = (map(float, corner) for corner in mesh.bounds)
    bounds = ((x0, y0, z0), (x1, y1, z1))
    parts.append(prompts.review_prompt(spec, body, matched, bounds, material))
    review, _ = model.ask(f"review-{number}", prompts.REVIEW_SYSTEM, parts, Review)
    record.review = review.model_dump()
    record.high = len(review.high())
    record.medium = sum(1 for m in review.mismatches if m.severity == "medium")
    return review


def _revise(number: int, body: str, review: Review, model: Model) -> tuple[str, str, list[str]]:
    """The next round's body, how it was made, and the list of changes."""
    important = [m for m in review.mismatches if m.severity in ("high", "medium")]
    current = {p.name: p.value for p in find_parameters(body)}
    if important and all(
        m.parameter in current and m.suggested_value_mm is not None for m in important
    ):
        changes = {m.parameter: float(m.suggested_value_mm or 0) for m in important}
        notes = [
            f"{name} {format_number(current[name])} -> {format_number(value)} mm"
            for name, value in changes.items()
        ]
        return set_parameters(body, changes), "parameters (no model call)", notes
    revision, _ = model.ask(
        f"revise-{number}",
        prompts.WRITE_SYSTEM,
        [prompts.revise_prompt(body, review)],
        Revision,
        effort="low",
    )
    return revision.code, "model revision", revision.changes


def _base_report(
    request: Request,
    spec: PartSpec,
    photos: list[Photo],
    rounds: list[RoundRecord],
    model: Model,
    started: float,
) -> dict[str, object]:
    total = Usage()
    steps = []
    for exchange in model.log:
        total.add(exchange.usage)
        steps.append({"step": exchange.step, **asdict(exchange.usage)})
    return {
        "name": spec.name,
        "created": datetime.now(UTC).isoformat(timespec="seconds"),
        "model": model.name,
        "replayed_from_fixtures": isinstance(model, ReplayModel),
        "written_with_grok": written_by_grok(model),
        "material": request.material.to_dict(),
        "bed_mm": list(request.bed),
        "known": [{"what": k.what, "value_mm": k.value_mm, "text": k.text} for k in request.known],
        "purpose": request.purpose,
        "photos": [f"photos/{p.name}" for p in photos],
        "spec": spec.model_dump(),
        "rounds": [asdict(r) for r in rounds],
        "network_isolation": next(
            (r.network_isolation for r in rounds if r.network_isolation), "not run"
        ),
        "usage": {"steps": steps, "total": asdict(total)},
        "seconds": round(time.monotonic() - started, 1),
    }


def _write_report(out_dir: Path, report: dict[str, object]) -> None:
    (out_dir / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
