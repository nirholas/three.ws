"""TripoSR mesh -> glTF conventions (no torch, so the bot's test suite can check it).

Frame:

TripoSR reconstructs in a Z-up frame with the input photo's camera on +X (tsr/utils.py
get_spherical_cameras: azimuth 0 is +X, and TripoSR renders the input view from azimuth 0).
glTF is Y-up with the model's front facing +Z, which is where the bot's renderer, three.ws's
viewer and AR viewers put the camera. So: -90 deg about X (Z-up -> Y-up), then -90 deg about Y
(+X -> +Z). Without the second turn every model opened on its side view.

TripoSR's own `to_gradio_3d_orientation` turns +90 deg about Y because Gradio's viewer looks from
the other side; that would show the back here.
"""

from __future__ import annotations

import numpy as np


def _rot(angle: float, axis: int) -> np.ndarray:
    c, s = np.cos(angle), np.sin(angle)
    m = np.eye(4)
    i, j = [(1, 2), (2, 0), (0, 1)][axis]
    m[i, i], m[i, j], m[j, i], m[j, j] = c, -s, s, c
    return m


GLTF_FROM_TRIPOSR = _rot(-np.pi / 2, 1) @ _rot(-np.pi / 2, 0)


def srgb_to_linear_u8(colors: np.ndarray) -> np.ndarray:
    """Vertex colors (N x 3 or N x 4, uint8): sRGB in, linear out; alpha unchanged.

    TripoSR samples its colors from the photo, so they are sRGB. The glTF 2.0 spec defines
    COLOR_0 as linear, and viewers (three.js, model-viewer, pyrender) gamma-encode it again; written as-is,
    every model came out washed out (a dark coat at sRGB 46 showed at about 117).
    """
    c = colors.astype(np.float64) / 255.0
    rgb = c[:, :3]
    lin = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    out = np.concatenate([lin, c[:, 3:]], axis=1)
    return np.clip(np.round(out * 255.0), 0, 255).astype(np.uint8)
