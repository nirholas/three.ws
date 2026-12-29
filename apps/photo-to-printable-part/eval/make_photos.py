"""Build the test set's photos: render the synthetic objects, and copy in the real ones.

    python eval/make_photos.py                      # synthetic photos only
    python eval/make_photos.py --real <download>    # also the Wikimedia photos, from a folder

Synthetic photos come from the ground-truth CAD in eval/synthetic/, built in the
same sandbox as model code, and drawn by render.photo_like(). Every one is
marked "synthetic" in its object's truth.json.
"""

from __future__ import annotations

import argparse
import io
import json
import tempfile
from pathlib import Path
from typing import Any

from PIL import Image

from photo_to_part.render import Camera, load_mesh, photo_like
from photo_to_part.sandbox import run_program

HERE = Path(__file__).parent


def synthetic(obj: Path, truth: dict[str, Any]) -> None:
    source = (HERE / "synthetic" / f"{obj.name}.py").read_text(encoding="utf-8")
    with tempfile.TemporaryDirectory() as tmp:
        result = run_program(source, Path(tmp), outputs=("stl",))
        if not result.ok:
            raise SystemExit(f"{obj.name}: {result.error}")
        mesh = load_mesh(Path(tmp) / "part.stl")
    (obj / "photos").mkdir(exist_ok=True)
    for i, photo in enumerate(truth["photos"], start=1):
        cam = photo["camera"]
        image = photo_like(
            mesh,
            Camera(cam["azimuth"], cam["elevation"], perspective=True),
            1024,
            color=tuple(photo["color"]),
            seed=i,
        )
        image.save(obj / "photos" / f"photo-{i}.jpg", quality=90)


def real(obj: Path, truth: dict[str, Any], downloads: Path) -> None:
    (obj / "photos").mkdir(exist_ok=True)
    for i, photo in enumerate(truth["photos"], start=1):
        with Image.open(downloads / photo["download_name"]) as source:
            image = source.convert("RGB")
        image.thumbnail((1600, 1600))
        clean = Image.new("RGB", image.size)
        clean.paste(image)
        buffer = io.BytesIO()
        clean.save(buffer, "JPEG", quality=88)
        (obj / "photos" / f"photo-{i}.jpg").write_bytes(buffer.getvalue())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--real", type=Path, help="folder with the downloaded Wikimedia files")
    args = parser.parse_args()
    for obj in sorted(p for p in (HERE / "objects").iterdir() if p.is_dir()):
        truth = json.loads((obj / "truth.json").read_text(encoding="utf-8"))
        if truth["photo_source"] == "synthetic":
            synthetic(obj, truth)
            print(f"{obj.name}: rendered {len(truth['photos'])} synthetic photo(s)")
        elif args.real:
            real(obj, truth, args.real)
            print(f"{obj.name}: copied {len(truth['photos'])} real photo(s)")


if __name__ == "__main__":
    main()
