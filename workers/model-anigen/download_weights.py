"""Download the checkpoints this worker needs from Hugging Face, about 11 GB.

    python download_weights.py DIR            download into DIR/ckpts
    python download_weights.py --check DIR    only check that nothing is missing

Running it again fetches only what is missing. Of the AniGen repository it
takes the files inference opens. It leaves out the other flow models, the
encoders, and DSINE, whose licence is for non-commercial use only.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ANIGEN_REPO = "VAST-AI/AniGen"
# Pinned: .pt files are pickles and dinov2/ is Python code that gets imported.
ANIGEN_REVISION = "53af954e283b42fcd8d3739a43514196f8093d10"
ANIGEN_FILES = [
    "ckpts/anigen/ss_flow_solo/config.json",
    "ckpts/anigen/ss_flow_solo/ckpts/denoiser.pt",
    "ckpts/anigen/slat_flow_auto/config.json",
    "ckpts/anigen/slat_flow_auto/ckpts/denoiser.pt",
    # The decoders the two flow configs name.
    "ckpts/anigen/ss_dae/config.json",
    "ckpts/anigen/ss_dae/ckpts/decoder_final.pt",
    "ckpts/anigen/slat_dae/config.json",
    "ckpts/anigen/slat_dae/ckpts/decoder_final.pt",
    "ckpts/dinov2/LICENSE",
    "ckpts/dinov2/hubconf.py",
    "ckpts/dinov2/dinov2/__init__.py",
    "ckpts/dinov2/dinov2_vitl14/dinov2_vitl14_reg4_pretrain.pth",
]
ANIGEN_FOLDERS = ["ckpts/dinov2/dinov2/**"]

MARIGOLD_REPO = "prs-eth/marigold-normals-lcm-v0-1"
MARIGOLD_REVISION = "28214f06633a6a73088b569d1d068c3e48ea7902"
MARIGOLD_DIR = "ckpts/marigold-normals-lcm-v0-1"
MARIGOLD_FILES = [
    "README.md",
    "model_index.json",
    "scheduler/scheduler_config.json",
    "text_encoder/config.json",
    "text_encoder/model.fp16.safetensors",
    "tokenizer/merges.txt",
    "tokenizer/special_tokens_map.json",
    "tokenizer/tokenizer_config.json",
    "tokenizer/vocab.json",
    "unet/config.json",
    "unet/diffusion_pytorch_model.fp16.safetensors",
    "vae/config.json",
    "vae/diffusion_pytorch_model.fp16.safetensors",
]


def missing_files(root: Path) -> list[str]:
    wanted = ANIGEN_FILES + [f"{MARIGOLD_DIR}/{name}" for name in MARIGOLD_FILES]
    return [name for name in wanted if not (root / name).is_file()]


def download(root: Path) -> None:
    from huggingface_hub import snapshot_download

    snapshot_download(
        repo_id=ANIGEN_REPO,
        revision=ANIGEN_REVISION,
        allow_patterns=ANIGEN_FILES + ANIGEN_FOLDERS,
        local_dir=str(root),
    )
    snapshot_download(
        repo_id=MARIGOLD_REPO,
        revision=MARIGOLD_REVISION,
        allow_patterns=MARIGOLD_FILES,
        local_dir=str(root / MARIGOLD_DIR),
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Download the checkpoints this worker needs.")
    parser.add_argument("dir", type=Path)
    parser.add_argument("--check", action="store_true", help="download nothing, only look for missing files")
    args = parser.parse_args(argv)
    if not args.check:
        download(args.dir)
    missing = missing_files(args.dir)
    if missing:
        print(f"checkpoints missing under {args.dir}: {', '.join(missing)}\n"
              "run: python download_weights.py DIR", file=sys.stderr)
        return 1
    print(f"all checkpoints are in {args.dir / 'ckpts'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
