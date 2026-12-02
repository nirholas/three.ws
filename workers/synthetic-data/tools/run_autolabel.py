"""Auto-label real photos with SAM 2 and write COCO plus a CVAT review task.

  python tools/run_autolabel.py --images photos/ --out labeled/ --prompts boxes.json
  python tools/run_autolabel.py --images photos/ --out labeled/ --everything

boxes.json maps an image file name to its prompts:
  { "shelf01.jpg": [ { "label": "pallet", "box": [x0, y0, x1, y1] } ] }

Writes labeled/coco.json, labeled/annotations.xml (CVAT for images 1.1),
labeled/cvat-annotations.zip (import it into a CVAT task made from the same
images) and labeled/report.json (counts and the masks flagged for review).
Needs SAM2_CHECKPOINT; see autolabel.py.
"""
import argparse
import json
import sys
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

# Appended, not prepended, so a worker module can never shadow an installed package that a
# dependency imports (test_synthetic.ModuleNames guards the names).
sys.path.append(str(Path(__file__).resolve().parent.parent))

import autolabel

IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--images", required=True)
    ap.add_argument("--out", required=True)
    group = ap.add_mutually_exclusive_group(required=True)
    group.add_argument("--prompts", help="JSON of boxes per image")
    group.add_argument("--everything", action="store_true", help="propose every object, class left as 'object'")
    args = ap.parse_args()
    if not autolabel.configured():
        raise SystemExit("set SAM2_CHECKPOINT to a SAM 2.1 checkpoint (.pt); SAM2_CONFIG and SAM2_DEVICE are optional")
    files = sorted(p for p in Path(args.images).iterdir() if p.suffix.lower() in IMAGE_SUFFIXES)
    if not files:
        raise SystemExit(f"no images in {args.images}")
    prompts = json.loads(Path(args.prompts).read_text()) if args.prompts else {}
    unknown = sorted(set(prompts) - {p.name for p in files})
    if unknown:
        raise SystemExit(f"prompts name images that are not in {args.images}: {', '.join(unknown)}")
    labeler = autolabel.Sam2Labeler()
    images, categories = [], []
    for path in files:
        rgb = np.asarray(Image.open(path).convert("RGB"))
        masks = labeler.everything(rgb) if args.everything else labeler.from_boxes(rgb, prompts.get(path.name, []))
        for m in masks:
            if m["label"] not in categories:
                categories.append(m["label"])
        images.append({"name": path.name, "width": rgb.shape[1], "height": rgb.shape[0], "masks": masks})
        print(f"{path.name}: {len(masks)} masks", flush=True)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    info = {"description": "Auto-labeled with SAM 2 and meant to be reviewed", "version": "1", "generator": "three.ws synthetic-data autolabel"}
    (out / "coco.json").write_text(json.dumps(autolabel.coco_from_masks(images, categories, info)))
    xml = autolabel.cvat_xml(images, categories, "three.ws auto-label")
    (out / "annotations.xml").write_text(xml)
    with zipfile.ZipFile(out / "cvat-annotations.zip", "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("annotations.xml", xml)
    flagged = [{"image": i["name"], "label": m["label"], "score": round(m["score"], 3)} for i in images for m in i["masks"] if m["review"]]
    report = {"images": len(images), "masks": sum(len(i["masks"]) for i in images), "classes": categories, "flagged_for_review": flagged}
    (out / "report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps({k: report[k] for k in ("images", "masks", "classes")}), f"flagged {len(flagged)}")


if __name__ == "__main__":
    main()
