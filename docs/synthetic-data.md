# Synthetic Data Studio

Describe a labeled computer-vision dataset as a recipe and get COCO, YOLO and KITTI back, with exact instance and semantic masks, depth, normals, 2D boxes and 3D boxes. The scenes are rendered from 3D models (the catalog, Forge models or any public GLB), so every label comes from the rendered scene and never from an image model.

- Page: [three.ws/synthetic](https://three.ws/synthetic) (live preview of the randomization, recipe builder, render and download)
- REST: `POST /api/synthetic`, `GET /api/synthetic?job=<id>`
- MCP: the `generate_synthetic_dataset` tool on the 3D Studio server
- Recipe schema, YAML and curricula: [synthetic-recipes.md](synthetic-recipes.md)
- Renderer: [workers/synthetic-data](../workers/synthetic-data/README.md) (Kubric on Blender Cycles and PyBullet)

## Prices

Settled in USDC on Solana over x402. Quotes are free and always come first.

- Up to 24 images, no photoreal: free preview tier, 6 jobs per IP per hour.
- Above that: $20 per 1,000 images, pro rata, with a $0.50 minimum.
- Photoreal transfer: +$100 per 1,000 images (up to 2,000 images). The labels are unchanged.
- Auto-label of your own images: $5 per 1,000 images.

`GET /api/synthetic` returns the published prices and limits.

## A recipe

A recipe is JSON or YAML. This one makes a forklift detection set:

```yaml
name: forklift-yard
seed: 7
classes:
  - name: forklift
    source: { type: forge, prompt: an orange warehouse forklift }
  - name: crate
    source: { type: catalog, id: plastic_crate_01 }
scene: { type: warehouse }
objects_per_image: [3, 8]
randomize:
  yaw_deg: [0, 360]
  scale: [0.9, 1.1]
  light_intensity: [0.5, 1.6]
  hue_shift_deg: [-20, 20]
  distance: [3, 8]
images: 1000
resolution: [1280, 720]
formats: [coco, yolo, kitti]
```

Class sources:

- `catalog`: an object id from the asset catalog (`GET /api/catalog?kind=object&q=crate`). Resolved to its GLB for you.
- `forge`: a text prompt. Generate the GLB first (`text_to_3d` or `POST /api/forge`) and send its URL as `assets.forklift`.
- `glb`: any public https `.glb` URL.

The same validator runs in your browser, in the API and in the worker, so a recipe the page accepts is a recipe the renderer accepts. Every error names the field. The full field list, YAML errors with line numbers and staged curricula are in [synthetic-recipes.md](synthetic-recipes.md).

## What the labels guarantee

- Instance and semantic masks are the renderer's object-index pass: exact, no anti-aliasing, no model in the loop.
- Depth is euclidean distance in metres. Normals are in camera space.
- Boxes, areas and RLE masks are computed from the instance mask.
- Occlusion is a ray grid cast from the camera against the world-space meshes (visible rays over unoccluded rays). Views past `max_occlusion` are re-shot.
- The KITTI 3D box comes from the object bounds through the scene graph and the camera.
- Each job writes `report.json` with the seed, the recipe hash and per-image label statistics, plus a FiftyOne-loadable manifest and a preview grid.
- A job id is a hash of the recipe, the assets, the photoreal flag and the worker version. Repeating a recipe returns the finished job at once.

## Using the REST API

Quote a recipe without running anything:

```bash
curl -s https://three.ws/api/synthetic -H 'content-type: application/json' \
  -d '{"recipe": {"classes": [{"name": "crate", "source": {"type": "catalog", "id": "plastic_crate_01"}}], "images": 1000}, "quote": true}'
```

A recipe of 24 images or fewer starts at once and answers `202 { job, poll }`. A bigger one answers `402` with the Solana USDC price; an x402 client settles it and repeats the same request to start the render. Poll `GET /api/synthetic?job=<id>` until `status` is `done`; the record carries `files.zip` (COCO, YOLO, KITTI, masks, depth, normals), `files.report`, `files.preview_grid` and a `summary` with the class histogram.

## Using the MCP tool

`generate_synthetic_dataset` takes `recipe`, optional `assets` (GLB URL per Forge class), `quote_only`, `job` and `wait_seconds`. It always validates and quotes the recipe first. A free-tier recipe renders and the call waits up to `wait_seconds` (default 30, max 50) before returning the running job; call again with `job` to collect the files. A paid size returns the quote and the payment route instead of starting an unpaid job.

```json
{ "name": "generate_synthetic_dataset", "arguments": { "recipe": { "classes": [{ "name": "crate", "source": { "type": "catalog", "id": "plastic_crate_01" } }], "images": 12 }, "wait_seconds": 45 } }
```

## The browser preview

[/synthetic](https://three.ws/synthetic) draws the recipe live. A seed lays out a randomized scene from the recipe's ranges (`src/synthetic/preview-math.js`) and the RGB, instance, semantic, depth and normals passes are real render passes of it. The label table under the frame is read from the instance pass: tight mask boxes, mask pixels and an occlusion fraction from rendering each object alone. The preview is a faithful picture of the randomization ranges, not the renderer's exact frames: the worker places objects with physics in Blender.

## Operations

The API reaches the worker through `GCP_SYNTHETIC_DATA_URL` and `GCP_RECONSTRUCTION_KEY`. Without them the free tier answers `503 not_configured` with that message and the paid route still returns its 402 quote. Deploy the worker with `gcloud builds submit --config workers/synthetic-data/cloudbuild.yaml` (min instances 0).

## Live worker check

On 2026-12-02 a 4-image recipe (crate, barrel, toolbox, jerrycan from the catalog, warehouse scene, seed 11) ran end to end on the deployed worker: queued, fetched, rendered and uploaded in 46 s, job `a1c9e9a7b23f27b60a6a72c36397a4acde5aa086`. The result was 4 images and 8 annotations, and `dataset.zip` (39 files, 378 KB) opened with `annotations/coco.json`, `manifest.json` and `report.json` in the public bucket under `synthetic/<job>/`. The key was read from Secret Manager into an environment variable for the call and never written to disk.

## Auto-label lane (real photos)

For photographs with no labels, `workers/synthetic-data/tools/run_autolabel.py` runs SAM 2 (Apache-2.0) and writes `coco.json`, a CVAT for images 1.1 `annotations.xml` (zipped for import) and a report. Give it boxes per image (from a detector, for example one trained on a synthetic set) or pass `--everything` to propose every object for a reviewer to classify. Masks with a predicted IoU under 0.88 carry a `review` attribute so the CVAT task opens with the doubtful ones flagged. It needs `SAM2_CHECKPOINT` (a SAM 2.1 `.pt`); `SAM2_DEVICE` defaults to cpu.

Check on 2026-12-02 with the tiny checkpoint on CPU: boxes taken from 8 rendered frames, 18 masks, mean IoU 0.957 (lowest 0.877) against the render's exact instance masks, none flagged. The `--everything` mode, run the same day on 8 rendered frames, proposed 62 masks and found every one of the 18 labelled objects (best-matching proposal IoU: mean 0.959, lowest 0.881); 5 proposals were flagged for review, and the CVAT 1.1 export held all 8 images and 62 masks. The worker's own `packaging.py` shadows the PyPI `packaging` package that SAM 2 imports, so the tool appends the worker directory to `sys.path` instead of prepending it.

## 500-image run and dataset checks

On 2026-12-02 a 500-image recipe (crate, barrel, toolbox, jerrycan, warehouse scene, 320x240) rendered locally in the worker container in 7,123 s, with 60 rejected views. It holds 1,470 annotations: crate 345, barrel 409, toolbox 400, jerrycan 316.

- pycocotools loads `annotations/coco.json`: 500 images, 1,470 annotations, 4 categories.
- FiftyOne `Dataset.from_dir` with `COCODetectionDataset` loads 500 samples with a `detections` and a `segmentations` field, 1,470 labels in each, with the same per-class counts. Pass the dataset root as `data_path` because `file_name` already carries the `images/` prefix.
- 20 sampled masks decoded from the COCO RLE match the instance pass pixel for pixel: mean IoU 1.0000, 0 mismatches, and every bbox and area equals the mask's.

## Photoreal pass

`workers/synthetic-data/photoreal.py` renders a depth control video, sends it to the Cosmos worker's `/infer` (mode depth, 480p, 33 frames), and accepts the output only if a SAM 2 re-segmentation of the result still overlaps the render's instance masks at IoU 0.85 or better. The labels always come from the render.

Each image gets its own prompt, built from its labels: every labelled object is named in the colour it was rendered in ("a photorealistic photograph of a red jerrycan and a red barrel, true-to-life materials and colours, ..."). Depth fixes the shapes but not what they are. With one generic prompt, the first live run turned a red oil barrel into a wooden drum in one frame and a ceramic cup in another; both passed the silhouette gate while their labels still said barrel. The report records the prompt and the IoU for every image, transferred or dropped.

Live proof on 2026-12-02, three frames of the 500-image warehouse set on the `model-cosmos` worker (RTX PRO 6000, europe-west4, min instances 0):

- Generic prompt (worker already warm): 2 of 3 transferred (IoU 0.9348 and 0.9037) and 1 dropped at 0.8349. The objects changed identity.
- Per-object prompts, started from a cold worker: 3 of 3 transferred (IoU 0.9498, 0.9164 and 0.9137) in 22 minutes, including the model load. Barrels stay red barrels and jerrycans stay red jerrycans, now on a photographic concrete floor. Unlabelled distractors can change look, but they carry no labels.

First production job on 2026-12-02 (2 images of red lattice crates, photoreal on, worker cold): finished in 1294 s, and the gate dropped both frames at IoU 0.60 and 0.80. Two causes, both fixed:

- One crate was named brown: its shaded inside pulled the mean colour under the brown cutoff, and Cosmos painted it as a brown wooden crate. Colours now come from the lit half of each object's pixels.
- Cosmos draws its output about 6 px (at 480 rows) above the depth control, the same offset in every scene and in every frame of the clip (frames 0 to 32 measured on one clip; the earlier barrel frames show the same 2 to 3 px at 240 rows). The gate now registers each frame onto the render first: it searches translations up to 12 px at the Cosmos scale, moves the frame, segments it again and scores that. The report records `shift_px` per image. Only a translation is corrected, so a frame whose shapes changed still fails: the frame where Cosmos drew the crates without a floor stays dropped at 0.69, while the other passes at 0.90 and the barrel frames rise from 0.91-0.95 to 0.96-0.97.

The same recipe rerun on the fixed worker (revision 00004-rzx, job `c54d80e7c46a5c9a87b5ce3efc03070589531899`, 1264 s from a cold Cosmos): 2 of 2 frames transferred at IoU 0.9086 and 0.903, both registered by 6 px, both prompted as two red crates, and the label outlines sit on the photoreal crates.

A cold start loads the 35 GB checkpoint over the gcsfuse weights mount in about 18.5 minutes (1109.8 s measured). A job that arrives meanwhile waits up to `LOAD_WAIT_SECS` (default 2400 s) and fails at once with `model_unavailable` if the load gives up. Plan for that first wait when a job asks for photoreal after the worker has scaled to zero.

The production worker carries the whole pass: the image bakes SAM 2 with the pinned tiny checkpoint, and the deploy sets `COSMOS_URL` and `COSMOS_KEY`, so a recipe with `photoreal: true` runs it end to end (photoreal is always a paid render).

To rerun the proof, set `COSMOS_URL`, `COSMOS_KEY` (secret `cosmos-worker-key`) and `SAM2_CHECKPOINT`, then run `python workers/synthetic-data/tools/run_photoreal_proof.py <dataset dir> 3` on a rendered dataset that holds `depth/`, `instance/`, `images/` and `annotations/coco.json`.

### One-epoch detector check

A torchvision Faster R-CNN (MobileNetV3, random init, 320 px) trained for one epoch on 400 of the 500 images built from `coco.json` boxes, on CPU. The loss fell from 1.912 (first five steps) to 0.660 (last five). On the 100 held-out images, 0 of 302 boxes were matched at IoU 0.5. That is expected for 50 steps from random weights, so this check proves the dataset trains end to end (labels load, boxes are valid, the loss falls). It is not a quality claim, and a pretrained backbone with more epochs is the next step for a real accuracy number.
