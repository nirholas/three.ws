"""Download the model files into the UniRig and SkinTokens checkouts.

    UNIRIG_DIR=... SKINTOKENS_DIR=... python3 download_models.py

About 3.1 GB. Every file is pinned to a revision and checked against its
SHA-256, which matters because PyTorch checkpoints can run code when loaded.
Files that are already there and correct are kept. Standard library only.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import urllib.request
from pathlib import Path
from typing import NamedTuple

HUB = "https://huggingface.co"
UNIRIG_REVISION = "36842e2b5947e9e60f89275b83208c8e74071c63"
SKINTOKENS_REVISION = "79736cad0fd84de384d5eede659b4ebd24effe33"
QWEN_REVISION = "c1899de289a04d12100db370d81485cdf75e47ca"


class ModelFile(NamedTuple):
    engine: str  # "unirig" or "skintokens"
    path: str  # inside that checkout, where the upstream code looks for it
    repo: str
    revision: str
    remote: str
    sha256: str


FILES = (
    ModelFile("unirig", "experiments/skeleton/articulation-xl_quantization_256/model.ckpt",
              "VAST-AI/UniRig", UNIRIG_REVISION, "skeleton/articulation-xl_quantization_256/model.ckpt",
              "d8cf9b42d56e7bc316d293597ecf8c4c39a8631cdd44a261ecf388242fabd0f4"),
    ModelFile("skintokens", "experiments/skin_vae_2_10_32768/last.ckpt",
              "VAST-AI/SkinTokens", SKINTOKENS_REVISION, "experiments/skin_vae_2_10_32768/last.ckpt",
              "4843f49e58afff88345806b94ca82e6cc9d8def6e7432e2853c677b154de0ed4"),
    ModelFile("skintokens", "experiments/articulation_xl_quantization_256_token_4/grpo_1400.ckpt",
              "VAST-AI/SkinTokens", SKINTOKENS_REVISION,
              "experiments/articulation_xl_quantization_256_token_4/grpo_1400.ckpt",
              "f4e4706a11cfb520cdde65156a0358545e4fbf8f36237aca01ea5e79d5cb5692"),
    # The configuration only. The weights are inside the checkpoints above.
    ModelFile("skintokens", "models/Qwen3-0.6B/config.json",
              "Qwen/Qwen3-0.6B", QWEN_REVISION, "config.json",
              "660db3b73d788119c04535e48cf9be5f55bc3100841a718637ae695b442f27dd"),
)

# UniRig asks transformers for the configuration of "facebook/opt-350m", which
# would be a download on every run. A folder of that name in the checkout is used
# instead. These are the values in which that model's shape differs from the
# library's defaults; UniRig sets the rest itself.
OPT_CONFIG_PATH = "facebook/opt-350m/config.json"
OPT_CONFIG = {
    "model_type": "opt",
    "num_hidden_layers": 24,
    "num_attention_heads": 16,
    "ffn_dim": 4096,
    "hidden_size": 1024,
}


def missing_files(folders: dict[str, Path]) -> list[Path]:
    """The model files that are not in place yet."""
    wanted = [Path(folders[f.engine]) / f.path for f in FILES]
    wanted.append(Path(folders["unirig"]) / OPT_CONFIG_PATH)
    return [path for path in wanted if not path.is_file()]


def _sha256(path: Path) -> str:
    with open(path, "rb") as fh:
        return hashlib.file_digest(fh, "sha256").hexdigest()


def fetch(item: ModelFile, folder: Path, hub: str = HUB) -> bool:
    """Put one file in place. Returns False when it was already there."""
    # resolve(): in the Docker image these folders are links into a volume.
    target = (Path(folder) / item.path).resolve()
    if target.is_file() and _sha256(target) == item.sha256:
        return False
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    digest = hashlib.sha256()
    try:
        url = f"{hub}/{item.repo}/resolve/{item.revision}/{item.remote}"
        with urllib.request.urlopen(url, timeout=60) as response, open(part, "wb") as out:
            while chunk := response.read(1 << 20):
                digest.update(chunk)
                out.write(chunk)
        if digest.hexdigest() != item.sha256:
            raise RuntimeError(f"{item.repo}/{item.remote} does not match its checksum")
        os.replace(part, target)
    finally:
        part.unlink(missing_ok=True)
    return True


def write_opt_config(unirig_dir: Path) -> None:
    target = (Path(unirig_dir) / OPT_CONFIG_PATH).resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(OPT_CONFIG, indent=2) + "\n")


def folders_from_env() -> dict[str, Path]:
    return {"unirig": Path(os.environ.get("UNIRIG_DIR", "/app/unirig")),
            "skintokens": Path(os.environ.get("SKINTOKENS_DIR", "/app/skintokens"))}


def main() -> int:
    folders = folders_from_env()
    for engine, folder in folders.items():
        if not folder.is_dir():
            print(f"{folder} does not exist; set {engine.upper()}_DIR to the checkout", file=sys.stderr)
            return 2
    for item in FILES:
        print(f"{item.repo}/{item.remote} ...", flush=True)
        print("  downloaded" if fetch(item, folders[item.engine]) else "  already there", flush=True)
    write_opt_config(folders["unirig"])
    print("all model files are in place")
    return 0


if __name__ == "__main__":
    sys.exit(main())
