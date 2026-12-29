"""download_weights.py and entrypoint.sh, with empty files as checkpoints."""

import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

import download_weights as weights
import pipeline
from normal_estimator import NORMALS_MODEL_PATH

HERE = Path(__file__).resolve().parent
ALL_FILES = weights.ANIGEN_FILES + [f"{weights.MARIGOLD_DIR}/{name}" for name in weights.MARIGOLD_FILES]


def fill(root: Path, skip: str = "") -> None:
    for name in ALL_FILES:
        if name != skip:
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).touch()


def start(root: Path, tmp_path: Path) -> tuple[subprocess.CompletedProcess, Path]:
    """Run the real entrypoint.sh with a uvicorn that records how it was called."""
    record, bin_dir = tmp_path / "record", tmp_path / "bin"
    bin_dir.mkdir()
    uvicorn = bin_dir / "uvicorn"
    uvicorn.write_text('#!/bin/sh\n{ pwd; echo "$@"; } > "$RECORD"\n')
    uvicorn.chmod(0o755)
    (bin_dir / "python3").symlink_to(sys.executable)
    env = {"PATH": f"{bin_dir}:{os.environ['PATH']}", "WEIGHTS_DIR": str(root), "APP_DIR": str(HERE),
           "RECORD": str(record), "PYTHONDONTWRITEBYTECODE": "1"}
    done = subprocess.run(["/bin/sh", str(HERE / "entrypoint.sh")], env=env, capture_output=True, text=True, timeout=60)
    return done, record


def test_the_service_starts_in_the_weights_folder(tmp_path):
    root = tmp_path / "weights"
    fill(root)
    done, record = start(root, tmp_path)
    assert done.returncode == 0, done.stderr
    cwd, args = record.read_text().splitlines()
    assert Path(cwd) == root
    assert args.startswith(f"main:app --app-dir {HERE} ")


@pytest.mark.parametrize("name", ["ckpts/dinov2/dinov2_vitl14/dinov2_vitl14_reg4_pretrain.pth",
                                  "ckpts/marigold-normals-lcm-v0-1/unet/diffusion_pytorch_model.fp16.safetensors"])
def test_a_missing_file_is_named_and_nothing_starts(tmp_path, name):
    root = tmp_path / "weights"
    fill(root, skip=name)
    done, record = start(root, tmp_path)
    assert done.returncode != 0 and name in done.stderr and "download_weights.py" in done.stderr
    assert not record.exists()


def test_the_paths_the_service_opens_are_downloaded():
    for flow in (pipeline.SS_FLOW_PATH, pipeline.SLAT_FLOW_PATH):
        assert f"{flow}/config.json" in ALL_FILES and f"{flow}/ckpts/denoiser.pt" in ALL_FILES
    assert NORMALS_MODEL_PATH == weights.MARIGOLD_DIR


def test_downloads_are_pinned_and_leave_out_dsine(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr("huggingface_hub.snapshot_download", lambda **options: calls.append(options))
    weights.download(tmp_path)
    assert [c["repo_id"] for c in calls] == [weights.ANIGEN_REPO, weights.MARIGOLD_REPO]
    for call in calls:
        assert re.fullmatch(r"[0-9a-f]{40}", call["revision"])
        assert not any("dsine" in p or "encoder_final" in p or p in ("**", "ckpts/**") for p in call["allow_patterns"])
