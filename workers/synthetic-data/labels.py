"""Label writers for the synthetic dataset: COCO, YOLO, KITTI, and the filters.

Pure numpy (plus pycocotools for COCO run-length encoding), no Blender import,
so the label maths is unit-tested on its own. Every number here is derived from
the render passes (instance ids, depth, camera), never from a model.
"""

from __future__ import annotations

import colorsys
import hashlib
import json
import math
from typing import Iterable

import numpy as np
from pycocotools import mask as mask_utils

# Bump when rendered output or labels change for the same recipe: it keys the job cache.
WORKER_VERSION = "three.ws-synthetic-data/3"


def canonical_json(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def task_key(recipe: dict, assets: dict, photoreal: bool = False, version: str = WORKER_VERSION) -> str:
    """40-hex job id: the same recipe, assets and worker version always hash alike."""
    body = canonical_json({"recipe": recipe, "assets": assets, "photoreal": bool(photoreal), "v": version})
    return hashlib.sha256(body.encode("utf-8")).hexdigest()[:40]


def recipe_hash(recipe: dict) -> str:
    return hashlib.sha256(canonical_json(recipe).encode("utf-8")).hexdigest()


def mask_bbox(mask: np.ndarray) -> tuple[int, int, int, int] | None:
    """(x, y, w, h) of the true pixels, or None for an empty mask."""
    ys, xs = np.nonzero(mask)
    if xs.size == 0:
        return None
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    return (x0, y0, x1 - x0 + 1, y1 - y0 + 1)


def coco_rle(mask: np.ndarray) -> dict:
    """Compressed COCO RLE with counts as a str, JSON ready."""
    rle = mask_utils.encode(np.asfortranarray(mask.astype(np.uint8)))
    return {"size": [int(rle["size"][0]), int(rle["size"][1])], "counts": rle["counts"].decode("ascii")}


def occlusion_level(fraction: float) -> int:
    """KITTI occlusion level: 0 fully visible, 1 partly, 2 largely, 3 unknown (unused)."""
    if fraction < 0.15:
        return 0
    if fraction < 0.4:
        return 1
    return 2


def instance_records(
    instance_map: np.ndarray,
    instances: list[dict],
    min_pixels: int = 64,
) -> list[dict]:
    """One record per instance whose visible mask holds at least min_pixels.

    instances: dicts with `instance` (id painted in instance_map), `category_id`,
    optional `occlusion` and `truncation` fractions and `box3d`.
    """
    records = []
    for inst in instances:
        mask = instance_map == inst["instance"]
        area = int(mask.sum())
        if area < min_pixels:
            continue
        box = mask_bbox(mask)
        records.append(
            {
                "instance": inst["instance"],
                "category_id": inst["category_id"],
                "bbox": [float(v) for v in box],
                "area": area,
                "segmentation": coco_rle(mask),
                "occlusion": float(inst.get("occlusion", 0.0)),
                "truncation": float(inst.get("truncation", 0.0)),
                "box3d": inst.get("box3d"),
            }
        )
    return records


def coco_document(images: list[dict], annotations: list[dict], categories: list[dict], info: dict) -> dict:
    anns = []
    for i, a in enumerate(annotations, start=1):
        anns.append(
            {
                "id": i,
                "image_id": a["image_id"],
                "category_id": a["category_id"],
                "bbox": a["bbox"],
                "area": a["area"],
                "segmentation": a["segmentation"],
                "iscrowd": 0,
                "attributes": {
                    "instance": a["instance"],
                    "occlusion": round(a["occlusion"], 4),
                    "truncation": round(a["truncation"], 4),
                },
            }
        )
    return {
        "info": info,
        "licenses": [],
        "images": images,
        "annotations": anns,
        "categories": categories,
    }


def yolo_lines(records: Iterable[dict], width: int, height: int, class_index: dict[int, int]) -> list[str]:
    """YOLO detection labels: `class cx cy w h`, normalized, class ids 0-based."""
    lines = []
    for r in records:
        x, y, w, h = r["bbox"]
        cx = (x + w / 2) / width
        cy = (y + h / 2) / height
        lines.append(f"{class_index[r['category_id']]} {cx:.6f} {cy:.6f} {w / width:.6f} {h / height:.6f}")
    return lines


def kitti_lines(records: Iterable[dict], names: dict[int, str]) -> list[str]:
    """KITTI object labels. 2D box is exact; 3D fields come from the scene graph."""
    lines = []
    for r in records:
        x, y, w, h = r["bbox"]
        b3 = r.get("box3d") or {"dims_hwl": [0.0, 0.0, 0.0], "location": [0.0, 0.0, 0.0], "rotation_y": 0.0, "alpha": -10.0}
        dh, dw, dl = b3["dims_hwl"]
        lx, ly, lz = b3["location"]
        lines.append(
            "{name} {trunc:.2f} {occ} {alpha:.2f} {x1:.2f} {y1:.2f} {x2:.2f} {y2:.2f} "
            "{dh:.2f} {dw:.2f} {dl:.2f} {lx:.2f} {ly:.2f} {lz:.2f} {ry:.2f}".format(
                name=names[r["category_id"]],
                trunc=min(max(r["truncation"], 0.0), 1.0),
                occ=occlusion_level(r["occlusion"]),
                alpha=b3["alpha"],
                x1=x,
                y1=y,
                x2=x + w,
                y2=y + h,
                dh=dh,
                dw=dw,
                dl=dl,
                lx=lx,
                ly=ly,
                lz=lz,
                ry=b3["rotation_y"],
            )
        )
    return lines


def mask_iou(a: np.ndarray, b: np.ndarray) -> float:
    """Intersection over union of two boolean masks (0.0 when both are empty)."""
    a = a.astype(bool)
    b = b.astype(bool)
    union = np.logical_or(a, b).sum()
    if union == 0:
        return 0.0
    return float(np.logical_and(a, b).sum() / union)


def alignment_filter(pairs: list[tuple[int, np.ndarray, np.ndarray]], threshold: float) -> tuple[list[int], dict[int, float]]:
    """Keep photoreal frames whose silhouette still matches the render.

    pairs: (image_index, conditioning_silhouette, segmented_output_mask).
    Returns the kept image indices and the IoU per index (the report records both).
    """
    scores = {idx: mask_iou(cond, out) for idx, cond, out in pairs}
    kept = [idx for idx, score in scores.items() if score >= threshold]
    return kept, scores


def class_histogram(records_by_image: Iterable[list[dict]], names: dict[int, str]) -> dict[str, int]:
    hist = {name: 0 for name in names.values()}
    for records in records_by_image:
        for r in records:
            hist[names[r["category_id"]]] += 1
    return hist


def image_label_stats(records: list[dict]) -> dict:
    if not records:
        return {"instances": 0, "mean_occlusion": 0.0, "min_area": 0, "max_area": 0}
    areas = [r["area"] for r in records]
    return {
        "instances": len(records),
        "mean_occlusion": round(float(np.mean([r["occlusion"] for r in records])), 4),
        "min_area": min(areas),
        "max_area": max(areas),
    }


# An instance counts as occluded once clutter or another object hides 5% of it.
OCCLUDED_AT = 0.05


def visible_hsv(rgb: np.ndarray, mask: np.ndarray) -> list[float] | None:
    """Hue, saturation and value (0..1) of the mean colour of an instance's visible pixels."""
    if not mask.any():
        return None
    r, g, b = (np.asarray(rgb, dtype=np.float64)[mask].mean(axis=0) / 255.0).tolist()
    return [round(c, 4) for c in colorsys.rgb_to_hsv(r, g, b)]


def appearance_diversity(per_image: list[dict], annotations: list[dict], names: dict[int, str]) -> dict:
    """Per class: how much the rendered instances vary in colour, and how often they are occluded.

    hue_spread_deg is the circular standard deviation of hue, weighted by
    saturation because hue means nothing on a grey surface; 180 stands for hues
    spread evenly round the wheel. Colours come from each image's `colors`
    (instance id to visible HSV), occlusion from the annotations.
    """
    colours = {p["image_id"]: p.get("colors") or {} for p in per_image}
    rows: dict[int, list[tuple[float, float, float, float]]] = {cid: [] for cid in names}
    for a in annotations:
        hsv = colours.get(a["image_id"], {}).get(str(a["instance"]))
        if hsv is None or a["category_id"] not in rows:
            continue
        rows[a["category_id"]].append((hsv[0], hsv[1], hsv[2], float(a.get("occlusion", 0.0))))
    out = {}
    for cid, name in names.items():
        r = np.array(rows[cid], dtype=np.float64).reshape(-1, 4)
        if not len(r):
            out[name] = {"instances": 0}
            continue
        weight = r[:, 1]
        angle = r[:, 0] * 2 * math.pi
        if weight.sum() > 1e-9:
            resultant = math.hypot(float((weight * np.cos(angle)).sum()), float((weight * np.sin(angle)).sum())) / float(weight.sum())
            spread = 180.0 if resultant < 1e-6 else min(180.0, math.degrees(math.sqrt(-2.0 * math.log(min(resultant, 1.0)))))
        else:
            spread = 0.0
        out[name] = {
            "instances": int(len(r)),
            "hue_spread_deg": round(spread, 2),
            "mean_saturation": round(float(r[:, 1].mean()), 4),
            "saturation_sd": round(float(r[:, 1].std()), 4),
            "brightness_sd": round(float(r[:, 2].std()), 4),
            "occluded_share": round(float((r[:, 3] > OCCLUDED_AT).mean()), 4),
            "mean_occlusion": round(float(r[:, 3].mean()), 4),
        }
    return out
