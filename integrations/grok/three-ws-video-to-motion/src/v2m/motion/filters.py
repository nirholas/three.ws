"""Signal clean-up for landmark tracks: gap filling, One Euro, Gaussian.

Gap filling and the percentile helpers are ported from three.ws
``src/group-mocap/filters.js``. The One Euro filter follows Casiez, Roussel
and Vogel, "1 Euro Filter" (CHI 2012). Because capture is offline we run it
forward and then backward over the forward result, which cancels the lag a
single causal pass adds while keeping its speed-adaptive behaviour.
"""

from __future__ import annotations

import numpy as np


def fill_gaps(x: np.ndarray, valid: np.ndarray, max_gap: int | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Linearly interpolate rows of ``x`` (T, ...) where ``valid`` (T,) is False.

    Gaps longer than ``max_gap`` frames are still filled (held/interpolated) but
    reported in the returned ``long_gap`` mask so they can be flagged as guessed.
    Leading and trailing gaps hold the nearest valid frame.
    """
    x = np.array(x, dtype=np.float64)
    valid = np.asarray(valid, dtype=bool)
    t = len(valid)
    long_gap = np.zeros(t, dtype=bool)
    if valid.all() or not valid.any():
        return x, ~valid if not valid.any() else long_gap
    idx = np.flatnonzero(valid)
    flat = x.reshape(t, -1)
    for c in range(flat.shape[1]):
        flat[:, c] = np.interp(np.arange(t), idx, flat[idx, c])
    x = flat.reshape(x.shape)
    if max_gap is not None:
        i = 0
        while i < t:
            if not valid[i]:
                j = i
                while j < t and not valid[j]:
                    j += 1
                if j - i > max_gap or i == 0 or j == t:
                    long_gap[i:j] = True
                i = j
            else:
                i += 1
    return x, long_gap


def _alpha(cutoff: np.ndarray | float, fps: float) -> np.ndarray:
    tau = 1.0 / (2.0 * np.pi * np.asarray(cutoff))
    return 1.0 / (1.0 + tau * fps)


def one_euro_points(points: np.ndarray, fps: float, min_cutoff: float, beta: float) -> np.ndarray:
    """Zero-phase One Euro on (T, N, D) points; speed adaptation uses each point's vector speed.

    Casiez et al.'s filter run forward, then backward over the forward result (offline, so the
    second pass cancels the first pass's lag)."""
    points = np.asarray(points, dtype=np.float64)
    if len(points) < 3:
        return points
    d_cutoff = 1.0

    def run(x: np.ndarray) -> np.ndarray:
        out = np.empty_like(x)
        out[0] = x[0]
        v_hat = np.zeros(x.shape[1:-1])
        a_d = _alpha(d_cutoff, fps)
        for t in range(1, len(x)):
            speed = np.linalg.norm(x[t] - out[t - 1], axis=-1) * fps
            v_hat = v_hat + a_d * (speed - v_hat)
            a = _alpha(min_cutoff + beta * v_hat, fps)[..., None]
            out[t] = out[t - 1] + a * (x[t] - out[t - 1])
        return out

    return run(run(points)[::-1])[::-1]


def gaussian(x: np.ndarray, sigma: float, axis: int = 0) -> np.ndarray:
    """Gaussian smoothing along ``axis`` with edge values held (sigma in samples)."""
    x = np.asarray(x, dtype=np.float64)
    if sigma <= 0.05 or x.shape[axis] < 2:
        return x.copy()
    x = np.moveaxis(x, axis, 0)
    r = max(1, int(np.ceil(sigma * 4)))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    pad = np.concatenate([np.repeat(x[:1], r, 0), x, np.repeat(x[-1:], r, 0)], 0)
    out = np.zeros_like(x)
    for i, w in enumerate(k):
        out += w * pad[i:i + len(x)]
    return np.moveaxis(out, 0, axis)


def rolling_percentile(a: np.ndarray, q: float, size: int) -> np.ndarray:
    a = np.asarray(a, dtype=np.float64)
    half = max(0, size // 2)
    pad = np.concatenate([np.repeat(a[:1], half), a, np.repeat(a[-1:], half)])
    win = np.lib.stride_tricks.sliding_window_view(pad, 2 * half + 1)
    return np.percentile(win, q, axis=-1)


def spans(mask: np.ndarray) -> list[tuple[int, int]]:
    """Closed [start, end] index ranges where ``mask`` is True."""
    out = []
    start = -1
    for i, on in enumerate(list(mask) + [False]):
        if on and start < 0:
            start = i
        elif not on and start >= 0:
            out.append((start, i - 1))
            start = -1
    return out
