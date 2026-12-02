"""Run a recipe through the worker pipeline without GCS (local proof runs).

Uses the same functions as main.py (asset prep, shard renderer, merge,
packaging) and writes the dataset directory, zip and report to --out.
  python tools/local_run.py recipe.json assets.json --out /out
"""
import argparse
import json
import shutil
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import os

os.environ.setdefault("API_KEY", "local")
os.environ.setdefault("GCS_BUCKET", "local")

import labels
import dataset_packaging
from main import SAMPLES, _gather, _render_shard, _shards
from prep_assets import prepare_all
from recipe_mirror import asset_names, check_recipe


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("recipe")
    ap.add_argument("assets")
    ap.add_argument("--out", required=True)
    ap.add_argument("--shards", type=int, default=None, help="render only the first N shards (smoke runs)")
    args = ap.parse_args()
    recipe = check_recipe(json.loads(Path(args.recipe).read_text()))
    assets = json.loads(Path(args.assets).read_text())
    missing = sorted(asset_names(recipe) - set(assets))
    if missing:
        raise SystemExit(f"assets.json has no GLB url for: {', '.join(missing)} (node scripts/synthetic-recipe.mjs curriculum ... --assets writes it)")
    work = Path(args.out)
    work.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    prepared = prepare_all(assets, work / "assets")
    print("assets prepared", {k: [round(x, 3) for x in v["size_m"]] for k, v in prepared.items()}, flush=True)
    rhash = labels.recipe_hash(recipe)
    shards = _shards(recipe["images"])[: args.shards]
    dirs = []
    for shard in shards:
        s0 = time.time()
        dirs.append(_render_shard(work, recipe, prepared, shard, rhash, lambda n: None))
        print(f"shard {shard['index']} done: {shard['count']} images in {time.time() - s0:.0f}s", flush=True)
    root = work / "dataset"
    if root.exists():
        shutil.rmtree(root)
    root.mkdir()
    merged = dataset_packaging.merge_shards(dirs)
    _gather(dirs, root)
    info = {"description": recipe.get("name") or "synthetic", "version": "1", "recipe_hash": rhash, "date_created": time.strftime("%Y-%m-%d")}
    dataset_packaging.write_labels(root, recipe, merged, info)
    dataset_packaging.write_manifest(root, recipe, merged)
    grid = dataset_packaging.preview_grid(root, recipe, merged)
    report = dataset_packaging.build_report(recipe, merged, rhash, {
        "photoreal": {"requested": False, "transferred_images": [], "dropped_images": []},
        "engine": {"renderer": "Kubric (Blender Cycles)", "samples": SAMPLES, "denoised": True, "physics": "PyBullet"},
        "assets": {n: {"source": a["source"], "size_m": a["size_m"], "mass_kg": a["mass_kg"]} for n, a in prepared.items()},
    })
    (root / "report.json").write_text(json.dumps(report))
    shutil.copy(grid, work / "preview_grid.jpg")
    dataset_packaging.zip_dataset(root, work / "dataset.zip")
    print(json.dumps({"images": report["counts"], "histogram": report["class_histogram"], "diversity": report["diversity"], "seconds": int(time.time() - t0)}))


if __name__ == "__main__":
    main()
