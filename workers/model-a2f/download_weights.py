"""Download the Audio2Face-3D v2.3.1 James model, about 220 MB, and check every file.

    python3 download_weights.py FOLDER

Needs only Python. Files that are already complete are kept, so it is safe to
run again. The model is licensed by NVIDIA Corporation under the NVIDIA Open
Model License; its model card, README.md, is downloaded with it.
"""

from __future__ import annotations

import hashlib
import os
import sys
import urllib.request
from pathlib import Path

REPO = "nvidia/Audio2Face-3D-v2.3.1-James"
REVISION = "327d000d9f76e370014a9b7467b23ea36846b680"
BASE_URL = f"https://huggingface.co/{REPO}/resolve/{REVISION}"

# name: (bytes, sha256)
FILES = {
    "README.md": (11158, "919c104c2ebf501cb8ba06f0261253b1a51fb087e5136153d85a6475636b39ce"),
    "model.json": (484, "1a03fc1c3b1978e9c73c197c4fe5af90da63f1c7d65cb85750035f60608fe1fd"),
    "network_info.json": (1016, "f762f3efe2f713e7ba061e3acd1f04bb944e833c6b46e318c2b35ce7194972d7"),
    "model_config.json": (979, "f139208bffd36422338606018e7972db5f4ba4149112d08930ba1ccd2212bef4"),
    "trt_info.json": (506, "b288b5bba1e9eb0a1c49db0d3e182203d303c3ff26b8a6a284a3879b01758d0a"),
    "bs_skin_config.json": (4944, "cdd6a8c71021e8180bb4834db4f29fb27f04931f146960c9f52bed75e49ee5f4"),
    "bs_tongue_config.json": (1870, "ca9de8af1767deadc2f9c4f5e5ec589f56a38f0d5856412a6882a97a59b27283"),
    "bs_skin.npz": (15297551, "c5f32fd7a8bdf71d870bf8728d61e3e5b6cba137d926d3b80435f017665d17e0"),
    "bs_tongue.npz": (1147669, "34fc3d8119b72f8a2a06b9cf32b9fd7dfc13a3a59f63ac5a13ce13a13566a203"),
    "implicit_emo_db.npz": (3066024, "ec65a8f8a2e282f01363887bfd900d97d3c83f3bf30e8c36318e8c1d91f036bb"),
    "model_data.npz": (41969114, "c06e7578ce632aab1615650204abee740d8bbea3f076408b48666a5b3ee4b2e8"),
    "network.onnx": (159044768, "acc43e2aade1f573c462b9930d031cc9f7db32ee69ac5aafe47be777f9b543ac"),
}


def matches(path: Path, size: int, sha256: str) -> bool:
    if not path.is_file() or path.stat().st_size != size:
        return False
    digest = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest() == sha256


def download(name: str, folder: Path, base_url: str = BASE_URL) -> bool:
    """Fetch one file. False when a good copy was already there."""
    size, sha256 = FILES[name]
    target = folder / name
    if matches(target, size, sha256):
        return False
    partial = folder / f"{name}.partial"
    try:
        with urllib.request.urlopen(f"{base_url}/{name}", timeout=60) as resp, partial.open("wb") as out:
            left = size + 1  # one more byte than expected is enough to refuse it
            while left and (chunk := resp.read(min(left, 1 << 20))):
                out.write(chunk)
                left -= len(chunk)
        if not matches(partial, size, sha256):
            raise ValueError(f"{name} does not match its checksum")
        os.replace(partial, target)
    finally:
        partial.unlink(missing_ok=True)
    return True


def main() -> int:
    if len(sys.argv) != 2 or sys.argv[1].startswith("-"):
        print(__doc__.strip())
        return 2
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        try:
            print(f"{name}: {'downloaded' if download(name, folder) else 'already there'}", flush=True)
        except (OSError, ValueError) as exc:
            print(f"{name}: {exc}", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
