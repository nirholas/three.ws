"""Prepare TRELLIS.2's pipeline.json so every model loads from a local folder.

Standard library only. Upstream's pipeline.json points at three other places:

  * `sparse_structure_decoder` is a checkpoint in microsoft/TRELLIS-image-large.
  * `image_cond_model` is DINOv3, by its Hugging Face id.
  * `rembg_model` is briaai/RMBG-2.0, which is not licensed for commercial use.
    It is replaced with ZhengPeng7/BiRefNet (MIT). TRELLIS.2's wrapper class is
    written for BiRefNet and loads both.

download_weights.sh writes the folder this module expects.
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path

log = logging.getLogger("trellis2")

SS_DECODER = "ss_dec/ckpts/ss_dec_conv3d_16l8_fp16"
DINOV3_DIR = "dinov3"
BIREFNET_DIR = "birefnet"

CHECKPOINTS = (
    "ckpts/ss_flow_img_dit_1_3B_64_bf16",
    "ckpts/shape_dec_next_dc_f16c32_fp16",
    "ckpts/slat_flow_img2shape_dit_1_3B_512_bf16",
    "ckpts/slat_flow_img2shape_dit_1_3B_1024_bf16",
    "ckpts/tex_dec_next_dc_f16c32_fp16",
    "ckpts/slat_flow_imgshape2tex_dit_1_3B_512_bf16",
    "ckpts/slat_flow_imgshape2tex_dit_1_3B_1024_bf16",
    SS_DECODER,
)
REQUIRED_PATHS = (
    "pipeline.json",
    *(name + ext for name in CHECKPOINTS for ext in (".json", ".safetensors")),
    f"{DINOV3_DIR}/config.json",
    f"{DINOV3_DIR}/model.safetensors",
    f"{BIREFNET_DIR}/config.json",
    f"{BIREFNET_DIR}/BiRefNet_config.py",
    f"{BIREFNET_DIR}/birefnet.py",
    f"{BIREFNET_DIR}/model.safetensors",
)


def missing_weights(root: str | os.PathLike[str]) -> list[str]:
    """Every file the pipeline needs that is not under `root`."""
    return [rel for rel in REQUIRED_PATHS if not (Path(root) / rel).is_file()]


def localize(config: dict, root: str | os.PathLike[str]) -> dict:
    """A copy of `config` whose models all come from `root`."""
    out = json.loads(json.dumps(config))
    args = out["args"]
    args["models"]["sparse_structure_decoder"] = SS_DECODER
    args["image_cond_model"]["args"]["model_name"] = str(Path(root) / DINOV3_DIR)
    args["rembg_model"] = {
        "name": "BiRefNet",
        "args": {"model_name": str(Path(root) / BIREFNET_DIR)},
    }
    return out


def write_config_dir(root: str | os.PathLike[str], out_dir: str | os.PathLike[str]) -> None:
    """Fill `out_dir` with the edited pipeline.json and links to the weights.

    TRELLIS.2 looks for each model next to pipeline.json, and the weights folder
    may be mounted read-only.
    """
    source, target = Path(root).resolve(), Path(out_dir)
    config = json.loads((source / "pipeline.json").read_text(encoding="utf-8"))
    (target / "pipeline.json").write_text(json.dumps(localize(config, source), indent=2), encoding="utf-8")
    for entry in source.iterdir():
        if entry.name != "pipeline.json":
            (target / entry.name).symlink_to(entry)


class HubFallbackRefused(RuntimeError):
    """TRELLIS.2 tried to load a model from the Hugging Face Hub."""


def local_only_loader(original, config_dir: str):
    """Wrap trellis2.models.from_pretrained so that it only reads `config_dir`.

    When a checkpoint fails to load, TRELLIS.2 drops the error and tries the same
    name on the Hugging Face Hub. That fails too, with a message that hides the
    cause. So log the first error and refuse the second attempt.
    """

    def load(path: str, **kwargs):
        if not path.startswith(config_dir + "/"):
            raise HubFallbackRefused(
                f"not loading {path!r} from the Hugging Face Hub; the cause is the error logged above"
            )
        try:
            return original(path, **kwargs)
        except Exception:
            log.exception("loading %s failed", path[len(config_dir) + 1:])
            raise

    return load
