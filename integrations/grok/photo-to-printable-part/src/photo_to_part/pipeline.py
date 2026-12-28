"""Photos and one measurement in; a parametric part, its files, and a report out.

read      Grok looks at the photos and returns a PartSpec.
write     Grok turns the spec into a build123d program body.
build     The sandbox runs it; on an error, Grok fixes it (up to 2 tries).
fit       The model's edges are slid onto the edges in the photos, which corrects the
          camera angles and every size the photos show; no model call (see fit.py).
review    The renders go back to Grok next to the photos; it lists mismatches.
          Each round's printability is checked too, and a failed check is added
          as a high-severity mismatch, so a thin wall or a broken mesh gets fixed.
revise    If every important mismatch is a parameter change, apply those
          numbers directly. Otherwise Grok rewrites the body. Repeat.
finish    Keep the best round (printable first), write the outputs.
"""

from __future__ import annotations

import io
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
from .fit import fit
from .grok import (
    ApiError,
    BudgetExceededError,
    CallTimedOutError,
    Image,
    Model,
    ReplayModel,
    Usage,
    write_answer,
    written_by_grok,
)
from .materials import Material
from .params import (
    Known,
    find_parameters,
    format_number,
    safe_name,
    set_comments,
    set_parameters,
)
from .photos import Photo, load_photos
from .printability import Report as PrintReport
from .printability import analyze, turned_for_printing
from .render import (
    contact_sheet,
    crop_like_render,
    load_mesh,
    outline_box,
    render_photo_views,
    render_views,
)
from .sandbox import SandboxError, run_program
from .spec import CadProgram, Mismatch, PartSpec, Review, Revision

MAX_FIXES = 2
# What can stop a live run between steps. Whatever was built by then is still finished and kept.
STOPS = (BudgetExceededError, ApiError, CallTimedOutError)
DEFAULT_ROUNDS = 3
ANSWERS = "answers"
MODEL_REVISION = "model revision"
UNCONFIRMED = "; the model did not match the photos closely enough to confirm it"


PRINT_STL = "part-print.stl"  # part.stl, turned the way the report says to print it
OUTPUTS = ("part.py", "part.step", "part.stl", "part.3mf", PRINT_STL)


class PipelineError(RuntimeError):
    pass


@dataclass
class Request:
    photos: list[Path]
    known: list[Known]
    material: Material
    bed: tuple[float, float, float]
    printer: str = ""  # an id from printers.py, when the bed came from one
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
    wall_notes: list[str] = field(default_factory=list)  # suggested walls raised to the minimum
    fit: dict[str, Any] | None = None  # what fitting the model to the photos changed
    fit_notes: list[str] = field(default_factory=list)  # suggestions a fitted size overruled


@dataclass
class Result:
    out_dir: Path
    report: dict[str, Any]


def _jpeg(image: PILImage.Image) -> bytes:
    buffer = io.BytesIO()
    image.convert("RGB").save(buffer, "JPEG", quality=90)
    return buffer.getvalue()


def _jpeg_file(path: Path) -> bytes:
    with PILImage.open(path) as image:
        return _jpeg(image)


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


def read_parts(
    photos: list[Photo], known: list[Known], purpose: str, material: Material
) -> list[str | Image]:
    """What the read step sends: each photo, then the prompt."""
    parts: list[str | Image] = [
        Image(photo.jpeg, f"Photo {i}:") for i, photo in enumerate(photos, start=1)
    ]
    sizes = [(p.width, p.height) for p in photos]
    parts.append(prompts.read_prompt(known, purpose, material, sizes))
    return parts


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
    parts = read_parts(photos, request.known, request.purpose, request.material)
    spec, _ = model.ask("read", prompts.READ_SYSTEM, parts, PartSpec)
    spec.settle()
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

        stress = [a for a in spec.stress_axes if a != "none"]
        stopped = ""
        try:
            for number in range(1, request.rounds + 1):
                round_dir = out_dir / "rounds" / str(number)
                record, body = _build_round(number, header, body, round_dir, model, say)
                rounds.append(record)
                if not record.built:
                    break
                if number == 1 or record.fixes or rounds[-2].next_step == MODEL_REVISION:
                    body = _fit_round(
                        header, body, spec, photos, round_dir, request.material, record, say
                    )
                check = analyze(
                    load_mesh(round_dir / "part.stl"), request.material, request.bed, stress
                )
                record.printable = check.printable
                review = _review_round(
                    number, spec, body, photos, round_dir, out_dir, record, model, request.material
                )
                review = _add_printability(review, check, request.material, record)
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
                say(
                    f"Round {number} -> {number + 1}: {record.next_step}; "
                    + "; ".join(record.changes)
                )
        except STOPS as stop:
            if not any(r.built for r in rounds):
                raise
            # A round is built and paid for: finish with it rather than throw it away.
            stopped = str(stop)
            _save_answers(out_dir, model)
            say(f"Stopped early: {stopped}")

        built = [r for r in rounds if r.built]
        if not built:
            _write_report(
                out_dir, _base_report(request, spec, photos, rounds, model, started) | {"ok": False}
            )
            raise PipelineError(f"no round built. Last error: {rounds[-1].error}")
        best = best_round(built)
        unreviewed = best.review is None
        say(f"Keeping round {best.number}" + (", not yet reviewed." if unreviewed else "."))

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
        if printability.bigger_bed:
            say(printability.bigger_bed)
        turned_for_printing(mesh, printability.best, request.bed).export(out_dir / PRINT_STL)
        final_program = (out_dir / "part.py").read_text(encoding="utf-8")
        report = _base_report(request, spec, photos, rounds, model, started) | {
            "ok": True,
            "stopped": stopped,
            "to_measure": [d.model_dump() for d in spec.to_measure()],
            "final_round": best.number,
            "parameters": [asdict(p) for p in find_parameters(final_program)],
            "renders": {k: str(v.relative_to(out_dir)) for k, v in views.items()},
            "photo_renders": {k: str(v.relative_to(out_dir)) for k, v in photo_views.items()},
            "outputs": {k: k for k in OUTPUTS},
            "printability": printability.to_dict(),
        }
        _write_report(out_dir, report)
        from .report import write_html

        write_html(out_dir, report)
        say(f"Wrote {out_dir}")
        return Result(out_dir, report)
    except Exception as error:
        # Leave a record in the folder, so a failed run isn't an empty mystery, and the answers
        # already paid for, so it can go on with --record DIR --resume.
        _save_answers(out_dir, model)
        if not (out_dir / "report.json").exists():
            _write_report(
                out_dir,
                _base_report(request, spec, photos, rounds, model, started)
                | {"ok": False, "error": f"{type(error).__name__}: {error}"},
            )
        if (out_dir / ANSWERS).is_dir():
            error.out_dir = out_dir  # type: ignore[attr-defined]  # so the CLI can say where
        raise


def _save_answers(out_dir: Path, model: Model) -> None:
    """Keep a stopped live run's answers in ``out_dir/answers``, for ``--record DIR --resume``."""
    if not isinstance(model, ReplayModel):
        for exchange in model.log:
            write_answer(out_dir / ANSWERS, model.name, exchange)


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


def _fit_round(
    header: str,
    body: str,
    spec: PartSpec,
    photos: list[Photo],
    round_dir: Path,
    material: Material,
    record: RoundRecord,
    say: Callable[[str], None],
) -> str:
    """Correct the sizes and camera angles against the photos' edges, and build again with them.

    Changes ``spec`` to match, so the review, the renders and the report all use the new
    numbers. Returns the body to go on with: the same one when nothing could be settled."""
    started = time.monotonic()
    images = []
    for photo in photos:
        with PILImage.open(io.BytesIO(photo.jpeg)) as image:
            images.append(image.convert("RGB"))
    found = fit(header + body, len(header), spec, images)
    record.fit = {
        "used": not found.note,
        "note": found.note,
        "on_edge": round(found.on_edge, 3),
        "changes": [],
        "unmatched_photos": found.off,
    }
    if found.note:
        say(f"Round {record.number}: sizes not fitted to the photos: {found.note}.")
        if found.off:  # it was tried, and no photo bears the readings out
            for dim in spec.dimensions():
                if dim.source == "derived" and not dim.basis.endswith(UNCONFIRMED):
                    dim.confidence = min(dim.confidence, 0.45)
                    dim.basis += UNCONFIRMED
        return body
    before = {p.name: p.value for p in find_parameters(body)}
    changes: dict[str, float] = {}
    notes: list[str] = []
    settled, doubted = found.settled(), found.doubted(before)
    for name in sorted(settled):
        old, new, sigma = before[name], found.values[name], found.sigma[name]
        if name in walls(body) and 0 < new < material.min_wall_mm:
            new = max(new, material.min_wall_mm)  # the photo can show a wall too thin to print
        # Leave a number alone when the photos agree with it: 8 mm is likelier than 7.93.
        if old and abs(new / old - 1) <= max(0.03, sigma):
            continue
        changes[name] = round(new, 1) if abs(new) >= 3 else round(new, 2)
        notes.append(f"{name} {format_number(old)} -> {format_number(changes[name])} mm")

    if changes:
        fitted = set_comments(
            set_parameters(body, changes),
            {n: f"{prompts.FITTED}' edges; read as {format_number(before[n])}" for n in changes},
        )
        was = load_mesh(round_dir / "part.stl").extents
        try:
            result = run_program(header + fitted, round_dir)
            ok = result.ok
        except SandboxError:
            ok = False
        if not ok:  # put back the build that worked
            run_program(header + body, round_dir)
            record.fit |= {"used": False, "note": "the part did not build at the fitted sizes"}
            say(f"Round {record.number}: the part did not build at the fitted sizes; kept as read.")
            return body
        body = fitted
        (round_dir / "part.py").write_text(header + body, encoding="utf-8")
        now = load_mesh(round_dir / "part.stl").extents
        for axis, grew in zip("xyz", now / was, strict=True):
            size = getattr(spec.overall_mm, axis) * float(grew)
            setattr(spec.overall_mm, axis, round(size, 1))
    for dim in spec.dimensions():
        if dim.source == "measured" or dim.name not in found.sigma:
            continue
        sigma = found.sigma[dim.name]
        if dim.name in settled:
            dim.basis = f"{prompts.FITTED}' edges, to about {max(sigma, 0.01):.0%}" + (
                f"; first read as {format_number(before[dim.name])} mm"
                if dim.name in changes
                else ""
            )
            dim.source = "derived"
            dim.confidence = round(max(0.6, 0.95 - 5 * sigma), 2)
            dim.value_mm = changes.get(dim.name, before[dim.name])
        elif dim.name in found.unseen and dim.source == "derived":
            # Moving it changes next to nothing in any photo, so the reading was a guess.
            dim.source, dim.confidence = "assumed", min(dim.confidence, 0.3)
            dim.basis += "; the photos don't settle it"
        elif dim.name in doubted and dim.source == "derived":
            dim.confidence = min(dim.confidence, 0.3)
            dim.basis += (
                f"; but the edges in the photos suggest about {found.values[dim.name]:.2g} mm"
            )
    fitted_views = {v.photo: v for v in found.views}
    spec.photo_views = [fitted_views.get(v.photo, v) for v in spec.photo_views]
    record.fit |= {"changes": notes, "seconds": round(time.monotonic() - started, 1)}
    say(
        f"Round {record.number}: fitted to the photos ({found.on_edge:.0%} of its edges on edges "
        f"there); " + ("; ".join(notes) if notes else "no size needed to change") + "."
    )
    return body


def walls(body: str) -> set[str]:
    return {p.name for p in find_parameters(body) if THICKNESS.search(p.name)}


def keep_fitted_sizes(review: Review, spec: PartSpec, notes: list[str]) -> Review:
    """Drop the review's changes to sizes that were measured against the photos. A review judges
    by eye: live, one moved a washer's thickness from 2 to 3 to 1.6 mm in three rounds."""
    fitted = {d.name for d in spec.dimensions() if d.basis.startswith(prompts.FITTED)}
    kept = []
    for m in review.mismatches:
        if m.parameter in fitted and m.suggested_value_mm is not None:
            notes.append(f"the review asked for {m.parameter} = {m.suggested_value_mm:g} mm")
        else:
            kept.append(m)
    return review.model_copy(update={"mismatches": kept})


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
    by_photo = {v.photo: v for v in spec.photo_views}
    outlines = []
    unmatched = record.fit.get("unmatched_photos", []) if record.fit else []
    for i, photo in enumerate(photos, start=1):
        parts.append(Image(photo.jpeg, f"Photo {i} of the real part:"))
        view = by_photo.get(i)
        if i not in matched or view is None:
            continue
        if view.part_box is not None:
            box = view.part_box
            corners = (box.left, box.top, box.right, box.bottom)
            with PILImage.open(io.BytesIO(photo.jpeg)) as image:
                cut = crop_like_render(image, corners)
            if cut is not None:
                parts.append(Image(_jpeg(cut), f"Photo {i}, cropped and scaled like the render:"))
                width, height = outline_box(mesh, view.azimuth_deg, view.elevation_deg)
                outlines.append(
                    prompts.Outline(
                        i, (box.right - box.left) / (box.bottom - box.top), width / height
                    )
                )
        parts.append(
            Image(
                _jpeg_file(round_dir / f"view-photo-{i}.png"),
                f"The model, seen from about the angle of photo {i}:",
            )
        )
    parts.append(Image(_jpeg_file(sheet_path), "Four views of the model (front, right, top, iso):"))
    (x0, y0, z0), (x1, y1, z1) = (map(float, corner) for corner in mesh.bounds)
    bounds = ((x0, y0, z0), (x1, y1, z1))
    parts.append(prompts.review_prompt(spec, body, matched, bounds, material, outlines, unmatched))
    review, _ = model.ask(f"review-{number}", prompts.REVIEW_SYSTEM, parts, Review)
    review = keep_fitted_sizes(review, spec, record.fit_notes)
    review = keep_walls_printable(review, body, material, record.wall_notes)
    record.review = review.model_dump()
    record.high = len(review.high())
    record.medium = sum(1 for m in review.mismatches if m.severity == "medium")
    return review


THICKNESS = re.compile(r"(^|_)(t|thick|thickness|wall|lip|rib|web|skin)(_|$)")


def keep_walls_printable(
    review: Review, body: str, material: Material, notes: list[str] | None = None
) -> Review:
    """Raise any suggested wall under the material's minimum to that minimum, whatever the
    review asked for, and drop the mismatch when that leaves nothing to change. The review
    prompt says the same, but a suggestion is applied without another model call, so the rule
    is enforced here too."""
    current = {p.name: p.value for p in find_parameters(body)}
    kept = []
    for m in review.mismatches:
        value = m.suggested_value_mm
        thin = value is not None and 0 < value < material.min_wall_mm
        if thin and THICKNESS.search(m.parameter):
            if notes is not None:
                notes.append(
                    f"the review asked for {m.parameter} = {value:g} mm, under the "
                    f"{format_number(material.min_wall_mm)} mm minimum wall in {material.name}"
                )
            if current.get(m.parameter, 0.0) == material.min_wall_mm:
                continue
            m = m.model_copy(update={"suggested_value_mm": material.min_wall_mm})
        kept.append(m)
    return review.model_copy(update={"mismatches": kept})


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
    return revision.code, MODEL_REVISION, revision.changes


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
        "printer": request.printer,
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
