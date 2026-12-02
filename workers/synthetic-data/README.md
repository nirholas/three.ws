# synthetic-data: recipe in, labeled computer-vision dataset out

FastAPI service that renders a synthetic dataset recipe ([src/synthetic/recipe.js](../../src/synthetic/recipe.js)) into a labeled dataset with Kubric: Blender Cycles for the render passes, PyBullet to drop and settle the objects. Every label comes from a render pass or the scene graph, never from an image model:

- **instance / semantic masks**: the Cycles object-index pass (exact, no anti-aliasing)
- **depth / normals**: Cycles passes, depth in euclidean metres
- **bbox, area, RLE**: computed from the instance mask
- **occlusion**: a ray grid cast from the camera against the world-space meshes (visible rays over unoccluded rays)
- **KITTI 3D box**: object bounds through the scene graph and the camera

Output is COCO, YOLO and KITTI with the pass images, a FiftyOne-loadable manifest, a report and a preview grid, zipped to GCS.

The report's `diversity` section measures the dataset itself, per class: saturation-weighted hue spread, mean saturation, saturation and brightness spread from each instance's visible pixels, and the share of instances occluded past 5%. It is also in the job summary. `node scripts/synthetic-recipe.mjs compare a/report.json b/report.json` lines two datasets up.

## API

All routes but `/health` need `Authorization: Bearer $API_KEY`.

- `POST /jobs { recipe, assets, photoreal? }`: `assets` maps every class name **and every `distractor_assets` name** to an https GLB URL. Returns 202 with the task record, or 200 with the finished record on a cache hit. 422 names the recipe field that breaks a limit.
- `GET /jobs/{job_id}`: `{ status: queued|running|done|error, stage, progress, images_done, files?, summary?, error? }`.
- `GET /health`: service name and worker version.

A job id is the sha256 of the canonical recipe, the asset map, the photoreal flag and `WORKER_VERSION` ([labels.py](labels.py)), so repeating a recipe returns the finished job at once. Bump `WORKER_VERSION` whenever rendered output or labels change for the same recipe. Rendering runs in shards in a Blender child process ([render_job.py](render_job.py)); each finished shard is saved to GCS, so a restarted instance resumes a job instead of starting over.

## Domain randomization

Per layout (one physics settle, photographed from several cameras): object classes by weight, yaw, tilt, scale, floor colour and texture, and distractors. Per camera: field of view, distance, elevation, light intensity, colour temperature, procedural sky (`hdri`), sensor noise. Views whose labeled objects are occluded past `max_occlusion` are rejected and re-shot.

- **Materials** (`randomize.hue_shift_deg`, `saturation`, `brightness`, `texture_noise`, `tint`): each labeled object and distractor model gets its own copies of its materials. Every base colour, textured or constant, runs through a Hue/Saturation/Value node. Before that node, `tint` blends the surface toward a saturated colour with a Color-mode mix (hue and saturation from the tint, lightness from the surface), which is what colours grey and white surfaces a hue shift cannot touch. A grey surface takes a random tint hue; a coloured one is tinted in its own mean hue (read from its constant or its texture), because an RGB blend toward the opposite hue would cancel to grey, and the hue shift that follows still turns it to any colour; `texture_noise` multiplies object-space noise grime into the colour and nudges roughness, so the same works on models without UVs. The values drawn per instance are written to each image's `materials` entry in the report. With every range at its identity default, no material is touched and older recipes render exactly as before.
- **Distractor models** (`distractor_assets`): when listed, the `distractors` count draws real models (wet-floor signs, barrels, ...) instead of procedural cubes and spheres. They are unlabeled (segmentation 0), upright with a random yaw and real-world size, and count as occluders.
- **Clutter placement**: half of all distractors, models or procedural, are dropped on a ring beside a random labeled object (`NEAR_SHARE`, `NEAR_RING` in [render_job.py](render_job.py)), so clutter stands between some cameras and the objects; the rest scatter over the layout.

## Local runs

```bash
node scripts/synthetic-recipe.mjs curriculum warehouse_pallet_jack --images 8 --out ./run --assets
python tools/local_run.py run/stage-3.recipe.json run/assets.json --out /tmp/stage-3 --shards 1
```

[tools/local_run.py](tools/local_run.py) uses the same asset prep, shard renderer and packaging as the service, without GCS. In the built image: `docker run --rm --entrypoint python -v $PWD/run:/run <image> tools/local_run.py /run/stage-3.recipe.json /run/assets.json --out /run/out --shards 1`. Recipes and curricula: [docs/synthetic-recipes.md](../../docs/synthetic-recipes.md).

## Tests (build gate)

The Dockerfile runs both suites, so a regression fails the image:

- [test_synthetic.py](test_synthetic.py): recipe mirror, label writers, diversity measurement, alignment filter, task key. Pure numpy and pycocotools.
- [test_render_geometry.py](test_render_geometry.py): occlusion rays, material node graphs (shift, tint, grime) against real Blender objects, tiny Cycles renders proving the tint colours grey surfaces and never greys out coloured ones, and clutter placement against a real PyBullet scene.

[recipe_mirror.py](recipe_mirror.py) re-checks every limit of the JS schema; `tests/synthetic-recipe.test.js` fails if the two drift.

## Environment

- `API_KEY` (required): bearer secret.
- `GCS_BUCKET` (required): output bucket.
- `MAX_CONCURRENT`: parallel jobs per instance (default 1; Cycles uses every core).
- `SAMPLES`: Cycles samples per pixel (default 24, denoised).
- `COSMOS_URL`, `COSMOS_KEY`, `SAM2_CHECKPOINT`: the photoreal transfer pass ([photoreal.py](photoreal.py)); without them `photoreal` jobs get a 503. The image bakes SAM 2 (CPU torch) and the sha256-pinned `sam2.1_hiera_tiny.pt` checkpoint and sets `SAM2_CHECKPOINT`; a build gate loads the predictor and segments a test image. Before scoring, each Cosmos frame is registered onto the render by a translation of at most 12 px at 480 rows (`align_frame`), because the model draws about 6 px above its depth control; the report records the shift. [cloudbuild.yaml](cloudbuild.yaml) sets `COSMOS_URL` (substitution `_COSMOS_URL`, the `model-cosmos` worker) and `COSMOS_KEY` from the `cosmos-worker-key` secret.

Deploy: [cloudbuild.yaml](cloudbuild.yaml) builds, pushes and deploys `synthetic-data-service` to Cloud Run at min 0 instances.
