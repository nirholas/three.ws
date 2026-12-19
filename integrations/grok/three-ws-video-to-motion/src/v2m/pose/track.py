"""Find the people in a clip, pick one, and track that one person's pose.

Two passes over the video:

1. **Discovery** at a low frame rate runs only the person detector and links
   detections over time into people (nearest centre, gated by body size).
   People are numbered left to right by their median position, which is the
   ``person`` index callers can pass. Without an index the most central,
   steadiest, best-covered person is chosen.
2. **Tracking** at the processing frame rate runs the landmark model on a
   region that follows the person from frame to frame. At every discovery
   sample the tracked body is checked against the chosen person's detection;
   if the tracker has drifted onto someone else it is re-seeded from the right
   detection. Lost frames are re-acquired with the detection closest to where
   the chosen person is expected to be.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import dataclass, field

import numpy as np

from .blazepose import NUM_LANDMARKS, BlazePose, Detection, PoseResult, Roi

L_HIP, R_HIP = 23, 24


@dataclass
class Person:
    index: int = -1
    times: list[float] = field(default_factory=list)
    dets: list[Detection] = field(default_factory=list)

    def centers(self) -> np.ndarray:
        return np.array([d.center for d in self.dets])

    def heights(self) -> np.ndarray:
        return np.array([d.height for d in self.dets])

    def at(self, t: float) -> tuple[np.ndarray, float] | None:
        """Interpolated (centre, height) at time ``t`` if ``t`` lies within the person's span."""
        if not self.times or t < self.times[0] - 0.6 or t > self.times[-1] + 0.6:
            return None
        ts = np.array(self.times)
        c = self.centers()
        h = self.heights()
        return (np.array([np.interp(t, ts, c[:, 0]), np.interp(t, ts, c[:, 1])]), float(np.interp(t, ts, h)))

    def summary(self, frame_w: int, frame_h: int, n_samples: int) -> dict:
        c = self.centers()
        return {
            "index": self.index,
            "coverage": round(len(self.dets) / max(1, n_samples), 3),
            "median_center": [round(float(np.median(c[:, 0])) / frame_w, 3), round(float(np.median(c[:, 1])) / frame_h, 3)],
            "median_height": round(float(np.median(self.heights())) / frame_h, 3),
        }


def discover(frames: Iterable[np.ndarray], sample_fps: float, bp: BlazePose,
             max_people: int = 8) -> tuple[list[Person], int, tuple[int, int]]:
    """Run the detector on sampled frames and link detections into people."""
    people: list[Person] = []
    n = 0
    size = (0, 0)
    for i, img in enumerate(frames):
        size = (img.shape[1], img.shape[0])
        t = i / sample_fps
        n += 1
        dets = [d for d in bp.detect(img) if d.height > 0.04 * img.shape[0]]
        claimed: set[int] = set()
        for d in sorted(dets, key=lambda d: -d.score):
            best, best_cost = None, 0.9
            for pi, p in enumerate(people):
                if pi in claimed or t - p.times[-1] > 2.0:
                    continue
                last = p.dets[-1]
                cost = float(np.linalg.norm(d.center - last.center)) / max(last.height, 1.0)
                cost += abs(np.log(max(d.height, 1.0) / max(last.height, 1.0)))
                if cost < best_cost:
                    best, best_cost = pi, cost
            if best is None:
                if len(people) >= 4 * max_people:
                    continue
                people.append(Person(times=[t], dets=[d]))
                claimed.add(len(people) - 1)
            else:
                people[best].times.append(t)
                people[best].dets.append(d)
                claimed.add(best)
    people = _merge_fragments(people)
    # Drop flickers: keep people seen in at least 3 samples or 15% of samples.
    keep = [p for p in people if len(p.dets) >= min(3, n) or len(p.dets) >= 0.15 * n]
    keep.sort(key=lambda p: -len(p.dets))
    keep = keep[:max_people]
    keep.sort(key=lambda p: float(np.median(p.centers()[:, 0])))
    for i, p in enumerate(keep):
        p.index = i
    return keep, n, size


def _merge_fragments(people: list[Person], max_gap_s: float = 2.0) -> list[Person]:
    """Join tracks that are one person split in time (a crouch or turn changes the body's apparent
    size enough to break frame-to-frame linking): B starts after A ends, within ``max_gap_s``,
    close to where A was last seen."""
    people = sorted(people, key=lambda p: p.times[0])
    merged = True
    while merged:
        merged = False
        for i, a in enumerate(people):
            best, best_d = None, 1.0
            for j, b in enumerate(people):
                if j == i or b.times[0] <= a.times[-1] or b.times[0] - a.times[-1] > max_gap_s:
                    continue
                h = max(a.dets[-1].height, b.dets[0].height, 1.0)
                d = float(np.linalg.norm(b.dets[0].center - a.dets[-1].center)) / h
                if d < best_d:
                    best, best_d = j, d
            if best is not None:
                b = people[best]
                a.times.extend(b.times)
                a.dets.extend(b.dets)
                del people[best]
                merged = True
                break
    return people


def choose(people: list[Person], n_samples: int, size: tuple[int, int], index: int | None) -> Person:
    if not people:
        raise LookupError("no_person")
    if index is not None:
        if not 0 <= index < len(people):
            raise IndexError(index)
        return people[index]
    w, h = size

    def score(p: Person) -> float:
        c = p.centers()
        coverage = len(p.dets) / max(1, n_samples)
        med = np.median(c, axis=0)
        off = float(np.hypot((med[0] - w / 2) / w, (med[1] - h / 2) / h))  # 0 centre .. ~0.7 corner
        hts = p.heights()
        wobble = float(np.median(np.linalg.norm(np.diff(c, axis=0), axis=1)) / max(np.median(hts), 1.0)) if len(c) > 1 else 0.0
        size_frac = float(np.median(hts)) / h
        return coverage * (1.0 - min(off, 0.7)) * (1.0 / (1.0 + 3.0 * wobble)) * np.sqrt(max(size_frac, 1e-3))

    return max(people, key=score)


@dataclass
class Track:
    image: np.ndarray  # (T, 33, 3) pixels, NaN where lost
    world: np.ndarray  # (T, 33, 3) metres, NaN where lost
    visibility: np.ndarray  # (T, 33)
    score: np.ndarray  # (T,)
    tracked: np.ndarray  # (T,) bool
    reseeds: int
    size: tuple[int, int]


def track(frames: Iterable[np.ndarray], fps: float, bp: BlazePose, person: Person,
          on_frame: Callable[[int], None] | None = None) -> Track:
    images, worlds, vis, scores, ok = [], [], [], [], []
    roi: Roi | None = None
    reseeds = 0
    size = (0, 0)
    sample_times = np.array(person.times) if person.times else np.array([])
    next_check = 0
    for i, img in enumerate(frames):
        size = (img.shape[1], img.shape[0])
        t = i / fps
        expected = person.at(t)
        # Identity check at discovery samples: is the tracker still on the chosen person?
        while next_check < len(sample_times) and sample_times[next_check] <= t + 0.5 / fps:
            j = next_check
            next_check += 1
            if abs(sample_times[j] - t) <= 0.5 / fps + 1e-6 and roi is not None:
                det = person.dets[j]
                if np.linalg.norm(np.array([roi.cx, roi.cy]) - det.center) > 0.45 * det.height:
                    roi = det.roi()
                    reseeds += 1
        res: PoseResult | None = bp.landmarks(img, roi) if roi is not None else None
        if res is not None and expected is not None:
            hip = 0.5 * (res.image[L_HIP, :2] + res.image[R_HIP, :2])
            if np.linalg.norm(hip - expected[0]) > 0.9 * expected[1]:
                res = None  # tracking jumped to someone else or to background
        if res is None and expected is not None:
            dets = bp.detect(img)
            if dets:
                best = min(dets, key=lambda d: float(np.linalg.norm(d.center - expected[0])) / max(expected[1], 1.0))
                if np.linalg.norm(best.center - expected[0]) <= 0.75 * expected[1]:
                    res = bp.landmarks(img, best.roi())
                    reseeds += 1
        if res is None:
            images.append(np.full((NUM_LANDMARKS, 3), np.nan))
            worlds.append(np.full((NUM_LANDMARKS, 3), np.nan))
            vis.append(np.zeros(NUM_LANDMARKS))
            scores.append(0.0)
            ok.append(False)
            roi = None
        else:
            images.append(res.image)
            worlds.append(res.world)
            vis.append(res.visibility)
            scores.append(res.score)
            ok.append(True)
            roi = res.next_roi
        if on_frame is not None:
            on_frame(i)
    t_count = len(ok)
    shape = (t_count, NUM_LANDMARKS, 3)
    return Track(
        image=np.array(images).reshape(shape),
        world=np.array(worlds).reshape(shape),
        visibility=np.array(vis).reshape(t_count, NUM_LANDMARKS),
        score=np.array(scores),
        tracked=np.array(ok, dtype=bool),
        reseeds=reseeds,
        size=size,
    )
