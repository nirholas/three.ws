"""Video in, canonical Motion out — the capture worker's whole job.

    probe -> trim -> discover people -> pick one -> track pose -> fix L/R flips
    -> fill gaps -> One Euro -> stage (root path, floor, contacts) -> solve bones
    -> quality report (+ preview video, thumbnail)
"""

from __future__ import annotations

import os
import time
from collections.abc import Callable
from dataclasses import dataclass, field

import numpy as np

from . import media
from .motion import quat as Q
from .motion.clip import Motion
from .motion.filters import fill_gaps, one_euro_points
from .motion.solve import solve
from .motion.stage import build as build_stage
from .pose.blazepose import BlazePose
from .pose.track import choose, discover, track

PAIRS = [(1, 4), (2, 5), (3, 6), (7, 8), (9, 10), (11, 12), (13, 14), (15, 16), (17, 18), (19, 20),
         (21, 22), (23, 24), (25, 26), (27, 28), (29, 30), (31, 32)]
KEY = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]
LEGS = [25, 26, 27, 28, 29, 30, 31, 32]
DISCOVERY_FPS = 4.0


@dataclass
class CaptureOptions:
    person: int | None = None
    trim_start: float = 0.0
    trim_end: float | None = None
    fps: float = 30.0
    max_side: int = 1280  # 720p
    preview_video: bool = True
    model: str = "full"


@dataclass
class CaptureResult:
    motion: Motion
    report: dict
    people: list[dict]
    person_index: int
    preview_path: str | None = None
    timings: dict = field(default_factory=dict)


class CaptureError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


ProgressFn = Callable[[float, str], None]


def _swap_sides(a: np.ndarray) -> np.ndarray:
    out = a.copy()
    for left, right in PAIRS:
        out[..., [left, right], :] = a[..., [right, left], :]
    return out


def fix_flips(world: np.ndarray, image: np.ndarray, vis: np.ndarray, ok: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray, int]:
    """Undo left/right swaps: a hip line that turns > 110 degrees from the last trustworthy one is a label flip, not a spin.

    Each frame is compared with the last frame whose hip line was trustworthy (at least half the clip's usual width
    when seen from above), not simply with the previous frame. When the tracker loses the hips for a moment (a body
    hidden behind something, a bow toward the camera) the hip line collapses to a few centimetres and points anywhere;
    chaining through those frames used to lock the correction the wrong way round, turning good frames backwards
    (a slow bow came out with the character facing away for 1.2 s). Returns the number of swapped stretches."""
    world, image, vis = world.copy(), image.copy(), vis.copy()
    horiz = world[:, 23] - world[:, 24]
    horiz[:, 1] = 0.0
    width = np.linalg.norm(horiz, axis=-1)
    usual = float(np.median(width[ok])) if ok.any() else 0.0
    ref = None
    swapped = False
    flips = 0
    for t in range(len(world)):
        if not ok[t] or width[t] < 1e-6:
            continue
        axis = horiz[t] / width[t]
        swap = ref is not None and float(axis @ ref) < np.cos(np.radians(110))
        if swap:
            world[t] = _swap_sides(world[t][None])[0]
            image[t] = _swap_sides(image[t][None])[0]
            vis[t] = _swap_sides(vis[t][None, :, None])[0, :, 0]
            axis = -axis
            flips += not swapped
        swapped = swap
        if width[t] >= 0.5 * usual:
            ref = axis
    return world, image, vis, flips


ARM_L, ARM_R = [13, 15, 17, 19, 21], [14, 16, 18, 20, 22]
LEG_L, LEG_R = [25, 27, 29, 31], [26, 28, 30, 32]


def limb_swaps(world: np.ndarray, image: np.ndarray, ok: np.ndarray, left: list[int], right: list[int],
               prior: float = 0.15) -> np.ndarray:
    """Frames where one limb pair's left/right labels are swapped, by Viterbi over the clip.

    Seen side-on, the landmark model sometimes swaps the labels of the two arms or the two legs for a few frames
    while the rest of the body keeps its labels, so the hip-line check in ``fix_flips`` cannot see it, and the
    character kicks the wrong leg. Each tracked frame is either as labelled or swapped; the path through the clip
    minimises how far each labelled landmark moves between consecutive tracked frames, in the image (in torso
    lengths) and in the model's 3D landmarks (in half metres), plus ``prior`` per swapped frame so the model's own
    labels win a tie. The whole clip is solved at once, so legs passing each other (a real crossing) are kept: a
    crossing is continuous in both, a label swap is a jump. Returns a (T,) bool mask."""
    idx = np.flatnonzero(ok)
    mask = np.zeros(len(ok), dtype=bool)
    if len(idx) < 2:
        return mask
    sh = 0.5 * (image[idx, 11, :2] + image[idx, 12, :2])
    hp = 0.5 * (image[idx, 23, :2] + image[idx, 24, :2])
    torso = float(np.nanmedian(np.linalg.norm(sh - hp, axis=-1))) or 1.0
    orders = (left + right, right + left)
    img = [image[idx][:, o, :2] for o in orders]  # (N, 2k, 2) per state
    wld = [world[idx][:, o] for o in orders]
    trans = np.zeros((len(idx) - 1, 2, 2))
    for a in (0, 1):
        for b in (0, 1):
            d_img = np.linalg.norm(img[b][1:] - img[a][:-1], axis=-1).mean(axis=-1) / torso
            d_w = np.linalg.norm(wld[b][1:] - wld[a][:-1], axis=-1).mean(axis=-1) / 0.5
            trans[:, a, b] = np.nan_to_num(d_img + d_w, nan=0.0)
    pen = np.array([0.0, prior])
    cost = pen.copy()
    back = np.zeros((len(idx) - 1, 2), dtype=np.int8)
    for t in range(len(idx) - 1):
        tot = cost[:, None] + trans[t] + pen[None, :]
        back[t] = tot.argmin(axis=0)
        cost = tot.min(axis=0)
    state = int(np.argmin(cost))
    states = np.empty(len(idx), dtype=bool)
    states[-1] = bool(state)
    for t in range(len(idx) - 2, -1, -1):
        state = int(back[t, state])
        states[t] = bool(state)
    mask[idx] = states
    return mask


def fix_limb_swaps(world: np.ndarray, image: np.ndarray, vis: np.ndarray, ok: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray, int]:
    """Undo per-limb left/right label swaps (see ``limb_swaps``). Returns the arrays and the number of swapped frames."""
    world, image, vis = world.copy(), image.copy(), vis.copy()
    total = 0
    for left, right in ((ARM_L, ARM_R), (LEG_L, LEG_R)):
        m = limb_swaps(world, image, ok, left, right)
        if m.any():
            for a in (world, image):
                a[np.ix_(m, left + right)] = a[np.ix_(m, right + left)]
            vis[np.ix_(m, left + right)] = vis[np.ix_(m, right + left)]
            total += int(m.sum())
    return world, image, vis, total


def active_window(tracked: np.ndarray, vis: np.ndarray, fps: float) -> tuple[int, int]:
    """[a, b) frames from the first to the last solid stretch of tracking.

    Leading/trailing frames without the person (title cards, fades) are cut, and so are short
    isolated tracked runs at either end (a detector false positive on a title card)."""
    from .motion.filters import spans

    good = tracked & (vis[:, KEY].mean(axis=1) > 0.3)
    runs = [r for r in spans(good) if r[1] - r[0] + 1 >= max(3, int(0.3 * fps))]
    if not runs:
        return 0, len(tracked)
    return runs[0][0], runs[-1][1] + 1


def models_dir() -> str:
    return os.environ.get("V2M_MODELS", os.path.join(os.path.dirname(__file__), "..", "..", "models"))


def capture(path: str, opts: CaptureOptions, work_dir: str, progress: ProgressFn | None = None,
            cancelled: Callable[[], bool] | None = None, bp: BlazePose | None = None) -> CaptureResult:
    t0 = time.time()
    prog = progress or (lambda f, s: None)
    stop = cancelled or (lambda: False)
    info = media.probe(path)
    start = max(0.0, float(opts.trim_start or 0.0))
    end = info.duration if opts.trim_end is None else min(float(opts.trim_end), info.duration)
    warnings: list[str] = []
    if end - start <= 0.2:
        raise CaptureError("bad_trim", "The trim window is empty or outside the video.")
    if end - start > media.MAX_SECONDS:
        end = start + media.MAX_SECONDS
        warnings.append(f"The video is longer than {media.MAX_SECONDS:.0f} s, so only {start:.1f} to {end:.1f} s was "
                        "captured. To capture a different part, run it again with a start and end time.")
    dur = end - start
    fps = float(min(max(opts.fps, 10.0), 60.0, info.fps))
    size = media.processing_size(info, min(opts.max_side, 1920))
    bp = bp or BlazePose(os.path.join(models_dir(), f"pose_landmarker_{opts.model}.task"))
    timings: dict[str, float] = {"video_s": round(dur, 3)}  # length of video decoded and tracked

    prog(0.02, "finding people")
    ts = time.time()
    people, n_samples, fsize = discover(media.decode(path, info, fps=DISCOVERY_FPS, size=size, start=start, duration=dur),
                                        DISCOVERY_FPS, bp)
    timings["discover_s"] = round(time.time() - ts, 2)
    if not people:
        raise CaptureError("no_person", "No person was found in the video. Use a clip where one person is fully visible.")
    try:
        person = choose(people, n_samples, fsize, opts.person)
    except IndexError as e:
        raise CaptureError("bad_person", f"person must be between 0 and {len(people) - 1}; {len(people)} people were found.") from e
    summaries = [p.summary(fsize[0], fsize[1], n_samples) for p in people]
    if len(people) > 1 and opts.person is None:
        warnings.append(f"{len(people)} people were found; person {person.index} was captured (counting from 0 at the "
                        "left). To capture someone else, run it again and say which person.")
    if stop():
        raise CaptureError("cancelled", "The job was cancelled.")

    expected = max(1, int(dur * fps))
    ts = time.time()

    def on_frame(i: int) -> None:
        if i % 10 == 0:
            prog(0.05 + 0.8 * min(1.0, i / expected), "tracking pose")
            if stop():
                raise CaptureError("cancelled", "The job was cancelled.")

    tr = track(media.decode(path, info, fps=fps, size=size, start=start, duration=dur), fps, bp, person, on_frame)
    timings["track_s"] = round(time.time() - ts, 2)
    a, b = active_window(tr.tracked, tr.visibility, fps)
    if b - a < len(tr.tracked):
        cut_a, cut_b = a / fps, (len(tr.tracked) - b) / fps
        if cut_a + cut_b >= 0.5:
            warnings.append(f"Frames without the person were dropped: {cut_a:.1f} s at the start and {cut_b:.1f} s at the end.")
        tr = type(tr)(tr.image[a:b], tr.world[a:b], tr.visibility[a:b], tr.score[a:b], tr.tracked[a:b], tr.reseeds, tr.size)
        start, end = start + a / fps, start + b / fps
        dur = end - start
    t_count = len(tr.tracked)
    if t_count < 3 or tr.tracked.sum() < max(3, 0.2 * t_count):
        raise CaptureError("not_tracked", "The person could not be tracked through enough of the video "
                                          f"({tr.tracked.mean():.0%} of frames). Use a clip with the whole body in view.")
    prog(0.87, "solving skeleton")
    ts = time.time()
    world, image, vis, flips = fix_flips(tr.world, tr.image, tr.visibility, tr.tracked)
    world, image, vis, limb_fixed = fix_limb_swaps(world, image, vis, tr.tracked)
    max_gap = int(0.5 * fps)
    world, long_gap = fill_gaps(world, tr.tracked, max_gap)
    image, _ = fill_gaps(image, tr.tracked, max_gap)
    vis_f, _ = fill_gaps(vis, tr.tracked, max_gap)
    # Tuned on synthetic limb motion with 1 cm noise: RMS error -42% at 0.5 Hz, -34% at 1 Hz, -17% at 2 Hz, even at 3 Hz (docs/BUILD-NOTES.md D6).
    world = one_euro_points(world, fps, min_cutoff=1.5, beta=5.0)
    image[..., :2] = one_euro_points(image[..., :2] / max(size), fps, min_cutoff=1.5, beta=15.0) * max(size)
    stage = build_stage(image, world, vis_f, size, tr.tracked, fps)
    rot = solve(stage.joints, vis_f)
    leg = float(np.median(np.linalg.norm(world[:, 25] - world[:, 23], axis=-1) + np.linalg.norm(world[:, 27] - world[:, 25], axis=-1)
                          + np.linalg.norm(world[:, 26] - world[:, 24], axis=-1) + np.linalg.norm(world[:, 28] - world[:, 26], axis=-1)) / 2)
    key_vis = vis_f[:, KEY].mean(axis=1)
    conf = np.where(tr.tracked & ~long_gap, np.clip(key_vis, 0, 1), 0.0)
    motion = Motion(fps=fps, rot=rot, hips=stage.hips, contacts=stage.contacts, airborne=stage.airborne,
                    leg_length=leg if np.isfinite(leg) and leg > 0.3 else 0.85, confidence=conf,
                    meta={"source_fps": info.fps, "trim": [round(start, 3), round(end, 3)], "size": list(size),
                          "up_source": stage.up_source, "person": person.index, "model": opts.model})
    timings["solve_s"] = round(time.time() - ts, 2)

    report = quality_report(motion, tr.tracked, long_gap, vis_f, flips, tr.reseeds, stage.depth_reliable, warnings)
    preview = None
    if opts.preview_video:
        prog(0.92, "encoding preview")
        ts = time.time()
        preview = os.path.join(work_dir, "preview.webm")
        try:
            media.encode_preview(path, preview, start=start, duration=dur, fps=fps)
        except media.MediaError:
            preview = None
            report["warnings"].append("The side-by-side preview video could not be made; the motion files are unaffected.")
        timings["preview_s"] = round(time.time() - ts, 2)
    timings["total_s"] = round(time.time() - t0, 2)
    return CaptureResult(motion, report, summaries, person.index, preview, timings)


def joint_jitter_mm(rot: np.ndarray, fps: float) -> float:
    """RMS high-frequency residual of standard-skeleton joint positions (hip-relative), in millimetres."""
    from .motion.filters import gaussian
    from .motion.skeleton import STANDARD, forward_kinematics, world_to_local

    if len(rot) < 5:
        return 0.0
    _, wp = forward_kinematics(STANDARD, world_to_local(STANDARD, rot), np.zeros((len(rot), 3)))
    rel = wp - wp[:, 1:2]
    sm = gaussian(rel, 0.04 * fps)
    return float(np.sqrt(np.mean(np.sum((rel - sm) ** 2, axis=-1))) * 1000)


def quality_report(motion: Motion, tracked: np.ndarray, long_gap: np.ndarray, vis: np.ndarray, flips: int,
                   reseeds: int, depth_reliable: bool, warnings: list[str]) -> dict:
    t_count = motion.frames
    key_vis = vis[:, KEY].mean(axis=1)
    leg_vis = vis[:, LEGS].mean(axis=1)
    low = tracked & (key_vis < 0.5)
    low_frames = [int(i) for i in np.flatnonzero(low | ~tracked)]
    jitter = joint_jitter_mm(motion.rot, motion.fps)
    yaw = np.unwrap(np.arctan2(*np.moveaxis(Q.rotate(motion.rot[:, 1], np.array([0.0, 0.0, 1.0]))[:, [0, 2]], -1, 0)))
    spin = float(np.max(np.abs(np.diff(yaw))) * motion.fps) if t_count > 1 else 0.0
    warns = list(warnings)
    tracked_share = float(tracked.mean())
    if tracked_share < 0.9:
        warns.append(f"The person was clearly seen in {tracked_share:.0%} of frames; the rest is filled in from neighbouring frames.")
    if long_gap.any():
        warns.append(f"{long_gap.mean():.0%} of frames fall in gaps longer than half a second; motion there is a guess.")
    if float((leg_vis < 0.5).mean()) > 0.25:
        warns.append(f"The legs were out of view or hidden in {(leg_vis < 0.5).mean():.0%} of frames; leg motion there is a guess.")
    if float(low.mean()) > 0.15:
        warns.append(f"{low.mean():.0%} of frames had low tracking confidence (occlusion, blur or unusual angle).")
    if spin > np.radians(540):
        warns.append("The clip has very fast turns; spins this fast can be smoothed or come out with the wrong direction.")
    if flips:
        warns.append(f"Left and right were swapped by the tracker {flips} time(s) and corrected; check those moments.")
    if not depth_reliable:
        warns.append("Distance from the camera could not be measured reliably; forward and backward travel may be off.")
    if jitter > 25:
        warns.append(f"The motion is shaky ({jitter:.0f} mm of frame-to-frame noise); a steadier, sharper clip helps.")
    return {
        "frames": t_count,
        "fps": motion.fps,
        "duration_s": round(motion.duration, 3),
        "tracked_share": round(tracked_share, 4),
        "low_confidence_share": round(float(low.mean()), 4),
        "low_confidence_frames": low_frames[:500],
        "filled_gap_share": round(float(long_gap.mean()), 4),
        "jitter_mm": round(jitter, 1),
        "foot_contact_share": round(float(motion.contacts.any(axis=1).mean()), 4),
        "airborne_share": round(float(motion.airborne.mean()), 4),
        "max_turn_speed_deg_s": round(float(np.degrees(spin)), 1),
        "lr_flips_corrected": flips,
        "tracker_reseeds": reseeds,
        "depth_reliable": depth_reliable,
        "warnings": warns,
    }
