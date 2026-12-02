"""Auto-label lane: turn real photos plus prompts into masks (SAM 2) and export them for review.

The synthetic lane never needs this: its labels come from the render. This lane
is for the other half of a computer-vision project, real photographs that have
no labels yet. SAM 2 (Apache-2.0) turns a prompt into an exact mask, and the
result is written as COCO (for training) and as CVAT for images 1.1 XML with
mask elements (for a human to correct before it becomes ground truth).

Two modes:
  boxes       each prompt is a class name plus a box (from a detector, such as one
              trained on a synthetic dataset, or drawn by hand); SAM 2 returns the
              mask inside the box.
  everything  SAM 2 proposes every object it can find; classes are left as
              "object" for the reviewer to assign.

Masks the model is unsure about (predicted IoU under REVIEW_BELOW) are exported
with a `review` attribute set, so the CVAT task opens with the doubtful ones
flagged instead of silently trusted.

Configuration: SAM2_CHECKPOINT (a SAM 2.1 .pt), SAM2_CONFIG (default the tiny
config), SAM2_DEVICE (default cpu).
"""

from __future__ import annotations

import os
from typing import Iterable
from xml.sax.saxutils import quoteattr

import numpy as np

import labels

REVIEW_BELOW = 0.88
EVERYTHING_MIN_IOU = 0.8
EVERYTHING_MIN_STABILITY = 0.9
EVERYTHING_MIN_AREA = 64


def configured() -> bool:
    return bool(os.environ.get("SAM2_CHECKPOINT"))


def cvat_rle(mask: np.ndarray) -> dict | None:
    """CVAT mask element fields: the mask cropped to its box, run-length coded row-major, zeros first."""
    box = labels.mask_bbox(mask)
    if box is None:
        return None
    x, y, w, h = box
    flat = mask[y : y + h, x : x + w].astype(np.uint8).reshape(-1)
    change = np.flatnonzero(np.diff(flat)) + 1
    edges = np.concatenate(([0], change, [flat.size]))
    counts = np.diff(edges).tolist()
    if flat[0] == 1:
        counts.insert(0, 0)
    return {"rle": ", ".join(str(c) for c in counts), "left": x, "top": y, "width": w, "height": h}


def mask_from_cvat(rle: str, left: int, top: int, width: int, height: int, image_h: int, image_w: int) -> np.ndarray:
    """Inverse of cvat_rle, used to check an export round-trips."""
    counts = [int(c) for c in rle.split(",")]
    flat = np.zeros(width * height, dtype=np.uint8)
    pos, value = 0, 0
    for c in counts:
        if value:
            flat[pos : pos + c] = 1
        pos += c
        value ^= 1
    out = np.zeros((image_h, image_w), dtype=bool)
    out[top : top + height, left : left + width] = flat.reshape(height, width).astype(bool)
    return out


def cvat_xml(images: list[dict], categories: list[str], task_name: str) -> str:
    """CVAT for images 1.1. Each image dict: {name, width, height, masks: [{label, mask, score, review}]}."""
    lines = ['<?xml version="1.0" encoding="utf-8"?>', "<annotations>", "  <version>1.1</version>", "  <meta>", "    <task>"]
    lines.append(f"      <name>{quoteattr(task_name)[1:-1]}</name>")
    lines.append("      <labels>")
    for name in categories:
        lines.append(f"        <label><name>{quoteattr(name)[1:-1]}</name><type>any</type><attributes>")
        lines.append("          <attribute><name>review</name><mutable>True</mutable><input_type>checkbox</input_type><default_value>false</default_value><values>false</values></attribute>")
        lines.append("        </attributes></label>")
    lines += ["      </labels>", "    </task>", "  </meta>"]
    for index, image in enumerate(images):
        lines.append(f'  <image id="{index}" name={quoteattr(image["name"])} width="{image["width"]}" height="{image["height"]}">')
        for m in image["masks"]:
            fields = cvat_rle(m["mask"])
            if fields is None:
                continue
            lines.append(
                f'    <mask label={quoteattr(m["label"])} source="auto" occluded="0" rle="{fields["rle"]}" '
                f'left="{fields["left"]}" top="{fields["top"]}" width="{fields["width"]}" height="{fields["height"]}" z_order="0">'
                f'<attribute name="review">{"true" if m["review"] else "false"}</attribute></mask>'
            )
        lines.append("  </image>")
    lines.append("</annotations>")
    return "\n".join(lines) + "\n"


def coco_from_masks(images: list[dict], categories: list[str], info: dict) -> dict:
    cat_ids = {name: i + 1 for i, name in enumerate(categories)}
    coco_images, annotations = [], []
    for index, image in enumerate(images, start=1):
        coco_images.append({"id": index, "file_name": image["name"], "width": image["width"], "height": image["height"]})
        for m in image["masks"]:
            box = labels.mask_bbox(m["mask"])
            if box is None:
                continue
            annotations.append(
                {
                    "image_id": index,
                    "category_id": cat_ids[m["label"]],
                    "bbox": list(box),
                    "area": int(m["mask"].sum()),
                    "segmentation": labels.coco_rle(m["mask"]),
                    "instance": len(annotations) + 1,
                    "occlusion": 0.0,
                    "truncation": 0.0,
                    "score": round(float(m["score"]), 4),
                    "review": bool(m["review"]),
                }
            )
    doc = labels.coco_document(
        coco_images, annotations, [{"id": cat_ids[n], "name": n, "supercategory": "object"} for n in categories], info
    )
    for out, a in zip(doc["annotations"], annotations):
        out["attributes"].update(score=a["score"], review=a["review"], source="sam2")
    return doc


class Sam2Labeler:
    """SAM 2 image predictor, loaded lazily so importing this module never needs torch."""

    def __init__(self) -> None:
        import torch
        from sam2.build_sam import build_sam2
        from sam2.sam2_image_predictor import SAM2ImagePredictor

        cfg = os.environ.get("SAM2_CONFIG", "configs/sam2.1/sam2.1_hiera_t.yaml")
        device = os.environ.get("SAM2_DEVICE", "cpu")
        self._torch = torch
        self._model = build_sam2(cfg, os.environ["SAM2_CHECKPOINT"], device=device)
        self._predictor = SAM2ImagePredictor(self._model)
        self._generator = None

    def from_boxes(self, rgb: np.ndarray, prompts: Iterable[dict]) -> list[dict]:
        out = []
        with self._torch.inference_mode():
            self._predictor.set_image(rgb)
            for p in prompts:
                masks, scores, _ = self._predictor.predict(box=np.array(p["box"], dtype=np.float32), multimask_output=False)
                score = float(scores[0])
                out.append({"label": p["label"], "mask": masks[0].astype(bool), "score": score, "review": score < REVIEW_BELOW})
        return out

    def everything(self, rgb: np.ndarray) -> list[dict]:
        from sam2.automatic_mask_generator import SAM2AutomaticMaskGenerator

        if self._generator is None:
            self._generator = SAM2AutomaticMaskGenerator(
                self._model,
                points_per_side=16,
                pred_iou_thresh=EVERYTHING_MIN_IOU,
                stability_score_thresh=EVERYTHING_MIN_STABILITY,
                min_mask_region_area=EVERYTHING_MIN_AREA,
            )
        with self._torch.inference_mode():
            found = self._generator.generate(rgb)
        found.sort(key=lambda m: -m["area"])
        return [
            {"label": "object", "mask": m["segmentation"].astype(bool), "score": float(m["predicted_iou"]), "review": float(m["predicted_iou"]) < REVIEW_BELOW}
            for m in found
        ]
