"""
Apply MHR identity (shape) vectors to the MHR template without mhr_model.pt.

templates/mhr_shape.npz is the template's shape sidecar, written by
scripts/build-mhr-template-data.py from MHR's own forward pass: the mean LOD1
mesh, the 45 identity directions (int16, one scale per direction, 0.005 mm
resolution), the source vertex of every Body and Head vertex, and the anchor
kernel the generated parts (eyes, teeth, tongue, mouth) follow the face by. MHR's
shape model is linear in the identity vector, so applying it is one weighted sum.

Identity components 0-19 are body, 20-39 head, 40-44 hands, in MHR's own units
(1 = one standard deviation). Hand and head components move vertices only; the
skeleton does not change with identity, which is why a shaped body keeps the
template's joints (the stature presets rescale them, see bodyTypes).

Frames: the sidecar is MHR centimetres, +Y up. The template GLB is metres with
the feet on y = 0: position_m = (cm + [0, floor_shift_cm, 0]) * 0.01.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np

SIDECAR = Path(__file__).parent / "templates" / "mhr_shape.npz"
IDENTITY_PARAMS = 45
GENERATED_PARTS = ("Eyes", "Teeth", "Tongue", "Mouth")
SKIN_PARTS = ("Body", "Head")


@dataclass(frozen=True)
class MhrShape:
    mean_cm: np.ndarray  # (V, 3) float32
    basis_cm: np.ndarray  # (45, V, 3) float32, dequantised
    floor_shift_cm: float
    src: dict  # "Body" / "Head" -> (n,) source vertex per part vertex
    anchor_idx: dict  # generated part -> (n, K) skin vertex ids
    anchor_w: dict  # generated part -> (n, K) weights
    part_cm: dict  # generated part -> (n, 3) rest positions


def load(path: Path = SIDECAR) -> MhrShape:
    with np.load(path) as z:
        basis = z["basis_q"].astype(np.float32) * z["basis_scale"][:, None, None]
        return MhrShape(
            mean_cm=z["mean_cm"],
            basis_cm=basis,
            floor_shift_cm=float(z["floor_shift_cm"]),
            src={p: z[f"src_{p}"] for p in SKIN_PARTS},
            anchor_idx={p: z[f"anchor_idx_{p}"] for p in GENERATED_PARTS},
            anchor_w={p: z[f"anchor_w_{p}"] for p in GENERATED_PARTS},
            part_cm={p: z[f"part_cm_{p}"] for p in GENERATED_PARTS},
        )


def _identity(identity) -> np.ndarray:
    ident = np.asarray(identity, dtype=np.float64).reshape(-1)
    if ident.shape[0] > IDENTITY_PARAMS:
        raise ValueError(f"MHR has {IDENTITY_PARAMS} identity parameters, got {ident.shape[0]}")
    return ident


def vertices_cm(shape: MhrShape, identity) -> np.ndarray:
    """The LOD1 mesh (V, 3) in MHR centimetres for an identity vector (shorter
    vectors are zero padded), equal to the `mhr` forward pass at rest."""
    ident = _identity(identity)
    return shape.mean_cm.astype(np.float64) + np.tensordot(ident, shape.basis_cm[: len(ident)], axes=1)


def part_positions(shape: MhrShape, identity, part: str, scale: float = 1.0) -> np.ndarray:
    """A template part's vertex positions in template metres for an identity
    vector. Body and Head are the shaped skin; Eyes, Teeth, Tongue and Mouth move
    with the face through their anchor kernel. `scale` is the uniform stature
    scale (the presets' bodyMasculine / bodyFeminine use one)."""
    ident = _identity(identity)
    skin = vertices_cm(shape, ident)
    if part in SKIN_PARTS:
        cm = skin[shape.src[part]]
    elif part in GENERATED_PARTS:
        delta = skin - shape.mean_cm
        idx, w = shape.anchor_idx[part], shape.anchor_w[part].astype(np.float64)
        cm = shape.part_cm[part] + (delta[idx] * w[:, :, None]).sum(1)
    else:
        raise ValueError(f"unknown template part {part!r}")
    lift = np.array([0.0, shape.floor_shift_cm, 0.0])
    return (cm + lift) * scale * 0.01
