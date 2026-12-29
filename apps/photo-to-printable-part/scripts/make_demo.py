"""Make the demo video and screenshots from a finished run's output folder.

    python scripts/make_demo.py output/knob

The video follows one run from start to finish: the photo and the one
measurement, what Grok read, the build123d code it wrote with the model it
builds, every round's render next to the photo with the mismatches Grok found
and the fix that was applied, the final part turning, the part on a print bed
with the printability checks, and the files. Everything shown comes from the
run's own files (report.json, rounds/<n>/part.py and part.stl, photos/), so a
replayed run is labelled as one. Frames are piped straight to ffmpeg, so
nothing large is written to disk. Needs ffmpeg on PATH.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import textwrap
from collections.abc import Callable, Sequence
from functools import cache
from pathlib import Path
from typing import Any, cast

import numpy as np
import trimesh
from PIL import Image, ImageDraw, ImageFont

from photo_to_part.render import Camera, load_mesh, render

W, H, FPS = 1920, 1080, 30
BG = (14, 17, 22)
PANEL = (24, 29, 37)
INK = (236, 239, 243)
MUTED = (139, 148, 160)
ACCENT = (255, 138, 61)
GOOD = (86, 211, 128)
WARN = (240, 190, 70)
BAD = (240, 92, 92)
PART_RGB = (232, 128, 58)
PART = np.array(PART_RGB, dtype=np.float32)
BED = np.array([52, 56, 64], dtype=np.float32)
FIX_WORDS = {
    "parameters": "Grok's corrected sizes applied to the code",
    "model revision": "Grok rewrote the code",
}
BED_CAMERA = Camera(35, 38, perspective=True, fov_deg=35)
SOURCE_COLORS = {"measured": GOOD, "derived": (110, 170, 255), "assumed": WARN}
SEVERITY_COLORS = {"high": BAD, "medium": WARN, "low": MUTED}
STATUS_COLORS = {"pass": GOOD, "warn": WARN, "fail": BAD}

FONT_FILES = {
    "sans": [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/Library/Fonts/Arial.ttf",
    ],
    "bold": [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/Library/Fonts/Arial Bold.ttf",
    ],
    "mono": [
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
        "/System/Library/Fonts/Menlo.ttc",
        "/System/Library/Fonts/Monaco.ttf",
    ],
}

Font = ImageFont.FreeTypeFont | ImageFont.ImageFont


@cache
def font(size: int, kind: str = "sans") -> Font:
    for path in FONT_FILES[kind]:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default(size=size)


def text_width(text: str, face: Font) -> int:
    return int(ImageDraw.Draw(Image.new("RGB", (1, 1))).textlength(text, font=face))


# ---------------------------------------------------------------- drawing helpers


def canvas(step: str, title: str, label: str) -> Image.Image:
    """A dark frame with a step tag, a title, and the run label along the bottom."""
    image = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(image)
    x = 72
    if step:
        draw.text((x, 58), step.upper(), fill=ACCENT, font=font(26, "bold"))
    draw.text((x, 96), title, fill=INK, font=font(52, "bold"))
    if label:
        draw.text((x, H - 56), label, fill=MUTED, font=font(24))
    return image


def fit(image: Image.Image, box: tuple[int, int]) -> Image.Image:
    copy = image.convert("RGB")
    copy.thumbnail(box, Image.Resampling.LANCZOS)
    return copy


def rounded(image: Image.Image, radius: int = 18) -> tuple[Image.Image, Image.Image]:
    mask = Image.new("L", image.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, *image.size), radius, fill=255)
    return image, mask


def paste_card(
    frame: Image.Image, image: Image.Image, box: tuple[int, int, int, int], caption: str = ""
) -> None:
    """Fit ``image`` into ``box`` (x, y, w, h), centred, with rounded corners and a caption."""
    x, y, w, h = box
    small = fit(image, (w, h - (44 if caption else 0)))
    picture, mask = rounded(small)
    px = x + (w - small.width) // 2
    frame.paste(picture, (px, y), mask)
    if caption:
        ImageDraw.Draw(frame).text((px, y + small.height + 12), caption, fill=MUTED, font=font(24))


def chip(
    draw: ImageDraw.ImageDraw,
    xy: tuple[int, int],
    text: str,
    color: tuple[int, int, int],
    size: int = 24,
) -> int:
    """A pill with ``text``; returns its right edge."""
    face = font(size, "bold")
    x, y = xy
    width = text_width(text, face) + 28
    draw.rounded_rectangle(
        (x, y, x + width, y + size + 18), (size + 18) // 2, outline=color, width=2
    )
    draw.text((x + 14, y + 7), text, fill=color, font=face)
    return x + width


def wrap_lines(
    draw: ImageDraw.ImageDraw,
    text: str,
    xy: tuple[int, int],
    width: int,
    face: Font,
    fill: tuple[int, int, int] = INK,
    gap: float = 1.4,
) -> int:
    """Draw ``text`` wrapped to ``width`` pixels; returns the y below it."""
    x, y = xy
    size = getattr(face, "size", 20)
    words, line = text.split(), ""
    for word in words:
        trial = f"{line} {word}".strip()
        if line and text_width(trial, face) > width:
            draw.text((x, y), line, fill=fill, font=face)
            y += int(size * gap)
            line = word
        else:
            line = trial
    if line:
        draw.text((x, y), line, fill=fill, font=face)
        y += int(size * gap)
    return y


def ease(t: float) -> float:
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- code


KEYWORDS = r"\b(with|as|for|in|if|else|def|return|import|from|and|or|not|True|False|None)\b"
TOKEN = re.compile(rf"(?P<kw>{KEYWORDS})|(?P<num>\b\d+(?:\.\d+)?\b)|(?P<str>\"[^\"]*\"|'[^']*')")


def draw_code_line(
    draw: ImageDraw.ImageDraw, xy: tuple[float, float], line: str, size: int
) -> None:
    """One line of Python with comments, keywords, numbers and strings coloured."""
    face = font(size, "mono")
    code, _, comment = line.partition("#")
    x, y = xy
    pos = 0
    for match in TOKEN.finditer(code):
        plain = code[pos : match.start()]
        draw.text((x, y), plain, fill=INK, font=face)
        x += text_width(plain, face)
        kind = match.lastgroup
        color = {"kw": (198, 146, 255), "num": ACCENT, "str": GOOD}.get(kind or "", INK)
        draw.text((x, y), match.group(), fill=color, font=face)
        x += text_width(match.group(), face)
        pos = match.end()
    draw.text((x, y), code[pos:], fill=INK, font=face)
    x += text_width(code[pos:], face)
    if "#" in line:
        draw.text((x, y), "#" + comment, fill=MUTED, font=face)


def code_body(source: str) -> list[str]:
    """part.py without its docstring and imports: the clearance table, parameters and model."""
    lines = source.splitlines()
    start = next((i for i, line in enumerate(lines) if line.startswith("# Fit clearances")), 0)
    return [line.rstrip() for line in lines[start:]]


# ---------------------------------------------------------------- 3D


def photo_camera(views: dict[int, dict[str, Any]]) -> Camera:
    """The camera Grok estimated for photo 1, or a three-quarter view."""
    view = views.get(1, {"azimuth_deg": 35.0, "elevation_deg": 25.0})
    return Camera(float(view["azimuth_deg"]), float(view["elevation_deg"]), perspective=True)


def view_of(mesh: trimesh.Trimesh, camera: Camera, size: int) -> Image.Image:
    return render(mesh, camera, size, color=PART_RGB, background=PANEL)


def on_bed(
    mesh: trimesh.Trimesh, rotation: list[list[float]]
) -> tuple[trimesh.Trimesh, np.ndarray]:
    """The part turned to its suggested pose, standing on a bed plate, with per-face colours."""
    part = mesh.copy()
    matrix = np.eye(4)
    matrix[:3, :3] = np.asarray(rotation)
    part.apply_transform(matrix)
    part.apply_translation(-np.array([*part.bounds.mean(axis=0)[:2], part.bounds[0][2]]))
    size = float(max(part.extents[:2])) * 1.3
    bed = trimesh.creation.box((size, size, 1.0))
    bed.apply_translation((0, 0, -0.5))
    both = cast(trimesh.Trimesh, trimesh.util.concatenate([part, bed]))
    colors = np.vstack([np.tile(PART, (len(part.faces), 1)), np.tile(BED, (len(bed.faces), 1))])
    return both, colors


# ---------------------------------------------------------------- video


class Video:
    def __init__(self, path: Path) -> None:
        self.process = subprocess.Popen(
            [
                "ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-c:v", "libx264",
                "-pix_fmt", "yuv420p", "-crf", "20", "-preset", "slow",
                "-movflags", "+faststart", str(path),
            ],
            stdin=subprocess.PIPE,
        )  # fmt: skip
        self.frames = 0
        self.last: Image.Image | None = None

    def put(self, image: Image.Image) -> None:
        assert self.process.stdin is not None
        self.process.stdin.write(image.convert("RGB").tobytes())
        self.frames += 1
        self.last = image

    def hold(self, image: Image.Image, seconds: float) -> None:
        for _ in range(round(seconds * FPS)):
            self.put(image)

    def cut(self, image: Image.Image, seconds: float, fade: float = 0.35) -> None:
        """Cross-fade from the last frame into ``image``, then hold it."""
        steps = round(fade * FPS) if self.last is not None else 0
        for i in range(steps):
            assert self.last is not None
            self.put(Image.blend(self.last.convert("RGB"), image.convert("RGB"), (i + 1) / steps))
        self.hold(image, max(seconds - fade, 0))

    def animate(self, draw: Callable[[float], Image.Image], seconds: float) -> None:
        """Frames from ``draw(t)`` with t going 0 to 1; the first one fades in."""
        total = round(seconds * FPS)
        for i in range(total):
            frame = draw(i / max(total - 1, 1))
            if i == 0 and self.last is not None:
                self.cut(frame, 0.35)
            else:
                self.put(frame)

    def close(self) -> None:
        assert self.process.stdin is not None
        self.process.stdin.close()
        if self.process.wait() != 0:
            raise SystemExit("ffmpeg failed")


# ---------------------------------------------------------------- scenes


def minutes(seconds: float) -> str:
    return f"{seconds / 60:.0f} min" if seconds >= 90 else f"{seconds:.0f} s"


def run_label(report: dict[str, Any]) -> str:
    total = report["usage"]["total"]
    if report.get("replayed_from_fixtures") and not report.get("written_with_grok"):
        return "Replay of hand-written answers, not Grok output"
    calls = len(report["usage"]["steps"])
    if report.get("replayed_from_fixtures"):
        cost = f"${total['cost_usd']:.2f} reported by the API when recorded"
        what = f"Live {report['model']} run, replayed from its recording"
        return f"{what}  ·  {calls} Grok calls  ·  {cost}"
    grok_seconds = sum(s.get("seconds", 0.0) for s in report["usage"]["steps"])
    parts = [f"Live run with {report['model']}", f"{calls} Grok calls"]
    if total.get("cost_source") != "estimate":
        parts.append(f"${total['cost_usd']:.2f} reported by the API")
    if grok_seconds:
        parts.append(f"{minutes(grok_seconds)} of Grok time, sped up")
    return "  ·  ".join(parts)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path, help="an output/<name> folder")
    parser.add_argument("--out", type=Path, default=Path("docs"))
    parser.add_argument("--label", default="", help="bottom line (default: from report.json)")
    parser.add_argument("--credit", default="", help="photo credit shown under the photo")
    args = parser.parse_args()
    run: Path = args.run
    report: dict[str, Any] = json.loads((run / "report.json").read_text())
    spec, rounds, check = report["spec"], report["rounds"], report["printability"]
    args.out.mkdir(parents=True, exist_ok=True)
    label = args.label or run_label(report)
    photos = [Image.open(run / p).convert("RGB") for p in report["photos"]]
    views = {int(v["photo"]): v for v in spec.get("photo_views", [])}
    built = [r for r in rounds if r["built"]]  # a round that failed to build has no mesh
    meshes = {r["number"]: load_mesh(run / f"rounds/{r['number']}/part.stl") for r in built}
    final = load_mesh(run / "part.stl")
    video = Video(args.out / "demo.mp4")

    # 1. The input: a photo and one size.
    frame = canvas("", "A photo and one measurement", label)
    draw = ImageDraw.Draw(frame)
    width = 1040 if len(photos) == 1 else 520
    for i, photo in enumerate(photos[:2]):
        paste_card(frame, photo, (72 + i * (width + 24), 200, width, 760), f"Photo {i + 1}")
    if args.credit:
        draw.text((72, 1000 - 30), args.credit, fill=MUTED, font=font(20))
    x0 = 1240
    y = 230
    draw.text((x0, y), "Known size", fill=MUTED, font=font(28))
    for known in report["known"]:
        y = wrap_lines(draw, known["text"], (x0, y + 44), 600, font(44, "bold"), ACCENT, 1.25)
    y += 40
    draw.text((x0, y), "For", fill=MUTED, font=font(28))
    y = wrap_lines(draw, report.get("purpose") or spec["purpose"], (x0, y + 44), 600, font(32))
    y += 40
    draw.text((x0, y), "Material", fill=MUTED, font=font(28))
    draw.text((x0, y + 44), report["material"]["name"], fill=INK, font=font(32, "bold"))
    video.cut(frame, 4.5)

    # 2. What Grok read, one dimension at a time.
    dims = [d for f in spec["features"] for d in f["dimensions"]]
    shown = dims[:14]

    def read_frame(t: float) -> Image.Image:
        frame = canvas("1 · Grok reads the photo", spec["name"], label)
        draw = ImageDraw.Draw(frame)
        paste_card(frame, photos[0], (72, 200, 560, 560))
        wrap_lines(draw, spec["purpose"], (72, 780), 560, font(24), MUTED, 1.35)
        count = min(len(shown), int(t * 1.6 * len(shown)) + 1)
        y = 200
        for d in shown[:count]:
            color = SOURCE_COLORS.get(d["source"], MUTED)
            draw.text((700, y), d["name"], fill=INK, font=font(28, "mono"))
            draw.text((1100, y), f"{d['value_mm']:g} mm", fill=ACCENT, font=font(28, "bold"))
            chip(draw, (1290, y - 6), d["source"], color, 20)
            basis = textwrap.shorten(d["basis"], 42, placeholder="…")
            draw.text((1450, y + 2), basis, fill=MUTED, font=font(22))
            y += 56
        if len(dims) > len(shown):
            draw.text((700, y + 8), f"+ {len(dims) - len(shown)} more", fill=MUTED, font=font(24))
        return frame

    video.animate(read_frame, 7.0)

    # 3. The code Grok wrote, typing out, then the part it builds.
    first = built[0] if built else None
    if first is not None:
        body = code_body((run / f"rounds/{first['number']}/part.py").read_text())
        model_view = view_of(meshes[first["number"]], photo_camera(views), 620)
        rows = 28
        fixes = int(first.get("fixes") or 0)

        def code_frame(t: float) -> Image.Image:
            frame = canvas(
                "2 · Grok writes the CAD code", "build123d, every size a named number", label
            )
            draw = ImageDraw.Draw(frame)
            draw.rounded_rectangle((72, 190, 1180, 1000), 18, fill=PANEL)
            typed = min(len(body), int(ease(t / 0.72) * len(body)) + 1)
            top = max(0, typed - rows)
            for i, line in enumerate(body[top:typed]):
                draw_code_line(draw, (100, 214 + i * 27.5), line[:80], 22)
            if t > 0.74:
                k = ease((t - 0.74) / 0.12)
                faded = Image.blend(Image.new("RGB", model_view.size, PANEL), model_view, k)
                paste_card(frame, faded, (1220, 190, 640, 640))
                note = "Built in a sandbox"
                if fixes:
                    note += f" after {fixes} fix{'es' if fixes > 1 else ''} by Grok"
                draw.text((1230, 860), note, fill=GOOD, font=font(30, "bold"))
                draw.text((1230, 908), "STEP · STL · 3MF", fill=MUTED, font=font(26))
            return frame

        video.animate(code_frame, 9.0)

    # 4. Every round: the render from the photo's angle next to the photo, and the fix.
    for r in built:
        review = r.get("review") or {}
        number = r["number"]
        render_now = view_of(meshes[number], photo_camera(views), 760)
        mismatches = [m for m in review.get("mismatches", []) if m.get("severity") != "low"]
        mismatches = mismatches or review.get("mismatches", [])[:1]
        # A round that fails a printability check gets it back as a high-severity mismatch.
        failed = [
            {
                "severity": "high",
                "feature": "won't print",
                "description": text.split(". ")[0].replace("Printability check ", "") + ".",
            }
            for text in r.get("print_failures") or []
        ]
        mismatches = mismatches[: 3 - min(len(failed), 1)] + failed[:1]
        fix_line = r.get("next_step") or ""
        changes = r.get("changes") or []

        def round_frame(
            t: float,
            r: dict[str, Any] = r,
            render_now: Image.Image = render_now,
            mismatches: list[dict[str, Any]] = mismatches,
            review: dict[str, Any] = review,
            fix_line: str = fix_line,
            changes: list[str] = changes,
        ) -> Image.Image:
            frame = canvas(
                f"3 · Round {r['number']} of {len(built)} · render and compare",
                "Does the model match the photo?",
                label,
            )
            draw = ImageDraw.Draw(frame)
            paste_card(frame, photos[0], (72, 190, 600, 600), "Photo 1")
            paste_card(frame, render_now, (700, 190, 600, 600), "Model, from the same angle")
            x, y = 1340, 196
            draw.text((x, y), "Grok's review", fill=MUTED, font=font(26))
            y += 48
            count = len(mismatches) if t > 0.15 else 0
            if t <= 0.15:
                draw.text((x, y), "Comparing…", fill=INK, font=font(28))
            for m in mismatches[:3][:count]:
                color = SEVERITY_COLORS.get(m.get("severity", ""), MUTED)
                chip(
                    draw,
                    (x, y),
                    f"{m.get('severity', '')} · {m.get('feature', '')}"[:34],
                    color,
                    20,
                )
                y = wrap_lines(draw, m.get("description", ""), (x, y + 50), 510, font(23), INK, 1.3)
                y += 18
            if not mismatches and t > 0.15:
                y = wrap_lines(draw, review.get("summary", ""), (x, y), 510, font(26), INK)
            if t > 0.55:
                y += 10
                done = fix_line.startswith("stop")
                color = GOOD if done else ACCENT
                title = "Fix"
                if done:
                    title = (
                        "No high-severity mismatch left"
                        if "no high" in fix_line
                        else "Round cap reached, best round kept"
                    )
                draw.text((x, y), title, fill=color, font=font(30, "bold"))
                y += 48
                how = "" if done else FIX_WORDS.get(fix_line.split(" (")[0], fix_line)
                for line in ([how] if how else []) + changes[:3]:
                    y = wrap_lines(draw, line, (x, y), 510, font(24, "mono"), INK, 1.3)
            if r["number"] == report["final_round"] and t > 0.75:
                chip(draw, (700, 860), f"Round {r['number']} kept", GOOD, 26)
            return frame

        video.animate(round_frame, 6.5 if mismatches else 5.0)

    # 4b. Before and after: the first round next to the kept one, with what changed.
    kept = next((r for r in built if r["number"] == report["final_round"]), None)
    if kept is not None and built and kept["number"] != built[0]["number"]:
        changes_made = [c for r in built if r["number"] < kept["number"] for c in r["changes"]]
        frame = canvas("What the review fixed", "Round 1 next to the round that was kept", label)
        draw = ImageDraw.Draw(frame)
        first_view = view_of(meshes[built[0]["number"]], photo_camera(views), 620)
        kept_view = view_of(meshes[kept["number"]], photo_camera(views), 620)
        paste_card(frame, first_view, (72, 190, 540, 540), "Round 1")
        paste_card(frame, kept_view, (640, 190, 540, 540), f"Round {kept['number']}, kept")
        paste_card(frame, photos[0], (1220, 190, 620, 540), "Photo 1")
        y = 820
        for change in changes_made[:4]:
            draw.text((72, y), "+", fill=GOOD, font=font(30, "bold"))
            y = wrap_lines(draw, change, (110, y), 1700, font(28), INK, 1.3) + 4
        video.cut(frame, 5.5)

    # 5. The final part, turning.
    ox, oy, oz = (float(v) for v in final.extents)
    seconds = 6.0
    turn = round(FPS * seconds)
    for i in range(turn):
        azimuth = 30 + 360 * i / turn
        frame = canvas("4 · The part", f"{ox:.0f} x {oy:.0f} x {oz:.0f} mm", label)
        frame.paste(view_of(final, Camera(azimuth, 22, perspective=True), 820), (550, 170))
        if i == 0:
            video.cut(frame, 1 / FPS)
        else:
            video.put(frame)

    # 6. On the bed, with the printability checks.
    scene, colors = on_bed(final, check["best"]["rotation"])
    bed_view = render(
        scene,
        BED_CAMERA,
        760,
        face_colors=colors,
        background=PANEL,
    )
    frame = canvas("5 · Ready to print", f"Print it {check['best']['name']}", label)
    draw = ImageDraw.Draw(frame)
    paste_card(frame, bed_view, (72, 190, 780, 780))
    y = 210
    for c in check["checks"]:
        color = STATUS_COLORS.get(c["status"], MUTED)
        chip(draw, (920, y), c["status"], color, 22)
        draw.text((1030, y + 4), c["name"], fill=INK, font=font(28, "bold"))
        draw.text((1030, y + 44), textwrap.shorten(c["value"], 60), fill=MUTED, font=font(24))
        y += 104
    est = check["estimate"]
    y += 16
    draw.text(
        (920, y),
        f"{est['grams']} g of {report['material']['name']}  ·  about {est['minutes']:.0f} min",
        fill=ACCENT,
        font=font(32, "bold"),
    )
    video.cut(frame, 6.0)

    # 7. The files.
    frame = canvas("Out", "Editable source and printable files", label)
    draw = ImageDraw.Draw(frame)
    x = 72
    for name in ("part.stl", "part.3mf", "part.step", "part.py", "report.html"):
        x = chip(draw, (x, 220), name, ACCENT if name == "part.stl" else INK, 34) + 20
    draw.text((72, 360), "Every size is a named number. Change one, rebuild, no model call:",
              fill=MUTED, font=font(30))  # fmt: skip
    params: list[dict[str, Any]] = [p for p in report["parameters"] if not p["name"].isupper()]
    measured = {d["name"] for d in dims if d["source"] == "measured"}
    param = next((p for p in params if p["name"] in measured), params[0] if params else None)
    command = "photo-to-part rebuild part.py --list"
    if param is not None:
        command = f"photo-to-part rebuild part.py --set {param['name']}={param['value'] + 0.4:g}"
    draw.rounded_rectangle((72, 420, 1500, 500), 14, fill=PANEL)
    draw.text((100, 440), command, fill=INK, font=font(32, "mono"))
    draw.text((72, 620), "Photo to Printable Part", fill=INK, font=font(64, "bold"))
    tagline = "Grok writes the CAD, checks its renders against your photo, fixes what's off."
    draw.text((72, 710), tagline, fill=MUTED, font=font(32))
    video.cut(frame, 5.0)
    video.close()
    print(f"{args.out / 'demo.mp4'}: {video.frames / FPS:.0f} s")

    # Screenshots: the final part, the part on the bed, and every round next to the photo.
    view_of(final, Camera(35, 25, perspective=True), 1200).save(args.out / "model.png")
    render(
        scene,
        BED_CAMERA,
        1200,
        face_colors=colors,
        background=PANEL,
    ).save(args.out / "print-bed.png")
    save_rounds(run, report, built, meshes, photos[0], views, args.out / "rounds.png")
    print(
        "screenshots:",
        ", ".join(str(args.out / n) for n in ("model.png", "rounds.png", "print-bed.png")),
    )


def save_rounds(
    run: Path,
    report: dict[str, Any],
    built: Sequence[dict[str, Any]],
    meshes: dict[int, trimesh.Trimesh],
    photo: Image.Image,
    views: dict[int, dict[str, Any]],
    path: Path,
) -> None:
    row_h = 340
    sheet = Image.new("RGB", (W, row_h * len(built) + 150), BG)
    draw = ImageDraw.Draw(sheet)
    draw.text((60, 40), "Every round, next to the photo", fill=INK, font=font(48, "bold"))
    camera = photo_camera(views)
    for i, r in enumerate(built):
        top = 130 + i * row_h
        paste_card(sheet, photo, (60, top, 310, 310))
        paste_card(sheet, view_of(meshes[r["number"]], camera, 620), (390, top, 310, 310))
        sheet_png = Image.open(run / r["renders"]["sheet"])
        paste_card(sheet, sheet_png, (720, top, 310, 310))
        review = r.get("review") or {}
        y = wrap_lines(
            draw, f"Round {r['number']}: {review.get('summary', '')}", (1070, top + 10), 790,
            font(26), INK, 1.3,
        )  # fmt: skip
        changes = "; ".join(r.get("changes") or [])
        next_step = (r.get("next_step") or "") + (f": {changes}" if changes else "")
        wrap_lines(draw, "Next: " + next_step, (1070, y + 10), 790, font(24), MUTED, 1.3)
        if r["number"] == report["final_round"]:
            chip(draw, (1070, top + 260), "kept", GOOD, 22)
    sheet.save(path)


if __name__ == "__main__":
    main()
