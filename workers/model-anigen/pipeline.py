"""One picture in, one rigged GLB out, with AniGen in this process.

AniGen always runs with fill_holes=False and texture_size=0. Both options need
nvdiffrast, whose licence forbids commercial use (see patch_anigen.py). The GLB
carries the predicted vertex colours instead of a texture.
"""

from __future__ import annotations

import gc
import io
import threading
from pathlib import Path
from typing import Optional

from PIL import Image, ImageChops, ImageOps

from worker_security import CALLER_IMAGE_FORMATS, UnsupportedImageError, open_caller_image

# Relative on purpose: AniGen opens its other checkpoints relative to the
# current directory too, so all of them come from one ckpts/ folder.
SS_FLOW_PATH = "ckpts/anigen/ss_flow_solo"
SLAT_FLOW_PATH = "ckpts/anigen/slat_flow_auto"

MAX_IMAGE_PIXELS = 50_000_000
# AniGen works on a 518 px crop of the subject, and the normal map is computed
# at the picture's own size on the GPU, so larger input only costs memory.
MAX_IMAGE_SIDE = 2048
# Below this, AniGen or the normal model scales the short side of a long, thin
# picture down to nothing.
MIN_IMAGE_SIDE = 8

_load_lock = threading.Lock()
_pipeline = None


class GenerationError(RuntimeError):
    """AniGen ran but gave no usable rig. The message is safe to return."""


def _grey_16_to_8_bit(image: Image.Image) -> Image.Image:
    """Pillow's own conversion clips every value above 255 to white. That also
    spoils the one grey value a PNG can mark as transparent, so both are done here."""
    wide = image.convert("I")
    clear = wide.info.pop("transparency", None)
    grey = wide.point(lambda value: value / 256).convert("L")
    if isinstance(clear, int):
        above = wide.point(lambda value: value - clear).convert("L")
        below = wide.point(lambda value: value * -1 + clear).convert("L")
        grey.putalpha(ImageChops.lighter(above, below).point(lambda distance: 255 if distance else 0))
    return grey


def prepare_image(data: bytes) -> Image.Image:
    """Decode a caller's PNG, JPEG or WebP: upright, at most MAX_IMAGE_SIDE,
    RGBA if it has transparency and RGB if not.

    AniGen cuts the subject out with the alpha channel when there is one. It has to
    get the picture upright: its background removal follows the EXIF rotation
    and its normal map does not.
    """
    try:
        with Image.open(io.BytesIO(data), formats=list(CALLER_IMAGE_FORMATS)) as header:
            width, height = header.size
    except Exception as exc:  # noqa: BLE001 - Pillow raises many types for hostile input
        raise UnsupportedImageError("image is not a decodable PNG, JPEG or WEBP file") from exc
    if width * height > MAX_IMAGE_PIXELS:
        raise UnsupportedImageError(f"image is larger than {MAX_IMAGE_PIXELS // 1_000_000} megapixels")
    image = open_caller_image(data)
    try:
        image = ImageOps.exif_transpose(image)
        if image.mode.startswith("I"):
            image = _grey_16_to_8_bit(image)
        image = image.convert("RGBA" if image.has_transparency_data else "RGB")
        image.thumbnail((MAX_IMAGE_SIDE, MAX_IMAGE_SIDE), Image.Resampling.LANCZOS)
    except Exception as exc:  # noqa: BLE001 - a broken EXIF block raises many types
        raise UnsupportedImageError("image has broken metadata or pixels") from exc
    if min(image.size) < MIN_IMAGE_SIDE:
        raise UnsupportedImageError(
            f"image is too small or too narrow: each side needs {MIN_IMAGE_SIDE} px "
            f"after the long side is reduced to {MAX_IMAGE_SIDE} px")
    if image.mode == "RGBA" and image.getextrema()[3][1] == 0:
        raise UnsupportedImageError("image is fully transparent")
    return image


def load_pipeline(device: str = "cuda"):
    """Load AniGen once and return it. Imported here, not at the top, so the
    rest of the service can be tested without torch and AniGen."""
    global _pipeline
    with _load_lock:
        if _pipeline is None:
            from anigen.pipelines import AnigenImageTo3DPipeline

            loaded = AnigenImageTo3DPipeline.from_pretrained(
                ss_flow_path=SS_FLOW_PATH, slat_flow_path=SLAT_FLOW_PATH, device=device
            )
            loaded.cuda()
            _pipeline = loaded
        return _pipeline


def run_anigen(image: Image.Image, output_glb: Path, *, seed: int) -> int:
    """Write a rigged GLB to `output_glb` and return its number of joints."""
    outputs = load_pipeline().run(
        image,
        seed=seed,
        joints_density=1,
        fill_holes=False,
        texture_size=0,
        output_glb=str(output_glb),
    )
    joints = outputs.get("joints")
    if joints is None or len(joints) == 0:
        raise GenerationError("AniGen predicted no skeleton for this picture")
    # AniGen prints a warning and returns when it cannot write the file.
    if not output_glb.is_file():
        raise GenerationError("AniGen wrote no GLB for this picture")
    return len(joints)


def gpu_name() -> Optional[str]:
    """The GPU torch can use, or None."""
    try:
        import torch
    except ImportError:
        return None
    return torch.cuda.get_device_name(0) if torch.cuda.is_available() else None


def release_gpu_memory() -> None:
    gc.collect()
    if gpu_name():
        import torch

        torch.cuda.empty_cache()
        torch.cuda.ipc_collect()
