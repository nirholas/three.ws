"""Assemble rendered shards into the dataset package.

Reads each shard's `shard.json` (instance records with RLE masks and 3D boxes),
writes COCO, YOLO and KITTI labels beside the image folders, a FiftyOne-ready
manifest, `report.json` and a contact-sheet preview, and zips the lot.
"""

from __future__ import annotations

import json
import math
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw

import labels

SPLIT_VAL_EVERY = 10  # every 10th image is validation


def merge_shards(shard_dirs: list[Path]) -> dict:
    images, annotations, per_image, rejected = [], [], [], 0
    for d in shard_dirs:
        data = json.loads((d / "shard.json").read_text())
        images += data["images"]
        annotations += data["annotations"]
        per_image += data["per_image"]
        rejected += data.get("rejected_views", 0)
    order = {im["id"]: i for i, im in enumerate(sorted(images, key=lambda im: im["id"]))}
    images.sort(key=lambda im: im["id"])
    annotations.sort(key=lambda a: (a["image_id"], a["instance"]))
    per_image.sort(key=lambda p: p["image_id"])
    return {"images": images, "annotations": annotations, "per_image": per_image, "rejected": rejected, "order": order}


def write_labels(root: Path, recipe: dict, merged: dict, info: dict) -> dict:
    names = {c["id"]: c["name"] for c in recipe["classes"]}
    categories = [{"id": c["id"], "name": c["name"], "supercategory": "object"} for c in recipe["classes"]]
    class_index = {c["id"]: i for i, c in enumerate(recipe["classes"])}
    w, h = recipe["resolution"]
    formats = set(recipe["formats"])
    by_image: dict[int, list[dict]] = {}
    for a in merged["annotations"]:
        by_image.setdefault(a["image_id"], []).append(a)
    fov_of = {p["image_id"]: p["camera"]["fov_deg"] for p in merged["per_image"]}

    if "coco" in formats:
        (root / "annotations").mkdir(exist_ok=True)
        doc = labels.coco_document(merged["images"], merged["annotations"], categories, info)
        (root / "annotations" / "coco.json").write_text(json.dumps(doc))
    if "yolo" in formats:
        (root / "labels").mkdir(exist_ok=True)
        for im in merged["images"]:
            lines = labels.yolo_lines(by_image.get(im["id"], []), w, h, class_index)
            (root / "labels" / f"{im['id']:06d}.txt").write_text("\n".join(lines) + ("\n" if lines else ""))
        train = [f"./images/{im['id']:06d}.png" for i, im in enumerate(merged["images"]) if (i + 1) % SPLIT_VAL_EVERY]
        val = [f"./images/{im['id']:06d}.png" for i, im in enumerate(merged["images"]) if not (i + 1) % SPLIT_VAL_EVERY]
        if not val:
            val = train[-1:]
        (root / "train.txt").write_text("\n".join(train) + "\n")
        (root / "val.txt").write_text("\n".join(val) + "\n")
        yaml = "path: .\ntrain: train.txt\nval: val.txt\nnames:\n" + "".join(
            f"  {class_index[c['id']]}: {c['name']}\n" for c in recipe["classes"]
        )
        (root / "data.yaml").write_text(yaml)
    if "kitti" in formats:
        (root / "kitti" / "label_2").mkdir(parents=True, exist_ok=True)
        (root / "kitti" / "calib").mkdir(parents=True, exist_ok=True)
        for im in merged["images"]:
            lines = labels.kitti_lines(by_image.get(im["id"], []), names)
            (root / "kitti" / "label_2" / f"{im['id']:06d}.txt").write_text("\n".join(lines) + ("\n" if lines else ""))
            fx = w / (2.0 * math.tan(math.radians(fov_of[im["id"]]) / 2.0))
            p2 = f"{fx:.6f} 0 {w / 2:.6f} 0 0 {fx:.6f} {h / 2:.6f} 0 0 0 1 0"
            (root / "kitti" / "calib" / f"{im['id']:06d}.txt").write_text(f"P2: {p2}\n")
    return names


def preview_grid(root: Path, recipe: dict, merged: dict, columns: int = 4, rows: int = 3, tile: int = 320) -> Path:
    """Contact sheet of the first frames with boxes and class names drawn from the labels."""
    names = {c["id"]: c["name"] for c in recipe["classes"]}
    by_image: dict[int, list[dict]] = {}
    for a in merged["annotations"]:
        by_image.setdefault(a["image_id"], []).append(a)
    chosen = merged["images"][:: max(1, len(merged["images"]) // (columns * rows))][: columns * rows]
    w, h = recipe["resolution"]
    th = int(tile * h / w)
    sheet = Image.new("RGB", (columns * tile, rows * th), (20, 20, 24))
    for i, im in enumerate(chosen):
        frame = Image.open(root / im["file_name"]).convert("RGB")
        draw = ImageDraw.Draw(frame)
        for a in by_image.get(im["id"], []):
            x, y, bw, bh = a["bbox"]
            draw.rectangle([x, y, x + bw, y + bh], outline=(255, 210, 0), width=max(2, w // 320))
            draw.text((x + 3, y + 2), names[a["category_id"]], fill=(255, 210, 0))
        sheet.paste(frame.resize((tile, th)), ((i % columns) * tile, (i // columns) * th))
    out = root / "preview_grid.jpg"
    sheet.save(out, quality=88)
    return out


def build_report(recipe: dict, merged: dict, recipe_hash: str, extra: dict) -> dict:
    names = {c["id"]: c["name"] for c in recipe["classes"]}
    by_image: dict[int, list[dict]] = {}
    for a in merged["annotations"]:
        by_image.setdefault(a["image_id"], []).append(a)
    per_image = []
    for p in merged["per_image"]:
        per_image.append({**p, "instances": len(by_image.get(p["image_id"], []))})
    return {
        "worker": labels.WORKER_VERSION,
        "seed": recipe["seed"],
        "recipe_hash": recipe_hash,
        "recipe": recipe,
        "counts": {
            "images": len(merged["images"]),
            "annotations": len(merged["annotations"]),
            "rejected_views": merged["rejected"],
        },
        "class_histogram": labels.class_histogram(by_image.values(), names),
        "diversity": labels.appearance_diversity(per_image, merged["annotations"], names),
        "label_source": "render passes and scene graph only (no model-derived labels)",
        "per_image": per_image,
        **extra,
    }


def write_manifest(root: Path, recipe: dict, merged: dict) -> None:
    """Manifest naming the layout and the exact FiftyOne call that loads it."""
    manifest = {
        "format": "three.ws-synthetic-dataset/1",
        "images": len(merged["images"]),
        "layout": {
            "rgb": "images/",
            "depth": "depth/ (16-bit PNG, millimetres, 0 = no surface)" if "depth" in recipe["sensor"]["channels"] else None,
            "normals": "normals/ (8-bit PNG, camera-independent world normals)" if "normals" in recipe["sensor"]["channels"] else None,
            "instance": "instance/ (16-bit PNG, 0 = background, otherwise instance id)" if "instance" in recipe["sensor"]["channels"] else None,
            "semantic": "semantic/ (8-bit PNG, class id, 0 = background)" if "semantic" in recipe["sensor"]["channels"] else None,
            "coco": "annotations/coco.json" if "coco" in recipe["formats"] else None,
            "yolo": "labels/, data.yaml, train.txt, val.txt" if "yolo" in recipe["formats"] else None,
            "kitti": "kitti/label_2, kitti/calib" if "kitti" in recipe["formats"] else None,
        },
        "fiftyone": (
            "import fiftyone as fo\n"
            "ds = fo.Dataset.from_dir(dataset_dir='.', dataset_type=fo.types.COCODetectionDataset, "
            "data_path='images', labels_path='annotations/coco.json', include_id=True)"
        ),
    }
    (root / "manifest.json").write_text(json.dumps(manifest, indent=2))


def zip_dataset(root: Path, zip_path: Path) -> None:
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_STORED) as z:
        for p in sorted(root.rglob("*")):
            if p.is_file() and p != zip_path and p.name != "shard.json":
                z.write(p, p.relative_to(root).as_posix())
