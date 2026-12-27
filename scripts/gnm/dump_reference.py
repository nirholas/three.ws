#!/usr/bin/env python3
"""
Write the reference fixture tests/gnm-head.test.js checks the browser model against.

Everything is computed by Google's own GNM code (gnm/shape/gnm_numpy.py and
gnm/shape/semantic_sampler.py from a checkout of github.com/google/gnm), so the
fixture is ground truth, not a second port:

  * NumPy random streams: SeedSequence state words, raw PCG64 output and
    standard-normal draws for several seeds.
  * Semantic sampler outputs (sample/blend identity and expression).
  * Forward passes for random identity, expression, rotation and translation
    parameters, at a fixed spread of vertices that covers every mesh part.

semantic_sampler.py imports TensorFlow only to load the two Keras decoders and
for keras.utils.to_categorical. TensorFlow is a 600 MB install, so this script
hands the sampler a small stand-in module while it is imported: load_model
reads the same .h5 weights with h5py and runs the Dense stack in float32
NumPy, to_categorical is the usual float32 one-hot. The sampler's own logic
(latent draws, weight normalisation, blending) runs unmodified.

    .venv/bin/pip install numpy h5py "etils[enp,epath]" absl-py
    .venv/bin/python scripts/gnm/dump_reference.py --gnm /path/to/GNM \
        [--full-out /tmp/gnm-full.bin]

--full-out also writes every vertex of every forward case (float32, case-major)
for a one-off full-mesh comparison; that file is not committed.
"""

from __future__ import annotations

import argparse
import json
import sys
import types
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_OUT = ROOT / "tests" / "_fixtures" / "gnm-head-reference.json"
sys.path.insert(0, str(Path(__file__).resolve().parent))
from convert import read_decoder  # noqa: E402


class _NumpyDecoder:
    def __init__(self, path: str) -> None:
        dec = read_decoder(Path(path))
        self.layers = dec["layers"]
        self.inputs = [types.SimpleNamespace(shape=(None, dec["latent_dim"])),
                       types.SimpleNamespace(shape=(None, dec["label_dim"]))]

    def predict(self, inputs, verbose=0):
        x = np.concatenate([np.asarray(a, dtype=np.float32) for a in inputs], axis=-1)
        for layer in self.layers:
            x = (x @ layer["kernel"] + layer["bias"]).astype(np.float32)
            if layer["activation"] == "relu":
                x = np.maximum(x, np.float32(0))
        return x


def _tensorflow_stand_in() -> types.ModuleType:
    def to_categorical(y, num_classes=None, dtype="float32"):
        y = np.asarray(y, dtype=int).reshape(-1)
        out = np.zeros((y.size, num_classes), dtype=dtype)
        out[np.arange(y.size), y] = 1
        return out

    tf = types.ModuleType("tensorflow")
    tf.keras = types.SimpleNamespace(
        models=types.SimpleNamespace(load_model=lambda p, *a, **k: _NumpyDecoder(str(p))),
        utils=types.SimpleNamespace(to_categorical=to_categorical),
    )
    return tf


def f32list(a) -> list:
    return [float(np.float32(x)) for x in np.asarray(a, dtype=np.float32).reshape(-1)]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--gnm", required=True, type=Path)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--full-out", type=Path)
    args = ap.parse_args()

    sys.path.insert(0, str(args.gnm))
    from gnm.shape import gnm_numpy  # noqa: E402

    # The stand-in is visible only while semantic_sampler imports it. Left in
    # sys.modules, etils would mistake it for real TensorFlow inside gnm_numpy.
    sys.modules["tensorflow"] = _tensorflow_stand_in()
    try:
        from gnm.shape import semantic_sampler as ss  # noqa: E402
    finally:
        del sys.modules["tensorflow"]

    gnm = gnm_numpy.GNM.from_local(version=gnm_numpy.GNMMajorVersion.V3, variant=gnm_numpy.GNMVariant.HEAD)
    ids = ss.IdentitySampler()
    exs = ss.ExpressionSampler()

    fixture: dict = {"source": "github.com/google/gnm (gnm_numpy + semantic_sampler)", "numpy": np.__version__}

    # 1. Random streams.
    rng_cases = []
    for seed in [0, 1, 7, 42, 2026, 123456789, 4294967295, 2**40 + 5]:
        state = np.random.SeedSequence(seed).generate_state(8, np.uint32)
        raw = np.random.default_rng(seed).bit_generator.random_raw(6)
        normals = np.random.default_rng(seed).normal(size=400)
        rng_cases.append({"seed": str(seed), "seedSequence": [int(x) for x in state],
                          "rawUint64": [str(int(x)) for x in raw], "normals": [float(x) for x in normals]})
    fixture["rng"] = rng_cases

    # 2. Semantic sampler.
    G, E, X = ss.Gender, ss.Ethnicity, ss.Expression
    sampler_cases = []
    for seed, g, e in [(0, G.FEMALE, E.WHITE), (11, G.MALE, E.ASIAN), (2026, G.FEMALE, E.BLACK),
                       (4294967295, G.MALE, E.MIDDLE_EASTERN)]:
        v = ids.sample_identity(g, e, rng=np.random.default_rng(seed))[0]
        sampler_cases.append({"op": "sampleIdentity", "seed": seed, "args": [g.name.lower(), e.name.lower()],
                              "out": f32list(v)})
    for seed, x in [(0, X.HAPPY), (5, X.SURPRISE), (99, X.TONGUE_CENTER), (31337, X.WINK_LEFT)]:
        v = exs.sample_expression(x, rng=np.random.default_rng(seed))[0]
        sampler_cases.append({"op": "sampleExpression", "seed": seed, "args": [x.name.lower()], "out": f32list(v)})
    for seed, gw, ew in [(3, {G.FEMALE: 1.0}, {E.WHITE: 0.3, E.BLACK: 0.7}),
                         (8, {G.FEMALE: 0.25, G.MALE: 0.75}, {E.ASIAN: 0.5, E.MIDDLE_EASTERN: 0.5})]:
        v = ids.blend_identities(gw, ew, rng=np.random.default_rng(seed))[0]
        sampler_cases.append({"op": "blendIdentities", "seed": seed,
                              "args": [[[k.name.lower(), w] for k, w in gw.items()],
                                       [[k.name.lower(), w] for k, w in ew.items()]],
                              "out": f32list(v)})
    for seed, w in [(4, {X.HAPPY: 0.6, X.SURPRISE: 0.4}), (77, {X.SNARL: 1.0, X.PUCKER: 2.0, X.BLOW: 0.5})]:
        v = exs.blend_expressions(w, rng=np.random.default_rng(seed))
        sampler_cases.append({"op": "blendExpressions", "seed": seed,
                              "args": [[[k.name.lower(), wt] for k, wt in w.items()]], "out": f32list(v)})
    fixture["sampler"] = sampler_cases

    # 3. Forward passes. Vertex spread: every 59th vertex plus the first vertex of each part.
    V = gnm.num_vertices
    part_first = [int(np.nonzero(gnm.vertex_group(n) > 0.5)[0][0]) for n in gnm.mesh_component_names]
    pick = sorted(set(range(0, V, 59)) | set(part_first))
    rng = np.random.default_rng(20261227)
    cases = []
    full = []
    semantic_rng = np.random.default_rng(424242)
    semantic_identity = ids.sample_identity(G.MALE, E.BLACK, rng=semantic_rng)[0]
    semantic_expression = exs.sample_expression(X.SMILE_WIDE, rng=semantic_rng)[0]
    for i in range(10):
        if i == 0:
            identity = np.zeros(gnm.identity_dim, np.float32)
            expression = np.zeros(gnm.expression_dim, np.float32)
            rotations = np.zeros((gnm.num_joints, 3), np.float32)
            translation = np.zeros(3, np.float32)
        elif i == 9:
            identity = semantic_identity.astype(np.float32)
            expression = semantic_expression.astype(np.float32)
            rotations = np.array([[0.1, -0.3, 0.05], [0.2, 0.25, -0.1], [0.05, 0.2, 0], [0.05, 0.3, 0]], np.float32)
            translation = np.array([0.01, -0.02, 0.03], np.float32)
        else:
            scale = 3.0 if i in (3, 6) else 1.0
            identity = (rng.standard_normal(gnm.identity_dim) * scale).clip(-3, 3).astype(np.float32)
            expression = (rng.standard_normal(gnm.expression_dim) * scale).clip(-3, 3).astype(np.float32)
            rotations = rng.uniform(-0.6, 0.6, (gnm.num_joints, 3)).astype(np.float32)
            translation = rng.uniform(-0.2, 0.2, 3).astype(np.float32)
        verts = np.asarray(gnm(identity, expression, rotations, translation), dtype=np.float64)
        full.append(verts.astype(np.float32))
        cases.append({
            "identity": f32list(identity), "expression": f32list(expression),
            "rotations": f32list(rotations), "translation": f32list(translation),
            "vertices": [round(float(x), 9) for x in verts[pick].reshape(-1)],
        })
    fixture["forward"] = {"vertexIndices": pick, "cases": cases}

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(fixture, separators=(",", ":")) + "\n")
    print(f"wrote {args.out} ({args.out.stat().st_size / 1e3:.0f} kB)")
    if args.full_out:
        np.stack(full).astype("<f4").tofile(args.full_out)
        print(f"wrote {args.full_out} ({len(full)} cases x {V} vertices)")


if __name__ == "__main__":
    main()
