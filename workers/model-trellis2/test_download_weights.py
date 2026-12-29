"""download_weights.sh, with a stand-in for the `hf` command and no network."""

import os
import subprocess
from pathlib import Path

import pipeline_config

SCRIPT = Path(__file__).with_name("download_weights.sh")

# Creates the files that the real repositories hold, after the real filters.
FAKE_HF = '''#!/usr/bin/env python3
import argparse, fnmatch, os, pathlib, sys
FILES = {
    "microsoft/TRELLIS.2-4B": ["README.md", "pipeline.json", "texturing_pipeline.json"] + [
        f"ckpts/{n}.{e}" for e in ("json", "safetensors") for n in (
            "shape_dec_next_dc_f16c32_fp16", "shape_enc_next_dc_f16c32_fp16",
            "slat_flow_img2shape_dit_1_3B_1024_bf16", "slat_flow_img2shape_dit_1_3B_512_bf16",
            "slat_flow_imgshape2tex_dit_1_3B_1024_bf16", "slat_flow_imgshape2tex_dit_1_3B_512_bf16",
            "ss_flow_img_dit_1_3B_64_bf16", "tex_dec_next_dc_f16c32_fp16", "tex_enc_next_dc_f16c32_fp16")],
    "microsoft/TRELLIS-image-large": ["pipeline.json"] + [
        f"ckpts/{n}.{e}" for e in ("json", "safetensors") for n in (
            "slat_dec_gs_swin8_B_64l8gs32_fp16", "ss_dec_conv3d_16l8_fp16", "ss_enc_conv3d_16l8_fp16")],
    "ZhengPeng7/BiRefNet": ["BiRefNet_config.py", "birefnet.py", "config.json", "model.safetensors"],
    "facebook/dinov3-vitl16-pretrain-lvd1689m": ["LICENSE.md", "config.json", "model.safetensors"],
}
p = argparse.ArgumentParser()
p.add_argument("command"); p.add_argument("repo")
for flag in ("--revision", "--local-dir"): p.add_argument(flag, required=True)
for flag in ("--include", "--exclude"): p.add_argument(flag, nargs="*")
a = p.parse_args()
if a.repo == os.environ.get("REFUSE"):
    sys.exit("403: access to this repository is restricted")
assert len(a.revision) == 40 and os.environ["HF_HUB_OFFLINE"] == "0"
for name in FILES[a.repo]:
    if a.include and not any(fnmatch.fnmatch(name, g) for g in a.include): continue
    if a.exclude and any(fnmatch.fnmatch(name, g) for g in a.exclude): continue
    path = pathlib.Path(a.local_dir, name)
    path.parent.mkdir(parents=True, exist_ok=True); path.touch()
'''


def run(tmp_path, **env):
    hf = tmp_path / "bin" / "hf"
    hf.parent.mkdir()
    hf.write_text(FAKE_HF)
    hf.chmod(0o755)
    return subprocess.run(
        ["bash", str(SCRIPT), str(tmp_path / "my weights")],
        env={**os.environ, "PATH": f"{hf.parent}:{os.environ['PATH']}", "HF_HUB_OFFLINE": "1", **env},
        capture_output=True, text=True, timeout=60,
    )


def test_it_downloads_everything_the_service_needs_and_no_encoders(tmp_path):
    result = run(tmp_path)
    assert result.returncode == 0, result.stderr
    assert pipeline_config.missing_weights(tmp_path / "my weights") == []
    names = [p.name for p in (tmp_path / "my weights").rglob("*.safetensors")]
    assert len(names) == 10 and not any("_enc_" in n for n in names)


def test_a_refused_download_is_an_error(tmp_path):
    result = run(tmp_path, REFUSE="facebook/dinov3-vitl16-pretrain-lvd1689m")
    assert result.returncode != 0
    assert "restricted" in result.stderr and "weights are in" not in result.stdout
