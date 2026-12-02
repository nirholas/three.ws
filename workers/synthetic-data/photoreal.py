"""Optional photoreal pass: depth-conditioned Cosmos plus a SAM 2 alignment gate.

For each selected image the render's depth pass becomes a depth control video
(near = bright, the convention the Cosmos worker documents in docs/cosmos.md),
the Cosmos worker generates a photoreal clip from it, and one frame is cut back
to the image's geometry. Cosmos can drift from the conditioning geometry, and
the dataset labels come from the render, so a frame only counts when the object
silhouettes still agree: SAM 2 segments the output (prompted with boxes taken
from the conditioning masks) and the mask IoU against the conditioning
silhouette must reach the threshold. Frames below it are dropped and listed in
the report. Labels are never taken from SAM 2; it only judges the pixels.

Configuration (all required; the stage reports itself unavailable otherwise):
  COSMOS_URL       base URL of the model-cosmos worker
  COSMOS_KEY       its bearer key
  SAM2_CHECKPOINT  path to a SAM 2.1 checkpoint (.pt)
  SAM2_CONFIG      its config name, default configs/sam2.1/sam2.1_hiera_t.yaml
  PHOTOREAL_IOU    alignment threshold, default 0.85
"""

from __future__ import annotations

import colorsys
import io
import os
import time
from fractions import Fraction
from pathlib import Path

import av
import httpx
import numpy as np
from PIL import Image

import labels

COSMOS_RESOLUTION = "480"
COSMOS_GEOMETRY = (480, 832)  # height, width of the worker's 480p 16:9 output
CONTROL_FRAMES = 33
DEFAULT_IOU = 0.85
# Cosmos draws its output about 6 px above the depth control at 480 rows, the same in every
# scene and every frame of a clip. align_frame searches translations up to this far (at the
# 480-row Cosmos scale) to register the frame back onto the render before the gate scores it.
MAX_SHIFT_PX = 12
POLL_SECONDS = 15
JOB_TIMEOUT_SECONDS = 40 * 60
PROMPT = "a photorealistic photograph of the scene, natural materials, realistic lighting, sharp focus"
STYLE = "true-to-life materials and colours, realistic lighting, sharp focus"
NUMBERS = {2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight"}
# Hue bands (degrees, upper bound) for saturated colours.
HUES = ((15, "red"), (40, "orange"), (65, "yellow"), (170, "green"), (200, "teal"), (255, "blue"), (290, "purple"), (345, "pink"), (360, "red"))


def configured() -> bool:
    return all(os.environ.get(k) for k in ("COSMOS_URL", "COSMOS_KEY", "SAM2_CHECKPOINT"))


def iou_threshold() -> float:
    return float(os.environ.get("PHOTOREAL_IOU", DEFAULT_IOU))


def letterbox_box(src_h: int, src_w: int, dst_h: int, dst_w: int) -> tuple[int, int, int, int]:
    """(top, left, height, width) of the source fitted inside the destination, aspect kept."""
    scale = min(dst_h / src_h, dst_w / src_w)
    h, w = max(1, round(src_h * scale)), max(1, round(src_w * scale))
    return (dst_h - h) // 2, (dst_w - w) // 2, h, w


def to_canvas(arr: np.ndarray, dst_h: int, dst_w: int, resample=Image.NEAREST) -> np.ndarray:
    """Place arr on a black 16:9 canvas without distorting it."""
    top, left, h, w = letterbox_box(arr.shape[0], arr.shape[1], dst_h, dst_w)
    img = Image.fromarray(arr).resize((w, h), resample)
    canvas = np.zeros((dst_h, dst_w) + arr.shape[2:], dtype=arr.dtype)
    canvas[top : top + h, left : left + w] = np.asarray(img)
    return canvas


def from_canvas(arr: np.ndarray, src_h: int, src_w: int, resample=Image.BICUBIC) -> np.ndarray:
    """Cut the letterboxed region back out and resize it to the original geometry."""
    top, left, h, w = letterbox_box(src_h, src_w, arr.shape[0], arr.shape[1])
    return np.asarray(Image.fromarray(arr[top : top + h, left : left + w]).resize((src_w, src_h), resample))


def depth_control_image(depth_mm: np.ndarray) -> np.ndarray:
    """Depth pass (uint16 millimetres, 0 = no surface) to a near-bright uint8 hint."""
    valid = depth_mm > 0
    out = np.zeros(depth_mm.shape, dtype=np.uint8)
    if not valid.any():
        return out
    d = depth_mm[valid].astype(np.float64)
    lo, hi = d.min(), d.max()
    span = max(hi - lo, 1.0)
    out[valid] = np.clip(255 - (d - lo) / span * 190, 65, 255).astype(np.uint8)
    return out


def encode_control_video(frame_rgb: np.ndarray, frames: int = CONTROL_FRAMES, fps: int = 16) -> bytes:
    """A still depth hint as a short mp4 (the worker resamples it to its frame count)."""
    buf = io.BytesIO()
    h, w = frame_rgb.shape[:2]
    with av.open(buf, mode="w", format="mp4") as container:
        stream = container.add_stream("libx264", rate=fps)
        stream.width, stream.height, stream.pix_fmt = w, h, "yuv420p"
        stream.options = {"crf": "10"}
        for _ in range(frames):
            for packet in stream.encode(av.VideoFrame.from_ndarray(frame_rgb, format="rgb24")):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)
    return buf.getvalue()


def middle_frame(mp4: bytes) -> np.ndarray:
    with av.open(io.BytesIO(mp4)) as container:
        frames = [f.to_ndarray(format="rgb24") for f in container.decode(container.streams.video[0])]
    if not frames:
        raise ValueError("cosmos clip held no frames")
    return frames[len(frames) // 2]


def colour_name(hsv: list[float]) -> str:
    """Plain colour word for a visible mean colour (hue, saturation, value in 0..1)."""
    h, sat, val = hsv
    if val < 0.15:
        return "black"
    if sat < 0.15:
        return "white" if val > 0.8 else "grey"
    deg = h * 360.0
    name = next(n for upper, n in HUES if deg < upper)
    if name in ("red", "orange", "yellow") and val < 0.55:
        return "brown"
    return name


def lit_hsv(rgb: np.ndarray, mask: np.ndarray) -> list[float] | None:
    """Hue, saturation and value (0..1) of the lit side of an instance: the mean of its brighter
    half of pixels. Shadowed faces and the inside of an open object pull a plain mean towards
    black, which turned a red crate brown in one frame and left its twin red in the next."""
    if not mask.any():
        return None
    px = np.asarray(rgb, dtype=np.float64)[mask] / 255.0
    # By rank, not by a median threshold: a flat-shaded object has many pixels at one value,
    # and ">= median" would then select all of them.
    lit = px[np.argsort(px.max(axis=1))[len(px) // 2:]]
    r, g, b = lit.mean(axis=0).tolist()
    return [round(c, 4) for c in colorsys.rgb_to_hsv(r, g, b)]


def objects_by_image(coco: dict) -> dict[int, dict[int, str]]:
    """{image id: {instance id: class name}} from a COCO document carrying instance ids."""
    names = {c["id"]: c["name"] for c in coco.get("categories", [])}
    out: dict[int, dict[int, str]] = {}
    for a in coco.get("annotations", []):
        # The packaged coco.json keeps the instance id under attributes; the merged shard
        # annotations the job holds before packaging keep it at the top level.
        inst = a.get("instance", (a.get("attributes") or {}).get("instance"))
        if a.get("category_id") in names and inst is not None:
            out.setdefault(a["image_id"], {})[int(inst)] = names[a["category_id"]]
    return out


def scene_prompt(rgb: np.ndarray, instance_map: np.ndarray, objects: dict[int, str]) -> str:
    """A prompt naming each labelled object in the colour it was rendered in.

    Depth conditioning fixes the shapes but not what they are, so a generic prompt lets the
    model reinterpret a barrel as a vase while the labels still say barrel."""
    counts: dict[str, int] = {}
    for inst, cls in sorted(objects.items()):
        hsv = lit_hsv(rgb, instance_map == inst)
        if hsv is None:
            continue
        phrase = f"{colour_name(hsv)} {cls.replace('_', ' ').replace('-', ' ').strip()}"
        counts[phrase] = counts.get(phrase, 0) + 1
    if not counts:
        return PROMPT
    parts = [f"{NUMBERS[n]} {phrase}s" if n in NUMBERS else f"a {phrase}" if n == 1 else f"{n} {phrase}s" for phrase, n in counts.items()]
    listed = parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]
    return f"a photorealistic photograph of {listed}, {STYLE}"


def run_cosmos(client: httpx.Client, control_mp4: bytes, seed: int, prompt: str = PROMPT) -> bytes:
    base = os.environ["COSMOS_URL"].rstrip("/")
    headers = {"Authorization": f"Bearer {os.environ['COSMOS_KEY']}"}
    import base64

    body = {
        "mode": "depth", "prompt": prompt, "seed": seed, "resolution": COSMOS_RESOLUTION, "num_frames": CONTROL_FRAMES,
        "control_video": "data:video/mp4;base64," + base64.b64encode(control_mp4).decode("ascii"),
    }
    started = client.post(base + "/infer", json=body, headers=headers)
    started.raise_for_status()
    task_id = started.json()["task_id"]
    deadline = time.time() + JOB_TIMEOUT_SECONDS
    while time.time() < deadline:
        task = client.get(f"{base}/tasks/{task_id}", headers=headers).json()
        if task.get("status") == "done":
            video = client.get(f"{base}/tasks/{task_id}/video", headers=headers)
            video.raise_for_status()
            return video.content
        if task.get("status") in ("error", "failed"):
            raise RuntimeError("cosmos job failed: " + str(task.get("error") or task.get("detail") or "unknown")[:200])
        time.sleep(POLL_SECONDS)
    raise TimeoutError("cosmos job did not finish in time")


class Sam2Aligner:
    """SAM 2 box-prompted masks of an output frame (lazy: torch and sam2 load on first use)."""

    def __init__(self) -> None:
        import torch
        from sam2.build_sam import build_sam2
        from sam2.sam2_image_predictor import SAM2ImagePredictor

        cfg = os.environ.get("SAM2_CONFIG", "configs/sam2.1/sam2.1_hiera_t.yaml")
        self._torch = torch
        self._predictor = SAM2ImagePredictor(build_sam2(cfg, os.environ["SAM2_CHECKPOINT"], device="cpu"))

    def union_mask(self, rgb: np.ndarray, boxes: list[list[float]]) -> np.ndarray:
        out = np.zeros(rgb.shape[:2], dtype=bool)
        with self._torch.inference_mode():
            self._predictor.set_image(rgb)
            for box in boxes:
                masks, scores, _ = self._predictor.predict(box=np.array(box, dtype=np.float32), multimask_output=False)
                out |= masks[0].astype(bool)
        return out


def _shift(arr: np.ndarray, dy: int, dx: int, edge: bool) -> np.ndarray:
    """arr moved dy rows down and dx columns right; vacated pixels repeat the border (edge) or are zero."""
    m = max(abs(dy), abs(dx))
    if m == 0:
        return arr
    pad = ((m, m), (m, m)) + ((0, 0),) * (arr.ndim - 2)
    padded = np.pad(arr, pad, mode="edge" if edge else "constant")
    h, w = arr.shape[:2]
    return padded[m - dy : m - dy + h, m - dx : m - dx + w]


def label_boxes(instance_map: np.ndarray) -> list[list[int]]:
    boxes = []
    for inst in np.unique(instance_map[instance_map > 0]):
        x, y, bw, bh = labels.mask_bbox(instance_map == inst)
        boxes.append([x, y, x + bw, y + bh])
    return boxes


def align_frame(frame: np.ndarray, instance_map: np.ndarray, aligner, max_shift: int | None = None) -> tuple[np.ndarray, float, tuple[int, int]]:
    """Register a photoreal frame onto the render it was conditioned on, then score it.

    Finds the translation (at most max_shift px, by default MAX_SHIFT_PX at the Cosmos scale)
    that best lines the segmented output up with the render's silhouette, moves the frame by it
    and segments the moved frame again. Only a translation is corrected, so a frame whose shapes
    changed still scores low. Returns (registered frame, IoU, (dy, dx))."""
    h, w = instance_map.shape
    silhouette = instance_map > 0
    boxes = label_boxes(instance_map)
    if max_shift is None:
        content_h = letterbox_box(h, w, *COSMOS_GEOMETRY)[2]
        max_shift = max(2, round(MAX_SHIFT_PX * h / content_h))
    seg = aligner.union_mask(frame, boxes)
    best = (labels.mask_iou(silhouette, seg), 0, 0, 0)
    for dy in range(-max_shift, max_shift + 1):
        for dx in range(-max_shift, max_shift + 1):
            if dy == 0 and dx == 0:
                continue
            score = labels.mask_iou(silhouette, _shift(seg, dy, dx, edge=False))
            if score > best[0] or (score == best[0] and abs(dy) + abs(dx) < best[3]):
                best = (score, dy, dx, abs(dy) + abs(dx))
    _, dy, dx, _ = best
    if dy == 0 and dx == 0:
        return frame, float(labels.mask_iou(silhouette, seg)), (0, 0)
    registered = _shift(frame, dy, dx, edge=True)
    return registered, float(labels.mask_iou(silhouette, aligner.union_mask(registered, boxes))), (dy, dx)


def transfer_image(client, aligner, depth_mm: np.ndarray, instance_map: np.ndarray, seed: int, threshold: float, prompt: str = PROMPT):
    """Photoreal frame registered onto the render: (frame, IoU, passes the gate, (dy, dx))."""
    h, w = depth_mm.shape
    ch, cw = COSMOS_GEOMETRY
    control = np.repeat(to_canvas(depth_control_image(depth_mm), ch, cw)[..., None], 3, axis=2)
    clip = run_cosmos(client, encode_control_video(control), seed, prompt)
    frame, score, shift = align_frame(from_canvas(middle_frame(clip), h, w), instance_map, aligner)
    return frame, score, score >= threshold, shift


def run_pass(root: Path, indices: list[int], seed: int, name_of, objects: dict[int, dict[int, str]] | None = None) -> dict:
    """Photoreal pass over the chosen images; writes photoreal/<name>.jpg for the aligned ones.

    `objects` maps image id to {instance id: class name} (objects_by_image of the labels); each
    image's prompt then names its objects in their rendered colours."""
    objects = objects or {}
    threshold = iou_threshold()
    aligner = Sam2Aligner()
    out_dir = root / "photoreal"
    out_dir.mkdir(exist_ok=True)
    kept, dropped = [], []
    with httpx.Client(timeout=120.0) as client:
        for i in indices:
            name = name_of(i)
            depth = np.asarray(Image.open(root / "depth" / f"{name}.png"))
            instance = np.asarray(Image.open(root / "instance" / f"{name}.png"))
            rgb = np.asarray(Image.open(root / "images" / f"{name}.png").convert("RGB"))
            prompt = scene_prompt(rgb, instance, objects.get(i, {}))
            frame, score, ok, shift = transfer_image(client, aligner, depth, instance, seed + i, threshold, prompt)
            entry = {"image_id": i, "iou": round(score, 4), "shift_px": list(shift), "prompt": prompt}
            if ok:
                Image.fromarray(frame).save(out_dir / f"{name}.jpg", quality=95)
                kept.append(entry)
            else:
                dropped.append(entry)
    return {"requested": True, "model": "Cosmos 3 Nano depth transfer", "alignment": f"SAM 2 mask IoU vs conditioning silhouette, after registering the frame by a translation of at most {MAX_SHIFT_PX} px at 480 rows", "iou_threshold": threshold, "transferred_images": kept, "dropped_images": dropped}
