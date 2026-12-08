"""Word-level sign classifier: landmark sequence -> 250 sign logits.

Input is (frames, 390) in the served column layout (columns.py: 130 x, then
130 y, then 130 z) with NaN for missing landmarks, exactly what the browser
POSTs. Everything below runs inside the exported graph, so the TFLite file
takes raw browser frames, mirroring the fingerspelling model's contract:

  1. trim   drop the idle frames before the first and after the last frame
            where a hand is visible (a webcam capture has idle time at both
            ends; PopSign clips have some too)
  2. norm   centre on the shoulder midpoint and scale x by shoulder width and
            y by the nose-to-shoulder height, both measured on the signer.
            That makes the features independent of the camera's aspect ratio
            (PopSign is 1080x1920 portrait, a laptop webcam 640x480 landscape;
            MediaPipe normalises x and y by different image sides)
  3. resample to FRAMES steps by nearest frame (a NaN-safe time normalisation)
  4. features: positions, velocities and per-part presence flags
  5. encoder: depthwise Conv1D blocks and Transformer blocks (the shape of the
     MIT-licensed Kaggle ISLR 1st-place solution), pooled to logits

Only TFLite builtin ops are used, because the worker runs the file under the
ai-edge-litert interpreter, which has no Flex (Select TF ops) delegate.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import tensorflow as tf

sys.path.insert(0, str(Path(__file__).resolve().parent))
from columns import load_columns, parse_columns  # noqa: E402

FRAMES = 64
N_CLASSES = 250
DIM = 256
N_COLS = 390
TRIM_MARGIN = 2

# --- landmark index tables, derived from the served schema -----------------

_PARSED = parse_columns(load_columns())
# Landmark k (0..129) is ("group", index); x of landmark k is column k.
LANDMARKS = [(g, i) for c, g, i in _PARSED if c == "x"]
N_LM = len(LANDMARKS)
assert N_LM * 3 == N_COLS and [(g, i) for c, g, i in _PARSED if c == "y"] == LANDMARKS


def _lm(group: str, index: int) -> int:
    return LANDMARKS.index((group, index))


LEFT_HAND = [k for k, (g, _) in enumerate(LANDMARKS) if g == "left_hand"]
RIGHT_HAND = [k for k, (g, _) in enumerate(LANDMARKS) if g == "right_hand"]
FACE = [k for k, (g, _) in enumerate(LANDMARKS) if g == "face"]
POSE = [k for k, (g, _) in enumerate(LANDMARKS) if g == "pose"]
HANDS = LEFT_HAND + RIGHT_HAND
L_SHOULDER, R_SHOULDER, NOSE = _lm("pose", 11), _lm("pose", 12), _lm("face", 1)

# Horizontal mirror: swap left/right hands and the left/right pose chain.
# MediaPipe pose numbers left limbs odd and right limbs even (11/12, 13/14...).
_POSE_PAIR = {i: (i - 1 if i % 2 == 0 else i + 1) for _, i in [LANDMARKS[k] for k in POSE]}

# Mirror twins in the MediaPipe Face Mesh topology for the schema's face subset
# (outer and inner lip rings, nose wings, the two eye contours, listed in the
# same order as FACEMESH_LEFT_EYE / FACEMESH_RIGHT_EYE). Midline points (0,
# 13, 14, 17 on the lips, 1 and 2 on the nose) are their own twin.
# train_islr.face_mirror_error checks this table against the data each run.
_FACE_PAIRS = (
    (61, 291), (185, 409), (40, 270), (39, 269), (37, 267), (146, 375), (91, 321),
    (181, 405), (84, 314), (78, 308), (191, 415), (80, 310), (81, 311), (82, 312),
    (95, 324), (88, 318), (178, 402), (87, 317),
    (98, 327),
    (33, 263), (7, 249), (163, 390), (144, 373), (145, 374), (153, 380), (154, 381),
    (155, 382), (133, 362), (246, 466), (161, 388), (160, 387), (159, 386), (158, 385),
    (157, 384), (173, 398),
)
FACE_MIRROR = {a: b for a, b in _FACE_PAIRS} | {b: a for a, b in _FACE_PAIRS}


def mirror_permutation() -> np.ndarray:
    """Landmark permutation applied with x -> 1 - x for flip augmentation."""
    perm = np.arange(N_LM)
    for a, b in zip(LEFT_HAND, RIGHT_HAND):
        perm[a], perm[b] = b, a
    for k in POSE:
        perm[k] = _lm("pose", _POSE_PAIR[LANDMARKS[k][1]])
    for k in FACE:
        i = LANDMARKS[k][1]
        perm[k] = _lm("face", FACE_MIRROR.get(i, i))
    return perm


# --- graph-side preprocessing (shared by training and the exported model) --


def finite(x: tf.Tensor) -> tf.Tensor:
    """NaN/inf mask. Written as a comparison because IsFinite is not a TFLite
    builtin; |NaN| < c is false, so missing landmarks read as absent."""
    return tf.abs(x) < 1e6


def split_xy(raw: tf.Tensor) -> tf.Tensor:
    """(T, 390) raw columns -> (T, 130, 2) x/y; z is not used (MediaPipe's
    per-part depth is relative and noisy)."""
    return tf.stack([raw[:, :N_LM], raw[:, N_LM : 2 * N_LM]], axis=-1)


def trim(xy: tf.Tensor) -> tf.Tensor:
    """Keep frames from the first to the last with a visible hand (plus a small
    margin). Branch-free; a clip with no hand at all is kept whole. Idempotent."""
    t = tf.shape(xy)[0]
    hand = tf.reduce_any(finite(tf.gather(xy[:, :, 0], HANDS, axis=1)), axis=1)
    steps = tf.range(t)
    first = tf.reduce_min(tf.where(hand, steps, t))
    last = tf.reduce_max(tf.where(hand, steps, -1))
    start = tf.where(first >= t, 0, tf.maximum(first - TRIM_MARGIN, 0))
    end = tf.where(last < 0, t, tf.minimum(last + TRIM_MARGIN + 1, t))
    return xy[start:end]


def _nanmean(x: tf.Tensor) -> tf.Tensor:
    ok = finite(x)
    n = tf.reduce_sum(tf.cast(ok, tf.float32))
    return tf.reduce_sum(tf.where(ok, x, 0.0)) / tf.maximum(n, 1.0), n


def normalize(xy: tf.Tensor) -> tf.Tensor:
    """Signer-relative coordinates (see module docstring). NaN stays NaN."""
    ls, rs, nose = xy[:, L_SHOULDER], xy[:, R_SHOULDER], xy[:, NOSE]
    mid = (ls + rs) / 2.0
    cx, ncx = _nanmean(mid[:, 0])
    cy, _ = _nanmean(mid[:, 1])
    sw, nsw = _nanmean(tf.abs(ls[:, 0] - rs[:, 0]))
    sh, nsh = _nanmean(mid[:, 1] - nose[:, 1])
    # Fallbacks for a capture with no pose at all: centre on the mean of what
    # is visible and scale by its spread, so the model still sees a sane range.
    ax, _ = _nanmean(xy[..., 0])
    ay, _ = _nanmean(xy[..., 1])
    spread = tf.sqrt(_nanmean(tf.square(xy[..., 0] - ax))[0] + _nanmean(tf.square(xy[..., 1] - ay))[0])
    spread = tf.maximum(spread, 1e-3)
    have_pose = ncx > 0
    cx = tf.where(have_pose, cx, ax)
    cy = tf.where(have_pose, cy, ay)
    sx = tf.where((nsw > 0) & (sw > 1e-3), sw, spread)
    sy = tf.where((nsh > 0) & (sh > 1e-3), sh, spread * 0.6)
    return tf.stack([(xy[..., 0] - cx) / sx, (xy[..., 1] - cy) / sy], axis=-1)


def resample(xy: tf.Tensor, frames: int = FRAMES) -> tf.Tensor:
    """(T, ...) -> (frames, ...) by nearest frame along time."""
    t = tf.shape(xy)[0]
    pos = tf.linspace(0.0, tf.cast(t, tf.float32) - 1.0, frames)
    idx = tf.clip_by_value(tf.cast(tf.round(pos), tf.int32), 0, t - 1)
    return tf.gather(xy, idx)


def features(xy: tf.Tensor) -> tf.Tensor:
    """(FRAMES, 130, 2) normalized, NaN for missing -> (FRAMES, F) model input."""
    present = finite(xy[..., 0])
    pos = tf.where(finite(xy), xy, 0.0)
    pos = tf.clip_by_value(pos, -6.0, 6.0)
    both = tf.logical_and(present[1:], present[:-1])[..., None]
    vel = tf.where(both, pos[1:] - pos[:-1], 0.0)
    vel = tf.concat([vel, tf.zeros_like(vel[:1])], axis=0)
    flags = tf.stack(
        [tf.reduce_any(tf.gather(present, part, axis=1), axis=1) for part in (LEFT_HAND, RIGHT_HAND, FACE, POSE)],
        axis=-1,
    )
    f = tf.shape(xy)[0]
    return tf.concat(
        [tf.reshape(pos, [f, N_LM * 2]), tf.reshape(vel, [f, N_LM * 2]) * 4.0, tf.cast(flags, tf.float32)],
        axis=-1,
    )


N_FEATURES = N_LM * 4 + 4


def preprocess_xy(xy: tf.Tensor) -> tf.Tensor:
    """Trimmed-or-not (T, 130, 2) raw x/y -> (FRAMES, N_FEATURES)."""
    xy = normalize(trim(xy))
    return features(resample(xy))


def preprocess(raw: tf.Tensor) -> tf.Tensor:
    """(T, 390) browser frames -> (FRAMES, N_FEATURES)."""
    return preprocess_xy(split_xy(raw))


# --- network ----------------------------------------------------------------


def _conv_block(h, dim: int, kernel: int, drop: float):
    L = tf.keras.layers
    skip = h
    h = L.Dense(dim * 2, activation="swish")(h)
    h = L.DepthwiseConv1D(kernel, padding="same")(h)
    h = L.BatchNormalization(momentum=0.95)(h)
    h = L.Dense(dim)(h)
    h = L.Dropout(drop)(h)
    return L.Add()([skip, h])


def _transformer_block(h, dim: int, heads: int, drop: float):
    L = tf.keras.layers
    a = L.LayerNormalization()(h)
    a = L.MultiHeadAttention(num_heads=heads, key_dim=dim // heads, dropout=drop)(a, a)
    h = L.Add()([h, L.Dropout(drop)(a)])
    f = L.LayerNormalization()(h)
    f = L.Dense(dim * 2, activation="swish")(f)
    f = L.Dense(dim)(f)
    return L.Add()([h, L.Dropout(drop)(f)])


def build(n_classes: int = N_CLASSES, dim: int = DIM, kernel: int = 17, drop: float = 0.2, head_drop: float = 0.5) -> tf.keras.Model:
    L = tf.keras.layers
    inp = L.Input(shape=(FRAMES, N_FEATURES), name="features")
    h = L.Dense(dim, use_bias=False)(inp)
    h = L.BatchNormalization(momentum=0.95)(h)
    for _ in range(2):
        for _ in range(3):
            h = _conv_block(h, dim, kernel, drop)
        h = _transformer_block(h, dim, 4, drop)
    h = L.Dense(dim * 2, activation="swish")(h)
    h = L.GlobalAveragePooling1D()(h)
    h = L.Dropout(head_drop)(h)
    return tf.keras.Model(inp, L.Dense(n_classes, name="logits")(h))


class Exportable(tf.Module):
    """Raw (T, 390) frames in, logits out: the contract the worker's runner expects."""

    def __init__(self, model: tf.keras.Model):
        super().__init__()
        self.model = model

    @tf.function(input_signature=[tf.TensorSpec([None, N_COLS], tf.float32, name="inputs")])
    def serving(self, inputs):
        return {"outputs": self.model(preprocess(inputs)[None], training=False)[0]}


def export_tflite(model: tf.keras.Model, path: str) -> None:
    """Freeze the raw-frames signature to constants, save that as a SavedModel
    with a serving_default signature, and convert it. (Converting with live
    variables trips an MLIR freezing bug on Keras 3 BatchNormalization in TF
    2.17: "ReadVariableOp: missing attribute 'value'". A frozen concrete
    function converted directly loses its SignatureDef, which the worker's
    get_signature_runner() needs.)"""
    import tempfile

    from tensorflow.python.framework.convert_to_constants import convert_variables_to_constants_v2

    mod = Exportable(model)  # held: the traced function keeps only a weak reference
    frozen = convert_variables_to_constants_v2(mod.serving.get_concrete_function())

    wrapper = tf.Module()
    wrapper.serving = tf.function(
        lambda inputs: {"outputs": frozen(inputs)[0]},
        input_signature=[tf.TensorSpec([None, N_COLS], tf.float32, name="inputs")],
    )
    with tempfile.TemporaryDirectory() as d:
        tf.saved_model.save(
            wrapper, d, signatures={"serving_default": wrapper.serving},
            options=tf.saved_model.SaveOptions(experimental_custom_gradients=False),
        )
        conv = tf.lite.TFLiteConverter.from_saved_model(d)
        conv.target_spec.supported_ops = [tf.lite.OpsSet.TFLITE_BUILTINS]
        data = conv.convert()
    with open(path, "wb") as f:
        f.write(data)
