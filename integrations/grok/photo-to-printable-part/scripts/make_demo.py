"""Make the demo video and screenshots from a finished run's output folder.

    python scripts/make_demo.py output/shelf-bracket --label "Replay of recorded answers"

Everything shown comes from the run's files: its photos, every round's
renders and review, the final STL turning, the part on a print bed in the
suggested pose, and the printability numbers. Frames are piped straight to
ffmpeg, so nothing large is written to disk. Needs ffmpeg on PATH.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import textwrap
from collections.abc import Sequence
from pathlib import Path
from typing import Any, cast

import numpy as np
import trimesh
from PIL import Image, ImageDraw, ImageFont

from photo_to_part.render import Camera, load_mesh, render

W, H, FPS = 1280, 720, 30
BG = (246, 247, 249)
INK = (29, 35, 43)
MUTED = (93, 104, 118)
ACCENT = (47, 93, 138)
PART = np.array([210, 120, 60], dtype=np.float32)
BED = np.array([60, 64, 72], dtype=np.float32)
PART_RGB = (210, 120, 60)


def font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    return ImageFont.load_default(size=size)


def canvas(title: str, subtitle: str = "", label: str = "") -> Image.Image:
    image = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(image)
    draw.text((40, 28), title, fill=INK, font=font(34))
    if subtitle:
        draw.text((40, 74), subtitle, fill=MUTED, font=font(20))
    if label:
        draw.text((40, H - 34), label, fill=MUTED, font=font(16))
    return image


def fit(image: Image.Image, box: tuple[int, int]) -> Image.Image:
    copy = image.convert("RGB")
    copy.thumbnail(box, Image.Resampling.LANCZOS)
    return copy


def paste_row(
    image: Image.Image, tiles: Sequence[tuple[Image.Image, str]], top: int, height: int
) -> None:
    draw = ImageDraw.Draw(image)
    gap = 24
    width = (W - 80 - gap * (len(tiles) - 1)) // len(tiles)
    for i, (tile, caption) in enumerate(tiles):
        small = fit(tile, (width, height))
        x = 40 + i * (width + gap) + (width - small.width) // 2
        image.paste(small, (x, top))
        draw.text((40 + i * (width + gap), top + height + 8), caption, fill=MUTED, font=font(18))


def write_lines(
    image: Image.Image, lines: list[str], x: int, y: int, size: int = 22, width: int = 60
) -> int:
    draw = ImageDraw.Draw(image)
    for line in lines:
        for wrapped in textwrap.wrap(line, width) or [""]:
            draw.text((x, y), wrapped, fill=INK, font=font(size))
            y += int(size * 1.45)
    return y


def on_bed(
    mesh: trimesh.Trimesh, rotation: list[list[float]]
) -> tuple[trimesh.Trimesh, np.ndarray]:
    """The part turned to its suggested pose, standing on a bed plate, with per-face colours."""
    part = mesh.copy()
    matrix = np.eye(4)
    matrix[:3, :3] = np.asarray(rotation)
    part.apply_transform(matrix)
    part.apply_translation(-np.array([*part.bounds.mean(axis=0)[:2], part.bounds[0][2]]))
    size = float(max(part.extents[:2])) * 2.2
    bed = trimesh.creation.box((size, size, 1.0))
    bed.apply_translation((0, 0, -0.5))
    both = cast(trimesh.Trimesh, trimesh.util.concatenate([part, bed]))
    colors = np.vstack([np.tile(PART, (len(part.faces), 1)), np.tile(BED, (len(bed.faces), 1))])
    return both, colors


class Video:
    def __init__(self, path: Path) -> None:
        self.process = subprocess.Popen(
            [
                "ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-c:v", "libx264",
                "-pix_fmt", "yuv420p", "-crf", "20", "-movflags", "+faststart", str(path),
            ],
            stdin=subprocess.PIPE,
        )  # fmt: skip
        self.frames = 0

    def hold(self, image: Image.Image, seconds: float) -> None:
        data = image.convert("RGB").tobytes()
        assert self.process.stdin is not None
        for _ in range(int(seconds * FPS)):
            self.process.stdin.write(data)
            self.frames += 1

    def close(self) -> None:
        assert self.process.stdin is not None
        self.process.stdin.close()
        if self.process.wait() != 0:
            raise SystemExit("ffmpeg failed")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path, help="an output/<name> folder")
    parser.add_argument("--out", type=Path, default=Path("docs"))
    parser.add_argument("--label", default="", help="shown at the bottom of every frame")
    args = parser.parse_args()
    run: Path = args.run
    report: dict[str, Any] = json.loads((run / "report.json").read_text())
    spec, rounds, check = report["spec"], report["rounds"], report["printability"]
    args.out.mkdir(parents=True, exist_ok=True)
    label = args.label
    photo = Image.open(run / report["photos"][0])
    video = Video(args.out / "demo.mp4")

    # 1. The input.
    frame = canvas("Photo to Printable Part", "One photo and one measurement in.", label)
    paste_row(frame, [(photo, "Photo 1")], 120, 470)
    write_lines(
        frame,
        [f"Known: {k['text']}" for k in report["known"]]
        + [f"Material: {report['material']['name']}"],
        820,
        600,
    )
    video.hold(frame, 4)

    # 2. What Grok read.
    frame = canvas("1. Grok reads the photo", f"{spec['name']}: {spec['purpose']}", label)
    lines = []
    for feature in spec["features"]:
        for d in feature["dimensions"]:
            lines.append(
                f"{d['name']} = {d['value_mm']:g} mm   "
                f"{d['source']}, {d['confidence']:.0%}: {d['basis']}"
            )
    write_lines(frame, lines[:12], 40, 130, size=20, width=105)
    video.hold(frame, 6)

    # 3. Every round.
    built = [r for r in rounds if r["built"]]  # a round that failed to build has no renders
    for r in built:
        review = r.get("review") or {}
        frame = canvas(
            f"2. Round {r['number']}: build, render, compare",
            ("Built" + (f" after {r['fixes']} fix" if r["fixes"] else ""))
            + f" in the sandbox. {review.get('summary', '')}",
            label,
        )
        tiles = [(photo, "Photo 1")]
        if "photo-1" in r["renders"]:
            tiles.append(
                (Image.open(run / r["renders"]["photo-1"]), "Model from the photo's angle")
            )
        tiles.append((Image.open(run / r["renders"]["sheet"]), "Front, right, top, iso"))
        paste_row(frame, tiles, 120, 400)
        notes = [f"{m['severity']}: {m['description']}" for m in review.get("mismatches", [])][:2]
        if r.get("next_step"):
            notes.append(
                "Next: "
                + r["next_step"]
                + ("; " + "; ".join(r["changes"]) if r.get("changes") else "")
            )
        write_lines(frame, notes, 40, 570, size=19, width=115)
        video.hold(frame, 5)

    # 4. The final part, turning.
    mesh = load_mesh(run / "part.stl")
    for i in range(FPS * 8):
        azimuth = 360 * i / (FPS * 8)
        frame = canvas(
            "3. The final part",
            f"Round {report['final_round']} kept: part.step, part.stl, part.3mf, part.py",
            label,
        )
        view = render(mesh, Camera(azimuth, 25, perspective=True), 560, color=PART_RGB)
        frame.paste(view, ((W - 560) // 2, 115))
        video.hold(frame, 1 / FPS)

    # 5. On the bed, with the printability numbers.
    scene, colors = on_bed(mesh, check["best"]["rotation"])
    bed_view = render(scene, Camera(35, 30, perspective=True, fov_deg=35), 540, face_colors=colors)
    frame = canvas("4. Printability", check["orientation_reason"][:110], label)
    frame.paste(bed_view, (40, 110))
    rows = [f"{c['name']}: {c['status']}, {c['value']}" for c in check["checks"]]
    est = check["estimate"]
    rows += [
        "",
        f"{est['grams']} g of {report['material']['name']}, {est['filament_m']} m of filament",
        f"about {est['minutes']} min, {est['layers']} layers",
    ]
    write_lines(frame, rows, 680, 140, size=21, width=48)
    video.hold(frame, 7)
    render(scene, Camera(35, 30, perspective=True, fov_deg=35), 1200, face_colors=colors).save(
        args.out / "print-bed.png"
    )

    # 6. Files.
    frame = canvas(
        "Out: editable source and printable files",
        "Change a number and rebuild, no model call:",
        label,
    )
    write_lines(
        frame,
        ["photo-to-part rebuild part.py --set upright_h=32", "",
         "part.py   part.step   part.stl   part.3mf   report.html   report.json"],
        40, 140, size=26, width=80,
    )  # fmt: skip
    video.hold(frame, 4)
    video.close()
    print(f"{args.out / 'demo.mp4'}: {video.frames / FPS:.0f} s")

    # Screenshots, 1280 px wide or more: the rounds, the turntable pose, and the bed.
    big = render(mesh, Camera(35, 25, perspective=True), 1200, color=PART_RGB)
    big.save(args.out / "model.png")
    sheet = Image.new("RGB", (W, 260 * len(built) + 140), BG)
    draw = ImageDraw.Draw(sheet)
    draw.text((40, 28), "Every round, next to the photo", fill=INK, font=font(34))
    for i, r in enumerate(built):
        top = 100 + i * 260
        row = [
            photo,
            *(Image.open(run / rel) for key, rel in r["renders"].items() if key != "sheet"),
            Image.open(run / r["renders"]["sheet"]),
        ]
        x = 40
        for tile in row:
            small = fit(tile, (240, 240))
            sheet.paste(small, (x, top))
            x += small.width + 16
        review = r.get("review") or {}
        text = f"Round {r['number']}: " + (review.get("summary") or "")
        write_lines(
            sheet,
            [text, "Next: " + (r.get("next_step") or "")],
            x + 10,
            top + 20,
            size=18,
            width=40,
        )
    sheet.save(args.out / "rounds.png")
    print(
        "screenshots:",
        ", ".join(str(args.out / n) for n in ("model.png", "rounds.png", "print-bed.png")),
    )


if __name__ == "__main__":
    main()
