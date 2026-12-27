#!/usr/bin/env python3
"""
Pack Google's GNM Head v3 model into one compact binary the browser can run.

GNM Head (c) Google LLC, Apache-2.0: https://github.com/google/gnm
(mirror: https://github.com/fal-ai-community/GNM). The model data and the
semantic sampler weights ship inside that repository under the same license.

Input   a checkout of the GNM repository (only gnm/shape/data is read):
          gnm/shape/data/versions/v3_0/gnm_head.npz
          gnm/shape/data/semantic_sampler/identity_decoder_model.h5
          gnm/shape/data/semantic_sampler/expression_decoder_model.h5
Output  public/gnm/gnm-head-v3.bin (read by src/gnm/asset.js)

Needs only numpy and h5py. TensorFlow is not required: the two Keras decoders
are plain Dense stacks, so their weights are read straight from the .h5 files
and the layer order comes from the saved model_config.

    python3 -m venv .venv && .venv/bin/pip install numpy h5py
    .venv/bin/python scripts/gnm/convert.py --gnm /path/to/GNM

File layout (all little-endian)
    0   4 bytes  magic "GNMH"
    4   uint32   format version (1)
    8   uint32   header length H (bytes of UTF-8 JSON, space padded to 4)
    12  H bytes  header JSON: counts, names, section table, groups, sampler
    12+H         one raw-deflate stream (decode with DecompressionStream
                 'deflate-raw'); section offsets in the header index into the
                 inflated payload and are 4-byte aligned.

Section encodings
    raw             little-endian typed array (float32, uint16, uint8, int8)
    unorm16         uint16, value = q / 65535 (UVs; error <= 7.6e-6 UV units)
    i16-delta-split basis groups. Shape [K, 3, n]: component, axis, vertex of
                    the group's own vertex list. Values are quantised to a fixed
                    step (1 micrometre by default), delta coded along the vertex
                    axis, and stored as all low bytes followed by all high bytes
                    so deflate sees two smooth byte planes. Decode: reassemble
                    int16, prefix-sum along the vertex axis, multiply by step.

Only exact zeros are dropped (each blendshape group lists the vertices it moves
at all), so the only approximation is the quantisation step. The script prints
the largest per-value error and the largest vertex error it causes on random
parameter sets, and stores both in the header.
"""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
import zlib
from collections import OrderedDict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_OUT = ROOT / "public" / "gnm" / "gnm-head-v3.bin"
FORMAT_VERSION = 1
NPZ_REL = Path("gnm/shape/data/versions/v3_0/gnm_head.npz")
SAMPLER_REL = Path("gnm/shape/data/semantic_sampler")

# Label vocabularies, in the order of the IntEnums in gnm/shape/semantic_sampler.py.
GENDERS = ["female", "male"]
ETHNICITIES = ["middle_eastern", "asian", "white", "black"]
EXPRESSIONS = [
    "surprise", "disgust", "suck", "compress_face", "stretch_face", "happy", "squint",
    "platysma", "blow", "funneler", "smile_wide", "corners_down", "pucker", "wink_left",
    "wink_right", "mouth_left", "mouth_right", "lips_roll_in", "snarl", "tongue_center",
]


# Values of the vertex_detail section, in assignment order (later wins).
VERTEX_DETAIL = ["none", "eye_exteriors", "scleras", "irises", "pupils", "gums", "mouth_sock"]


class Payload:
    """Accumulates 4-byte aligned sections and records the section table."""

    def __init__(self) -> None:
        self.chunks: list[bytes] = []
        self.size = 0
        self.sections: list[dict] = []

    def add(self, name: str, data: bytes, **meta) -> None:
        pad = (-self.size) % 4
        if pad:
            self.chunks.append(b"\0" * pad)
            self.size += pad
        self.sections.append({"name": name, "offset": self.size, "length": len(data), **meta})
        self.chunks.append(data)
        self.size += len(data)

    def add_raw(self, name: str, array: np.ndarray, dtype: str) -> None:
        arr = np.ascontiguousarray(array, dtype=np.dtype(dtype).newbyteorder("<"))
        self.add(name, arr.tobytes(), encoding="raw", dtype=dtype, shape=list(arr.shape))

    def bytes(self) -> bytes:
        return b"".join(self.chunks)


def basis_groups(names: np.ndarray) -> "OrderedDict[str, list[int]]":
    """Groups basis components by name prefix (head_000 -> head, tongue_mean -> tongue)."""
    groups: "OrderedDict[str, list[int]]" = OrderedDict()
    for i, raw in enumerate(names):
        name = str(raw)
        prefix = "tongue" if name == "tongue_mean" else re.sub(r"_\d+$", "", name)
        groups.setdefault(prefix, []).append(i)
    for prefix, idx in groups.items():
        if idx != list(range(idx[0], idx[0] + len(idx))):
            raise SystemExit(f"basis group {prefix} is not contiguous")
    return groups


def quantise_group(block: np.ndarray, step: float) -> tuple[bytes, np.ndarray, np.ndarray]:
    """block: (K, n, 3) float32. Returns (encoded bytes, dequantised block, vertex list)."""
    moved = np.nonzero(np.abs(block).max(axis=(0, 2)) > 0)[0]
    sub = block[:, moved, :]
    q = np.round(sub.astype(np.float64) / step)
    if np.abs(q).max() > 32767:
        raise SystemExit(f"quantisation step {step} overflows int16 (max {np.abs(q).max()})")
    q = q.astype(np.int32)
    qt = np.ascontiguousarray(q.transpose(0, 2, 1))  # (K, 3, n)
    delta = np.diff(qt, axis=2, prepend=0)
    if np.abs(delta).max() > 32767:
        raise SystemExit("delta coding overflows int16; use a larger --step")
    d16 = delta.astype("<i2").reshape(-1)
    planes = d16.view(np.uint8).reshape(-1, 2)
    encoded = planes[:, 0].tobytes() + planes[:, 1].tobytes()
    deq = np.zeros_like(block)
    deq[:, moved, :] = (q.astype(np.float64) * step).astype(np.float32)
    return encoded, deq, moved


def read_decoder(path: Path) -> dict:
    """Reads a Keras 2 Functional decoder: two inputs, Concatenate, Dense chain."""
    import h5py

    with h5py.File(path, "r") as f:
        cfg = f.attrs["model_config"]
        cfg = json.loads(cfg.decode() if isinstance(cfg, bytes) else cfg)
        layers = cfg["config"]["layers"]
        inputs = [l for l in layers if l["class_name"] == "InputLayer"]
        concat = [l for l in layers if l["class_name"] == "Concatenate"]
        dense = [l for l in layers if l["class_name"] == "Dense"]
        if len(inputs) != 2 or len(concat) != 1 or len(dense) + 3 != len(layers):
            raise SystemExit(f"{path.name}: unexpected decoder architecture")
        input_order = [n[0] for n in cfg["config"]["input_layers"]]
        concat_order = [n[0] for n in concat[0]["inbound_nodes"][0]]
        if input_order != concat_order:
            raise SystemExit(f"{path.name}: concatenation order differs from input order")
        dims = {l["name"]: l["config"]["batch_input_shape"][-1] for l in inputs}
        prev = concat[0]["name"]
        out = []
        for layer in dense:
            if layer["inbound_nodes"][0][0][0] != prev:
                raise SystemExit(f"{path.name}: Dense layers are not a simple chain")
            name = layer["name"]
            group = f["model_weights"][name][name]
            kernel = np.asarray(group["kernel:0"], dtype=np.float32)
            bias = np.asarray(group["bias:0"], dtype=np.float32)
            act = layer["config"]["activation"]
            if act not in ("relu", "linear") or not layer["config"]["use_bias"]:
                raise SystemExit(f"{path.name}: unsupported layer config in {name}")
            out.append({"name": name, "kernel": kernel, "bias": bias, "activation": act})
            prev = name
        return {
            "latent_dim": int(dims[input_order[0]]),
            "label_dim": int(dims[input_order[1]]),
            "layers": out,
            "keras_version": str(f.attrs.get("keras_version", b"")),
        }


def vertex_errors(exact: np.ndarray, deq: np.ndarray, coeffs: np.ndarray) -> float:
    """Largest |sum_k c_k (deq_k - exact_k)| over vertices/axes for each coefficient row."""
    diff = (deq.astype(np.float64) - exact.astype(np.float64)).reshape(exact.shape[0], -1)
    return float(np.abs(coeffs @ diff).max())


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--gnm", required=True, type=Path, help="path to a checkout of google/gnm")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--step", type=float, default=1e-6, help="basis quantisation step in metres")
    args = ap.parse_args()

    d = np.load(args.gnm / NPZ_REL, allow_pickle=False)
    template = d["template_vertex_positions"].astype(np.float32)
    V = template.shape[0]
    if V > 65535:
        raise SystemExit("vertex count no longer fits uint16 indices")

    pcr = d["pose_correctives_regressor"]
    if np.any(pcr):
        raise SystemExit("pose_correctives_regressor is non-zero in this model version; "
                         "the browser model does not evaluate correctives yet")

    parents = [int(p) for p in d["joint_parent_indices"]]
    for j, p in enumerate(parents[1:], start=1):
        if not 0 <= p < j:
            raise SystemExit("joint_parent_indices must list parents before children")

    payload = Payload()
    payload.add_raw("template_vertex_positions", template, "float32")
    payload.add_raw("template_joint_positions", d["template_joint_positions"], "float32")
    payload.add_raw("joint_identity_basis", d["joint_identity_basis"], "float32")
    payload.add_raw("skinning_weights", d["skinning_weights"], "float32")
    payload.add_raw("triangles", d["triangles"], "uint16")
    uv = d["triangle_uvs"].astype(np.float64)
    if uv.min() < 0 or uv.max() > 1:
        raise SystemExit("triangle_uvs outside [0, 1]")
    uvq = np.round(uv * 65535).astype("<u2")
    payload.add("triangle_uvs", uvq.tobytes(), encoding="unorm16", dtype="uint16", shape=list(uvq.shape))

    # Per-vertex mesh part (skin, eyes, teeth, tongue) from the vertex groups.
    component_names = [str(n) for n in d["mesh_component_names"]]
    group_names = [str(n) for n in d["vertex_group_names"]]
    part = np.full(V, 255, dtype=np.uint8)
    for ci, cname in enumerate(component_names):
        mask = d["vertex_groups"][group_names.index(cname)] > 0.5
        if np.any(part[mask] != 255):
            raise SystemExit(f"mesh components overlap at {cname}")
        part[mask] = ci
    if np.any(part == 255):
        raise SystemExit("some vertices belong to no mesh component")
    payload.add_raw("vertex_component", part, "uint8")

    # Per-vertex surface detail for rendering. The eyeball is two shells: an
    # outer cornea (eye_exteriors) around an inner ball that carries the sclera,
    # iris and pupil, so a renderer needs to know which is which.
    detail = np.zeros(V, dtype=np.uint8)
    for code, gname in enumerate(VERTEX_DETAIL[1:], start=1):
        detail[d["vertex_groups"][group_names.index(gname)] > 0.5] = code
    payload.add_raw("vertex_detail", detail, "uint8")

    rng = np.random.default_rng(20260101)
    report = {}
    groups_meta = []
    for basis_key, names_key in (("vertex_identity_basis", "identity_names"), ("expression_basis", "expression_names")):
        basis = d[basis_key].astype(np.float32)
        kind = "identity" if basis_key.startswith("vertex_identity") else "expression"
        exact_all = basis
        deq_all = np.zeros_like(basis)
        for gname, idx in basis_groups(d[names_key]).items():
            start, count = idx[0], len(idx)
            encoded, deq, moved = quantise_group(basis[start:start + count], args.step)
            deq_all[start:start + count] = deq
            payload.add_raw(f"{kind}.{gname}.vertices", moved.astype(np.uint16), "uint16")
            payload.add(f"{kind}.{gname}.basis", encoded, encoding="i16-delta-split", dtype="int16",
                        shape=[count, 3, int(moved.size)], step=args.step)
            groups_meta.append({"basis": kind, "name": gname, "start": start, "count": count,
                                "vertices": int(moved.size)})
        # Worst case on purpose: +-3 on every coefficient (the documented typical range edge),
        # plus uniform and standard-normal draws.
        K = basis.shape[0]
        coeffs = np.concatenate([
            3.0 * np.sign(rng.standard_normal((8, K))),
            rng.uniform(-3, 3, (16, K)),
            rng.standard_normal((16, K)),
        ])
        report[kind] = {
            "max_value_error_m": float(np.abs(deq_all.astype(np.float64) - exact_all).max()),
            "max_vertex_error_m": vertex_errors(exact_all, deq_all, coeffs),
            "max_vertex_error_unit_normal_m": vertex_errors(exact_all, deq_all, coeffs[24:]),
        }

    sampler_meta = {}
    for key, fname, labels in (
        ("identity", "identity_decoder_model.h5", {"gender": GENDERS, "ethnicity": ETHNICITIES}),
        ("expression", "expression_decoder_model.h5", {"expression": EXPRESSIONS}),
    ):
        dec = read_decoder(args.gnm / SAMPLER_REL / fname)
        layers = []
        for layer in dec["layers"]:
            kname = f"sampler.{key}.{layer['name']}.kernel"
            bname = f"sampler.{key}.{layer['name']}.bias"
            payload.add_raw(kname, layer["kernel"], "float32")
            payload.add_raw(bname, layer["bias"], "float32")
            layers.append({"kernel": kname, "bias": bname, "activation": layer["activation"],
                           "in": int(layer["kernel"].shape[0]), "out": int(layer["kernel"].shape[1])})
        sampler_meta[key] = {"latent_dim": dec["latent_dim"], "label_dim": dec["label_dim"],
                             "labels": labels, "layers": layers, "keras_version": dec["keras_version"]}
    if sampler_meta["identity"]["label_dim"] != len(GENDERS) + len(ETHNICITIES):
        raise SystemExit("identity decoder label width changed")
    if sampler_meta["expression"]["label_dim"] != len(EXPRESSIONS):
        raise SystemExit("expression decoder label width changed")

    raw = payload.bytes()
    comp = zlib.compressobj(9, zlib.DEFLATED, -15, 9)
    deflated = comp.compress(raw) + comp.flush()

    header = {
        "format": "gnm-head-browser",
        "formatVersion": FORMAT_VERSION,
        "model": {
            "name": "GNM Head",
            "version": str(d["version"]),
            "variant": str(d["variant"]),
            "copyright": "Copyright 2026 Google LLC",
            "license": "Apache-2.0",
            "source": "https://github.com/google/gnm",
        },
        "counts": {
            "vertices": V,
            "triangles": int(d["triangles"].shape[0]),
            "joints": len(parents),
            "identity": int(d["vertex_identity_basis"].shape[0]),
            "expression": int(d["expression_basis"].shape[0]),
        },
        "jointNames": [str(n) for n in d["joint_names"]],
        "jointParents": parents,
        "identityNames": [str(n) for n in d["identity_names"]],
        "expressionNames": [str(n) for n in d["expression_names"]],
        "meshComponents": component_names,
        "vertexDetail": VERTEX_DETAIL,
        "groups": groups_meta,
        "sampler": sampler_meta,
        "quantization": {"step_m": args.step, **report},
        "payload": {"encoding": "deflate-raw", "inflatedBytes": len(raw)},
        "sections": payload.sections,
    }
    hjson = json.dumps(header, separators=(",", ":")).encode()
    hjson += b" " * ((-len(hjson)) % 4)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    with open(args.out, "wb") as fh:
        fh.write(b"GNMH")
        fh.write(struct.pack("<II", FORMAT_VERSION, len(hjson)))
        fh.write(hjson)
        fh.write(deflated)

    total = args.out.stat().st_size
    print(f"wrote {args.out} ({total / 1e6:.2f} MB; payload {len(raw) / 1e6:.1f} MB inflated)")
    for kind, r in report.items():
        print(f"  {kind}: max value error {r['max_value_error_m'] * 1e3:.6f} mm, "
              f"max vertex error {r['max_vertex_error_m'] * 1e3:.6f} mm at |c|<=3 "
              f"({r['max_vertex_error_unit_normal_m'] * 1e3:.6f} mm for N(0,1) coefficients)")


if __name__ == "__main__":
    sys.exit(main())
