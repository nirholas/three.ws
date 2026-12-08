"""Train the 250-sign classifier on PopSign landmark shards and export TFLite.

    python train_islr.py --data gs://three-ws-datasets/popsign_v1_0 \\
        --out gs://three-ws-datasets/popsign_v1_0/runs/<run> --epochs 120

Reads landmarks/<split>/<sign>.npz (prepare_popsign.py), trains on the train
split, selects the checkpoint by top-1 on the val split, and writes to --out:

    signs.tflite         raw (T, 390) frames in, 250 logits out (builtins only)
    signs_labels.json    {sign: class index}, the file the worker loads
    metrics.json         best epoch, val top-1/top-5, TFLite/Keras parity
    history.csv          per-epoch curves
    splits.json          clip and signer counts per split, signer overlap

The test split is never read here: eval_islr.py scores the exported file on it.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import tempfile
import time
from pathlib import Path

import numpy as np
import tensorflow as tf

import model as M
import shards

keras = tf.keras


# --- flip augmentation: check the face mirror table against the data -------


def face_mirror_error(clips: list[np.ndarray], aspect: float, max_frames: int = 20000) -> float:
    """Mean distance, in eye-corner widths, between the mean face shape and its
    mirror image under model.FACE_MIRROR. Frames are made isotropic (aspect =
    image height / width), centred between the outer eye corners and rotated
    level first. A correct table gives a few hundredths; a wrong layout, tenths."""
    face_x = np.array(M.FACE)
    rows, n = [], 0
    for c in clips:
        xy = np.stack([c[:, face_x], c[:, face_x + M.N_LM]], axis=-1)
        ok = np.isfinite(xy).all(axis=(1, 2))
        rows.append(xy[ok])
        n += int(ok.sum())
        if n >= max_frames:
            break
    fr = np.concatenate(rows) * np.array([1.0, aspect])
    idx = [M.LANDMARKS[k][1] for k in M.FACE]
    at = {i: j for j, i in enumerate(idx)}
    a, b = fr[:, at[33]], fr[:, at[263]]
    v = b - a
    ang = np.arctan2(v[:, 1], v[:, 0])[:, None]
    rel = fr - ((a + b) / 2)[:, None]
    level = np.stack(
        [rel[..., 0] * np.cos(-ang) - rel[..., 1] * np.sin(-ang), rel[..., 0] * np.sin(-ang) + rel[..., 1] * np.cos(-ang)], -1
    ) / np.linalg.norm(v, axis=1)[:, None, None]
    shape = level.mean(0)
    twin = np.array([at[M.FACE_MIRROR.get(i, i)] for i in idx])
    return float(np.abs(shape - shape[twin] * np.array([-1.0, 1.0])).sum(1).mean())


# --- augmentation (graph ops on raw x/y, before the shared preprocessing) ---


def make_augment(perm: np.ndarray):
    perm_t = tf.constant(perm, tf.int32)

    def augment(xy: tf.Tensor) -> tf.Tensor:
        """(T, 130, 2) raw image coordinates, NaN for missing -> augmented."""
        t = tf.shape(xy)[0]
        # Mirror: x -> 1 - x with left/right landmarks swapped (left-handed
        # signers are a mirror image of right-handed ones).
        flipped = tf.gather(tf.stack([1.0 - xy[..., 0], xy[..., 1]], -1), perm_t, axis=1)
        xy = tf.where(tf.random.uniform([]) < 0.5, flipped, xy)

        # Affine about the image centre: scale (slightly anisotropic, since
        # cameras differ in aspect), rotation, shear, shift.
        s = tf.random.uniform([], 0.8, 1.2)
        sx, sy = s * tf.random.uniform([], 0.9, 1.1), s * tf.random.uniform([], 0.9, 1.1)
        a = tf.random.uniform([], -0.25, 0.25)
        sh = tf.random.uniform([], -0.15, 0.15)
        c, si = tf.cos(a), tf.sin(a)
        mat = tf.reshape(tf.stack([sx * c, -sy * si + sh, sx * si, sy * c]), [2, 2])
        centred = xy - 0.5
        xy = tf.einsum("tlc,dc->tld", centred, mat) + 0.5 + tf.random.uniform([2], -0.08, 0.08)

        # Time: random crop to 80-100% of the clip, then a speed change.
        keep = tf.maximum(tf.cast(tf.cast(t, tf.float32) * tf.random.uniform([], 0.8, 1.0), tf.int32), 2)
        keep = tf.minimum(keep, t)
        start = tf.random.uniform([], 0, t - keep + 1, tf.int32)
        xy = xy[start : start + keep]
        new_t = tf.maximum(tf.cast(tf.cast(keep, tf.float32) * tf.random.uniform([], 0.7, 1.3), tf.int32), 2)
        xy = M.resample(xy, new_t)

        # Dropout of what a webcam tracker loses: a hand in a few frames, a
        # few whole frames, random single landmarks.
        nt = tf.shape(xy)[0]
        drop_l = tf.random.uniform([nt, 1]) < 0.05
        drop_r = tf.random.uniform([nt, 1]) < 0.05
        drop_f = tf.random.uniform([nt, 1]) < 0.05
        lm = tf.range(M.N_LM)
        is_l = tf.reduce_any(lm[:, None] == tf.constant(M.LEFT_HAND)[None, :], axis=1)[None, :]
        is_r = tf.reduce_any(lm[:, None] == tf.constant(M.RIGHT_HAND)[None, :], axis=1)[None, :]
        point = tf.random.uniform([nt, M.N_LM]) < 0.02
        mask = (drop_l & is_l) | (drop_r & is_r) | drop_f | point
        return tf.where(mask[..., None], tf.constant(np.nan, tf.float32), xy)

    return augment


# --- input pipeline ---------------------------------------------------------


def smoothed_sparse_ce(classes: int, smoothing: float):
    """Cross-entropy on integer labels with label smoothing. Keras 3's
    SparseCategoricalCrossentropy has no label_smoothing argument, so the
    labels are one-hot encoded here and handed to the categorical form."""

    def loss(y_true, logits):
        y = tf.one_hot(tf.reshape(tf.cast(y_true, tf.int32), [-1]), classes)
        return keras.losses.categorical_crossentropy(y, logits, from_logits=True, label_smoothing=smoothing)

    loss.__name__ = "smoothed_sparse_ce"
    return loss


def to_xy(clip: np.ndarray) -> np.ndarray:
    """(T, 390) raw columns -> (T, 130, 2) float16 x/y for compact storage."""
    return np.stack([clip[:, : M.N_LM], clip[:, M.N_LM : 2 * M.N_LM]], axis=-1).astype(np.float16)


def dataset(xys: list[np.ndarray], labels: np.ndarray, batch: int, augment=None, seed: int = 0) -> tf.data.Dataset:
    n = len(xys)

    def gen():
        order = np.random.default_rng(seed + int(time.time())).permutation(n) if augment else np.arange(n)
        for i in order:
            yield xys[i], labels[i]

    ds = tf.data.Dataset.from_generator(
        gen,
        output_signature=(
            tf.TensorSpec([None, M.N_LM, 2], tf.float16),
            tf.TensorSpec([], tf.int32),
        ),
    )

    def prep(xy, y):
        xy = tf.cast(xy, tf.float32)
        if augment is not None:
            xy = augment(xy)
        return M.preprocess_xy(xy), y

    ds = ds.map(prep, num_parallel_calls=tf.data.AUTOTUNE, deterministic=augment is None)
    return ds.batch(batch, drop_remainder=augment is not None).prefetch(tf.data.AUTOTUNE)


# --- TFLite parity ----------------------------------------------------------


def tflite_logits(path: str, clips: list[np.ndarray]) -> np.ndarray:
    from ai_edge_litert.interpreter import Interpreter

    runner = Interpreter(model_path=path).get_signature_runner()
    name = list(runner.get_input_details().keys())[0]
    return np.stack([next(iter(runner(**{name: c.astype(np.float32)}).values())).reshape(-1) for c in clips])


# --- main -------------------------------------------------------------------


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True, help="dataset root, gs:// or local")
    ap.add_argument("--out", required=True, help="run output, gs:// or local")
    ap.add_argument("--cache", default=os.environ.get("SHARD_CACHE", os.path.join(tempfile.gettempdir(), "popsign-shards")))
    ap.add_argument("--train-split", default="train")
    ap.add_argument("--val-split", default="val")
    ap.add_argument("--epochs", type=int, default=120)
    ap.add_argument("--batch", type=int, default=256)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--weight-decay", type=float, default=0.05)
    ap.add_argument("--dim", type=int, default=M.DIM)
    ap.add_argument("--drop", type=float, default=0.2)
    ap.add_argument("--max-per-class", type=int, help="smoke runs: cap clips per sign")
    args = ap.parse_args()

    work = Path(tempfile.mkdtemp(prefix="popsign-run-"))
    label_map = shards.label_map_from(args.data, args.train_split)
    print(json.dumps({"classes": len(label_map)}), flush=True)
    # float16 halves the resident set (about 7 GB for the full train split);
    # landmarks are image fractions, so the rounding is far below tracker noise.
    load = dict(dtype=np.float16, max_per_class=args.max_per_class)
    train = shards.load_split(args.data, args.train_split, label_map, args.cache, **load)
    val = shards.load_split(args.data, args.val_split, label_map, args.cache, **load)
    overlap = sorted(set(train.signers) & set(val.signers))
    splits = {
        s.name: {"clips": len(s), "signers": sorted(set(s.signers))} for s in (train, val)
    } | {"train_val_signer_overlap": overlap}
    print(json.dumps({k: (v if not isinstance(v, dict) else {"clips": v["clips"], "signers": len(v["signers"])}) for k, v in splits.items()}), flush=True)
    if overlap:
        raise SystemExit(f"train and val share signers {overlap}: selection would not be signer-disjoint")

    # PopSign is 1080x1920 portrait; MediaPipe normalises x by width, y by height.
    mirror_err = face_mirror_error(train.clips, aspect=1920 / 1080)
    print(json.dumps({"face_mirror_error": round(mirror_err, 4)}), flush=True)
    if mirror_err > 0.1:
        raise SystemExit(f"face mirror table does not fit the data (error {mirror_err:.3f})")
    perm = M.mirror_permutation()
    train_xy = [to_xy(c) for c in train.clips]
    val_xy = [to_xy(c) for c in val.clips]
    val_raw_sample = val.clips[:: max(1, len(val) // 300)]
    del train.clips

    steps = len(train_xy) // args.batch
    sched = keras.optimizers.schedules.CosineDecay(
        0.0, decay_steps=steps * args.epochs, warmup_target=args.lr, warmup_steps=steps * 3, alpha=0.02
    )
    model = M.build(len(label_map), dim=args.dim, drop=args.drop)
    model.compile(
        optimizer=keras.optimizers.AdamW(sched, weight_decay=args.weight_decay, clipnorm=1.0, use_ema=True, ema_momentum=0.999),
        loss=smoothed_sparse_ce(len(label_map), 0.1),
        metrics=["accuracy", keras.metrics.SparseTopKCategoricalAccuracy(5, name="top5")],
    )
    model.summary(print_fn=lambda s, **_: print(s, flush=True))

    best = work / "best.weights.h5"
    model.fit(
        dataset(train_xy, np.array(train.labels, np.int32), args.batch, make_augment(perm)),
        validation_data=dataset(val_xy, np.array(val.labels, np.int32), 512),
        epochs=args.epochs,
        verbose=2,
        callbacks=[
            keras.callbacks.SwapEMAWeights(swap_on_epoch=True),
            keras.callbacks.ModelCheckpoint(str(best), monitor="val_accuracy", mode="max", save_best_only=True, save_weights_only=True),
            keras.callbacks.CSVLogger(str(work / "history.csv")),
        ],
    )
    model.load_weights(str(best))
    val_eval = model.evaluate(dataset(val_xy, np.array(val.labels, np.int32), 512), return_dict=True, verbose=0)

    out = work / "out"
    out.mkdir()
    tfl = out / "signs.tflite"
    M.export_tflite(model, str(tfl))
    # Parity: the exported graph (raw frames in) must agree with Keras on the
    # same clips, or the preprocessing was not carried over faithfully.
    keras_logits = model.predict(
        tf.stack([M.preprocess(tf.constant(c.astype(np.float32))) for c in val_raw_sample]), verbose=0
    )
    lite_logits = tflite_logits(str(tfl), val_raw_sample)
    agree = float((keras_logits.argmax(1) == lite_logits.argmax(1)).mean())
    max_diff = float(np.abs(keras_logits - lite_logits).max())

    (out / "signs_labels.json").write_text(json.dumps(label_map, indent=0, sort_keys=True))
    (out / "splits.json").write_text(json.dumps(splits, indent=1))
    shutil.copy(work / "history.csv", out / "history.csv")
    hist = list(csv_rows(out / "history.csv"))
    best_row = max(hist, key=lambda r: float(r["val_accuracy"]))
    metrics = {
        "classes": len(label_map),
        "train_clips": len(train_xy),
        "val_clips": len(val_xy),
        "best_epoch": int(best_row["epoch"]) + 1,
        "val_top1": round(float(val_eval["accuracy"]), 4),
        "val_top5": round(float(val_eval["top5"]), 4),
        "tflite_keras_top1_agreement": round(agree, 4),
        "tflite_keras_max_logit_diff": round(max_diff, 5),
        "tflite_bytes": tfl.stat().st_size,
        "face_mirror_error": round(mirror_err, 4),
        "args": vars(args),
        "tensorflow": tf.__version__,
        "keras": keras.__version__ if hasattr(keras, "__version__") else None,
    }
    (out / "metrics.json").write_text(json.dumps(metrics, indent=1))
    print(json.dumps(metrics), flush=True)
    if agree < 0.99:
        raise SystemExit(f"TFLite and Keras disagree on {1 - agree:.1%} of val clips")
    shards.upload_dir(out, args.out)
    print(f"wrote {args.out}", flush=True)


def csv_rows(path: Path):
    import csv

    with open(path, newline="") as f:
        yield from csv.DictReader(f)


if __name__ == "__main__":
    main()
