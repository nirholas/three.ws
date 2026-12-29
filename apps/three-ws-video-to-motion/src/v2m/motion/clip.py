"""The canonical motion: what a capture produces and every output is made from."""

from __future__ import annotations

import io
import json
from dataclasses import dataclass, field

import numpy as np

from .skeleton import BONES


@dataclass
class Motion:
    fps: float
    rot: np.ndarray  # (T, J, 4) WORLD rotations of the standard bones relative to the T-pose
    hips: np.ndarray  # (T, 3) hip centre in metres; ground at y = 0; performer scale
    contacts: np.ndarray  # (T, 2) bool, left/right foot planted
    airborne: np.ndarray  # (T,) bool
    leg_length: float  # performer's hip-to-ankle length in metres (for scaling to other rigs)
    confidence: np.ndarray  # (T,) 0..1 per-frame tracking confidence
    meta: dict = field(default_factory=dict)

    @property
    def frames(self) -> int:
        return int(self.rot.shape[0])

    @property
    def duration(self) -> float:
        return (self.frames - 1) / self.fps if self.frames > 1 else 0.0

    def slice(self, a: int, b: int) -> Motion:
        """Frames [a, b) as a new motion."""
        return Motion(self.fps, self.rot[a:b].copy(), self.hips[a:b].copy(), self.contacts[a:b].copy(),
                      self.airborne[a:b].copy(), self.leg_length, self.confidence[a:b].copy(), dict(self.meta))

    def to_bytes(self) -> bytes:
        buf = io.BytesIO()
        np.savez_compressed(
            buf, fps=np.float64(self.fps), rot=self.rot.astype(np.float32), hips=self.hips.astype(np.float32),
            contacts=self.contacts, airborne=self.airborne, leg_length=np.float64(self.leg_length),
            confidence=self.confidence.astype(np.float32), bones=np.array(BONES),
            meta=np.array(json.dumps(self.meta)),
        )
        return buf.getvalue()

    @classmethod
    def from_bytes(cls, data: bytes) -> Motion:
        z = np.load(io.BytesIO(data), allow_pickle=False)
        if tuple(str(b) for b in z["bones"]) != tuple(BONES):
            raise ValueError("motion file was written for a different skeleton")
        return cls(float(z["fps"]), z["rot"].astype(np.float64), z["hips"].astype(np.float64),
                   z["contacts"].astype(bool), z["airborne"].astype(bool), float(z["leg_length"]),
                   z["confidence"].astype(np.float64), json.loads(str(z["meta"])))
