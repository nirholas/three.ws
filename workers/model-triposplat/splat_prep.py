"""
Pure helpers for the TripoSplat worker: input decoding, density validation and
output naming. Free of torch, FastAPI and google-cloud so the whole pre-inference
path runs on a CPU box and gates the Docker build (see test_splat_prep.py).
"""

from __future__ import annotations

import base64
import binascii
import math
from typing import Callable

from PIL import Image

from worker_security import UnsupportedImageError, open_caller_image

# Upstream's TripoSplatPipeline asserts 32,768 <= num_gaussians <= 262,144
# (`_validate_num_gaussians` in triposplat.py). Refusing out-of-range counts here
# turns that assertion into an input error instead of a failed GPU job.
MIN_GAUSSIANS = 32768
MAX_GAUSSIANS = 262144
DEFAULT_GAUSSIANS = 131072
BLOB_PREFIX = "raw-splats/triposplat"

# The five checkpoints TripoSplatPipeline needs, keyed by its constructor
# argument, as paths relative to the weights prefix (the Hugging Face layout of
# VAST-AI/TripoSplat that stage-assets.sh mirrors into the bucket).
WEIGHT_FILES = {
    "ckpt_path": "diffusion_models/triposplat_fp16.safetensors",
    "decoder_path": "vae/triposplat_vae_decoder_fp16.safetensors",
    "dinov3_path": "clip_vision/dino_v3_vit_h.safetensors",
    "flux2_vae_encoder_path": "vae/flux2-vae.safetensors",
    "rmbg_path": "background_removal/birefnet.safetensors",
}
MAX_IMAGE_BYTES = 25 * 1024 * 1024


def decode_data_uri(src: str) -> bytes:
    if "," not in src:
        raise ValueError("malformed data URI: no payload separator")
    header, payload = src.split(",", 1)
    if "base64" not in header:
        raise ValueError("unsupported data URI: only base64 payloads are accepted")
    try:
        return base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("malformed data URI: payload is not valid base64") from exc


def open_rgba(data: bytes) -> Image.Image:
    if len(data) > MAX_IMAGE_BYTES:
        raise ValueError("image is larger than the 25 MB limit")
    try:
        return open_caller_image(data, "RGBA")
    except UnsupportedImageError as exc:
        raise ValueError("image bytes could not be decoded (send PNG, JPEG or WEBP)") from exc


def decode_image(src: str, *, fetch: Callable[[str], bytes]) -> Image.Image:
    """One caller-supplied image source to an RGBA image.

    ``data:image/...`` URIs decode in-process; ``https://`` URLs go through
    ``fetch`` (the SSRF-hardened fetcher in worker_security). Anything else is
    refused before it can reach the network.
    """
    if src.startswith("data:image"):
        return open_rgba(decode_data_uri(src))
    if src.startswith("https://"):
        return open_rgba(fetch(src))
    raise ValueError(f"unsupported image source: {src[:60]}")


def clamp_gaussians(value: int | None) -> int:
    """Validate a requested Gaussian count; None selects the default."""
    if value is None:
        return DEFAULT_GAUSSIANS
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("num_gaussians must be an integer")
    if value < MIN_GAUSSIANS or value > MAX_GAUSSIANS:
        raise ValueError(f"num_gaussians must be between {MIN_GAUSSIANS} and {MAX_GAUSSIANS}")
    return value


def pipeline_weight_paths(local_dir: str) -> dict[str, str]:
    """TripoSplatPipeline constructor kwargs pointing at a staged weights dir."""
    return {arg: f"{local_dir.rstrip('/')}/{rel}" for arg, rel in WEIGHT_FILES.items()}


def weight_blob_names(prefix: str) -> list[str]:
    """GCS object names to stage, under the bucket's weights prefix."""
    base = prefix.strip("/")
    return [f"{base}/{rel}" if base else rel for rel in WEIGHT_FILES.values()]


def splat_blob_name(task_id: str, ext: str) -> str:
    if ext not in ("ply", "splat"):
        raise ValueError("unsupported splat extension")
    return f"{BLOB_PREFIX}/{task_id}.{ext}"


# PLY has no IANA registration; application/x-ply is what the rest of the
# platform stores PLY splats as (api/_lib/splat-avatar-store.js). The raw
# .splat array has no registered type at all, so it stays octet-stream.
_SPLAT_CONTENT_TYPES = {"ply": "application/x-ply", "splat": "application/octet-stream"}


def splat_upload_headers(task_id: str, ext: str) -> dict[str, str]:
    """Content type and download name for one output file."""
    if ext not in _SPLAT_CONTENT_TYPES:
        raise ValueError("unsupported splat extension")
    return {
        "content_type": _SPLAT_CONTENT_TYPES[ext],
        "content_disposition": f'attachment; filename="triposplat-{task_id}.{ext}"',
    }


def splat_public_url(bucket: str, blob_name: str) -> str:
    return f"https://storage.googleapis.com/{bucket}/{blob_name}"


# ── Output validation ────────────────────────────────────────────────────────
# A job is marked done only once both files parse as the format they claim to
# be. Without this a truncated write, a NaN-poisoned decoder pass or an
# all-transparent cloud uploads, the job reports done, and the viewer opens a
# blank stage with nothing to say about why.

SPLAT_RECORD_BYTES = 32  # antimatter15 layout: f32 xyz, f32 scale xyz, u8 rgba, u8 quat
PLY_REQUIRED_PROPS = frozenset(
    ["x", "y", "z", "opacity", "f_dc_0", "f_dc_1", "f_dc_2",
     "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"]
)
_PLY_TYPE_BYTES = {
    "char": 1, "uchar": 1, "int8": 1, "uint8": 1,
    "short": 2, "ushort": 2, "int16": 2, "uint16": 2,
    "int": 4, "uint": 4, "int32": 4, "uint32": 4, "float": 4, "float32": 4,
    "double": 8, "float64": 8,
}
_PLY_HEADER_LIMIT = 16 * 1024


class InvalidSplatOutput(RuntimeError):
    """The model produced files that do not parse as the splat formats claimed.

    Deliberately not a ValueError: main.py treats ValueError as a caller input
    problem, and a broken output is the worker's failure, refunded like any other.
    """


def validate_splat_bytes(data: bytes) -> int:
    """Check an antimatter15 ``.splat`` buffer; return its Gaussian count."""
    if not data:
        raise InvalidSplatOutput(".splat is empty")
    if len(data) % SPLAT_RECORD_BYTES:
        raise InvalidSplatOutput(f".splat is {len(data)} bytes, not a whole number of 32-byte records")
    count = len(data) // SPLAT_RECORD_BYTES
    # 8 little-endian floats per record; the first 6 are position and scale. A
    # sum is non-finite exactly when one of its terms is (float32 values cannot
    # overflow a double sum), so one strided pass per column checks every record.
    floats = memoryview(data).cast("f")
    for column in range(6):
        if not math.isfinite(sum(floats[column::8])):
            raise InvalidSplatOutput(".splat has a non-finite position or scale")
    if not any(data[27::SPLAT_RECORD_BYTES]):
        raise InvalidSplatOutput(".splat has no visible Gaussian (every opacity is zero)")
    return count


def validate_ply_bytes(data: bytes) -> int:
    """Check a binary little-endian 3DGS ``.ply``; return its vertex count."""
    end = data.find(b"end_header\n", 0, _PLY_HEADER_LIMIT)
    if not data.startswith(b"ply\n") or end < 0:
        raise InvalidSplatOutput(".ply has no PLY header")
    header = data[:end].decode("ascii", errors="replace").splitlines()
    if "format binary_little_endian 1.0" not in header:
        raise InvalidSplatOutput(".ply is not binary little-endian")
    elements: list[list] = []  # [name, count, stride, props]
    for line in header:
        parts = line.split()
        if not parts:
            continue
        if parts[0] == "element" and len(parts) == 3 and parts[2].isdigit():
            elements.append([parts[1], int(parts[2]), 0, set()])
        elif parts[0] == "property" and elements:
            if len(parts) != 3 or parts[1] not in _PLY_TYPE_BYTES:
                raise InvalidSplatOutput(f".ply has an unsupported property: {line.strip()}")
            elements[-1][2] += _PLY_TYPE_BYTES[parts[1]]
            elements[-1][3].add(parts[2])
    vertex = next((e for e in elements if e[0] == "vertex"), None)
    if vertex is None or vertex[1] <= 0:
        raise InvalidSplatOutput(".ply has no vertices")
    missing = PLY_REQUIRED_PROPS - vertex[3]
    if missing:
        raise InvalidSplatOutput(f".ply is missing Gaussian properties: {', '.join(sorted(missing))}")
    body = len(data) - (end + len(b"end_header\n"))
    expected = sum(e[1] * e[2] for e in elements)
    if body != expected:
        raise InvalidSplatOutput(f".ply body is {body} bytes, header describes {expected}")
    return vertex[1]


def validate_splat_outputs(ply: bytes, splat: bytes) -> int:
    """Validate both files of one job; return the Gaussian count they share."""
    splat_count = validate_splat_bytes(splat)
    ply_count = validate_ply_bytes(ply)
    if splat_count != ply_count:
        raise InvalidSplatOutput(f".splat holds {splat_count} Gaussians but .ply holds {ply_count}")
    return splat_count
