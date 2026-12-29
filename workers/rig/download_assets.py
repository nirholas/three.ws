"""Download the model files the service needs.

    HF_TOKEN=... python download_assets.py

About 2.3 GB. Into the Make-It-Animatable checkout (MIA_DIR) go its weights and
two Mixamo bone files. The face template (ARKIT_TEMPLATE) is built from
ICT-FaceKit. Every download is pinned to a revision, and the weights are
checked against their SHA-256, because PyTorch files can run code when loaded.
Files that are already there and correct are kept.

HF_TOKEN is a Hugging Face token of an account that was given access to
https://huggingface.co/datasets/jasongzy/Mixamo, which you ask for on that page.

    python download_assets.py --placeholders

only writes two small files that Make-It-Animatable's demo page, which is
loaded but never shown, expects to find.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

HUB = "https://huggingface.co"
RAW = "https://raw.githubusercontent.com"
WEIGHTS = f"{HUB}/jasongzy/Make-It-Animatable/resolve/ca0daf6cb164f939e77bf32667513fc7558d5f98/output/best/new"
BONES = f"{HUB}/datasets/jasongzy/Mixamo/resolve/b1c7f4975ea3261d3d0aa2379f6e24754ccde9d8"
FACEKIT = f"{RAW}/ICT-VGL/ICT-FaceKit/da5f95a607f5e6b37755b38d3385d7f2853732e5/FaceXModel"

WEIGHT_FILES = {
    "bw.pth": "8ff6abc9ed78665513d2dcd7b2d7e8430f6c86335389120281be3bd999d27830",
    "bw_normal.pth": "d69d259863af77a06b6c4ee3d1fc2cb8566194fc8fc08cecbcb065bf9fa94818",
    "joints.pth": "595587abb2ef9977bc9e49f8221c326da473de8ff1cd8785eb55ac63acde2b8e",
    "joints_coarse.pth": "389e18f92a65e7925c1a940dfff22cc85e9ac4ead17ab4a65fd4ef5d6088b96b",
    "pose.pth": "4996440d7d90064516e134e748abacd3b96e17856a7d8a4a245bbeb205402b7e",
}
BONE_FILES = ("bones.fbx", "bones_vroid.fbx")


class _SameHostToken(urllib.request.HTTPRedirectHandler):
    """Downloads redirect to a storage host, which must not get the token."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None and urlsplit(newurl).netloc != urlsplit(req.full_url).netloc:
            new.remove_header("Authorization")
        return new


def _sha256(path: Path) -> str:
    with open(path, "rb") as fh:
        return hashlib.file_digest(fh, "sha256").hexdigest()


def fetch(url: str, path: Path, sha256: str = "", token: str = "") -> None:
    """Put one file in place, unless it is already there."""
    if path.is_file() and (not sha256 or _sha256(path) == sha256):
        print(f"have  {path}")
        return
    print(f"fetch {path}", flush=True)
    # The image links these folders into a volume, where they may not exist yet.
    path.parent.resolve().mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"} if token else {})
    part = path.with_name(path.name + ".part")
    try:
        with urllib.request.build_opener(_SameHostToken).open(request, timeout=60) as resp, open(part, "wb") as fh:
            shutil.copyfileobj(resp, fh, 1 << 20)
        if sha256 and _sha256(part) != sha256:
            raise RuntimeError(f"{path.name} does not match its checksum")
        os.replace(part, path)
    finally:
        part.unlink(missing_ok=True)


def fetch_bones(folder: Path, token: str) -> None:
    if not token and not all((folder / name).is_file() for name in BONE_FILES):
        raise RuntimeError("set HF_TOKEN; see the top of this file")
    for name in BONE_FILES:
        try:
            fetch(f"{BONES}/{name}", folder / name, token=token)
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403):
                raise RuntimeError(
                    "Hugging Face refused the token. Ask for access at "
                    "https://huggingface.co/datasets/jasongzy/Mixamo first") from None
            raise


def build_template(path: Path) -> None:
    if path.is_file():
        print(f"have  {path}")
        return
    from build_arkit_template import ICT_SOURCES, build

    with tempfile.TemporaryDirectory() as tmp:
        names = ["generic_neutral_mesh"] + [n for sources in ICT_SOURCES.values() for n in sources]
        for name in names:
            if name != "tongueOut":  # ICT-FaceKit has none
                fetch(f"{FACEKIT}/{name}.obj", Path(tmp, "FaceXModel", f"{name}.obj"))
        path.parent.mkdir(parents=True, exist_ok=True)
        part = path.with_name("part-" + path.name)
        build(tmp, str(part))
        os.replace(part, path)
    print(f"built {path}")


def write_placeholders(mia_dir: Path) -> None:
    examples = mia_dir / "data" / "examples"
    examples.mkdir(parents=True, exist_ok=True)
    (examples / "log.csv").write_text("input_3d,input_is_gs,input_no_fingers,input_rest_pose,input_rest_parts\n")
    (mia_dir / "data" / "Standard Run.fbx").write_text("placeholder\n")


def main() -> int:
    mia_dir = Path(os.environ.get("MIA_DIR", "/app/mia"))
    template = Path(os.environ.get("ARKIT_TEMPLATE", "/app/assets/arkit_template.npz"))
    if not (mia_dir / "app.py").is_file():
        print(f"error: {mia_dir} is not a Make-It-Animatable checkout; set MIA_DIR", file=sys.stderr)
        return 1
    if "--placeholders" in sys.argv[1:]:
        write_placeholders(mia_dir)
        return 0
    try:
        # The gated files first, so a missing permission shows before the long downloads.
        fetch_bones(mia_dir / "data" / "Mixamo", os.environ.get("HF_TOKEN", ""))
        build_template(template)
        for name, sha256 in WEIGHT_FILES.items():
            fetch(f"{WEIGHTS}/{name}", mia_dir / "output" / "best" / "new" / name, sha256)
    except (RuntimeError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    if not (mia_dir / "data" / "examples").is_dir():
        write_placeholders(mia_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main())
