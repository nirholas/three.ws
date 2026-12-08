"""Score an exported signs.tflite on the signer-disjoint PopSign test split.

    python eval_islr.py --model out/signs.tflite --labels out/signs_labels.json \\
        --data gs://three-ws-datasets/popsign_v1_0 --report out/eval

Runs the exact file the worker serves, through the same ai-edge-litert
interpreter, on raw (T, 390) frames: nothing is re-implemented here. Writes
<report>.json (every number) and <report>.md (the table RESULTS.md quotes):
top-1, top-5, per-signer top-1, the 20 weakest signs and the most common
confusions. Exits 1 when top-1 is below --bar, so a run that misses the
quality bar cannot be mistaken for one that met it.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import tempfile
import time
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import shards  # noqa: E402

BAR = 0.80


def training_signers(splits: dict) -> set[str]:
    """Every signer the model saw while training or selecting a checkpoint.
    train_islr.py keys splits.json by the split names it used (train/val, or
    test/val for a smoke run), next to non-split entries such as the overlap list."""
    return {s for v in splits.values() if isinstance(v, dict) for s in v.get("signers", [])}


def run(model_path: str, clips: list[np.ndarray]) -> np.ndarray:
    from ai_edge_litert.interpreter import Interpreter

    runner = Interpreter(model_path=model_path).get_signature_runner()
    name = list(runner.get_input_details().keys())[0]
    return np.stack([next(iter(runner(**{name: c.astype(np.float32)}).values())).reshape(-1) for c in clips])


def score(logits: np.ndarray, labels: np.ndarray, signers: list[str], names: list[str]) -> dict:
    pred = logits.argmax(1)
    top5 = np.argsort(-logits, axis=1)[:, :5]
    hit1 = pred == labels
    hit5 = (top5 == labels[:, None]).any(1)

    per_class = defaultdict(lambda: [0, 0])
    for y, h in zip(labels, hit1):
        per_class[int(y)][0] += int(h)
        per_class[int(y)][1] += 1
    class_acc = {names[k]: v[0] / v[1] for k, v in per_class.items()}
    per_signer = defaultdict(lambda: [0, 0])
    for s, h in zip(signers, hit1):
        per_signer[s][0] += int(h)
        per_signer[s][1] += 1
    confusions = Counter((names[int(y)], names[int(p)]) for y, p in zip(labels, pred) if y != p)
    return {
        "clips": int(len(labels)),
        "top1": round(float(hit1.mean()), 4),
        "top5": round(float(hit5.mean()), 4),
        "per_signer_top1": {s: round(v[0] / v[1], 4) for s, v in sorted(per_signer.items())},
        "worst_signs": [
            {"sign": n, "top1": round(a, 4), "clips": per_class[names.index(n)][1]}
            for n, a in sorted(class_acc.items(), key=lambda kv: kv[1])[:20]
        ],
        "top_confusions": [{"true": t, "predicted": p, "count": c} for (t, p), c in confusions.most_common(20)],
    }


def markdown(r: dict) -> str:
    lines = [
        "| split | clips | signers | top-1 | top-5 | bar |",
        "|---|---|---|---|---|---|",
        f"| {r['split']} | {r['clips']} | {len(r['per_signer_top1'])} | {r['top1']:.2%} | {r['top5']:.2%} | {r['bar']:.0%} {'met' if r['passed'] else 'MISSED'} |",
        "",
        "Per signer (top-1): " + ", ".join(f"{s} {a:.1%}" for s, a in r["per_signer_top1"].items()),
        "",
        "| weakest sign | top-1 | clips |",
        "|---|---|---|",
        *[f"| {w['sign']} | {w['top1']:.1%} | {w['clips']} |" for w in r["worst_signs"]],
        "",
        "| true | predicted | count |",
        "|---|---|---|",
        *[f"| {c['true']} | {c['predicted']} | {c['count']} |" for c in r["top_confusions"]],
        "",
        f"Model sha256 `{r['model_sha256']}`, {r['model_bytes']} bytes, {r['ms_per_clip']:.1f} ms per clip on CPU.",
    ]
    return "\n".join(lines) + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", required=True)
    ap.add_argument("--labels", required=True)
    ap.add_argument("--data", required=True, help="dataset root, gs:// or local")
    ap.add_argument("--split", default="test")
    ap.add_argument("--report", required=True, help="output path without extension")
    ap.add_argument("--cache", default=os.environ.get("SHARD_CACHE", os.path.join(tempfile.gettempdir(), "popsign-shards")))
    ap.add_argument("--bar", type=float, default=BAR)
    ap.add_argument("--train-signers", help="splits.json from train_islr.py, to prove the split is signer-disjoint")
    args = ap.parse_args()

    label_map = json.loads(Path(args.labels).read_text())
    names = [""] * len(label_map)
    for n, i in label_map.items():
        names[i] = n
    data = shards.load_split(args.data, args.split, label_map, args.cache)
    overlap: list[str] = []
    if args.train_signers:
        seen = json.loads(Path(args.train_signers).read_text())
        trained = training_signers(seen)
        overlap = sorted(trained & set(data.signers))
        if overlap:
            raise SystemExit(f"{args.split} shares signers with training: {overlap}")

    t0 = time.time()
    logits = run(args.model, data.clips)
    ms = (time.time() - t0) * 1000 / max(1, len(data))
    report = score(logits, np.array(data.labels), data.signers, names)
    model_bytes = Path(args.model).read_bytes()
    report |= {
        "split": args.split,
        "bar": args.bar,
        "passed": report["top1"] >= args.bar,
        "signer_overlap_with_training": overlap if args.train_signers else None,
        "model_sha256": hashlib.sha256(model_bytes).hexdigest(),
        "model_bytes": len(model_bytes),
        "ms_per_clip": round(ms, 2),
    }
    rep = Path(args.report)
    rep.parent.mkdir(parents=True, exist_ok=True)
    rep.with_suffix(".json").write_text(json.dumps(report, indent=1))
    rep.with_suffix(".md").write_text(markdown(report))
    print(json.dumps({k: report[k] for k in ("split", "clips", "top1", "top5", "bar", "passed")}))
    if not report["passed"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
