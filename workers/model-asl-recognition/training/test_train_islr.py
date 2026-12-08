"""train_islr.py pieces that need TensorFlow (skipped where it is not installed,
such as the worker's own test venv)."""

import sys
from pathlib import Path

import numpy as np
import pytest

tf = pytest.importorskip("tensorflow")
sys.path.insert(0, str(Path(__file__).resolve().parent))

import train_islr  # noqa: E402


def test_smoothed_loss_compiles_with_the_pinned_keras():
    # Keras 3's SparseCategoricalCrossentropy has no label_smoothing argument,
    # so the training job died at model.compile before its first step.
    loss = train_islr.smoothed_sparse_ce(4, 0.1)
    model = tf.keras.Sequential([tf.keras.Input((3,)), tf.keras.layers.Dense(4)])
    model.compile(optimizer="adam", loss=loss, metrics=["accuracy"])
    model.fit(np.zeros((8, 3), np.float32), np.arange(8) % 4, epochs=1, verbose=0)


def test_smoothed_loss_matches_cross_entropy_on_smoothed_targets():
    logits = tf.constant([[2.0, 0.5, -1.0, 0.0], [0.0, 0.0, 3.0, 1.0]])
    labels = tf.constant([0, 2])
    got = train_islr.smoothed_sparse_ce(4, 0.1)(labels, logits).numpy()
    target = np.full((2, 4), 0.1 / 4) + np.eye(4)[[0, 2]] * 0.9
    logp = tf.nn.log_softmax(logits).numpy()
    want = -(target * logp).sum(axis=1)
    np.testing.assert_allclose(got, want, rtol=1e-5)
    # Labels arrive as a (batch, 1) column from some pipelines: same answer.
    np.testing.assert_allclose(train_islr.smoothed_sparse_ce(4, 0.1)(tf.reshape(labels, (2, 1)), logits).numpy(), want, rtol=1e-5)
