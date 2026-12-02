# Synthetic dataset recipes in YAML, and staged curricula

A synthetic dataset recipe says which object classes to render, in which scene, with which randomization, and which labels and formats to write. The schema and its validator live in [src/synthetic/recipe.js](../src/synthetic/recipe.js); the Kubric batch worker in [workers/synthetic-data/](../workers/synthetic-data/) renders a recipe into COCO, YOLO and KITTI labels with depth, normals, instance and semantic masks.

This page covers the two layers on top of the schema:

- **YAML recipes** ([src/synthetic/recipe-yaml.js](../src/synthetic/recipe-yaml.js)): write a recipe in a text editor, get errors with line numbers.
- **Curricula** ([src/synthetic/curriculum.js](../src/synthetic/curriculum.js)): a sequence of recipes that widens the randomization stage by stage, the iteration loop that closes the gap between rendered training data and real camera footage.

Both are pure modules shared by the browser, the API and the CLI ([scripts/synthetic-recipe.mjs](../scripts/synthetic-recipe.mjs)).

## YAML recipes

```yaml
name: forklifts
seed: 42
classes:
  - name: forklift
    source: { type: catalog, id: vehicle_forklift_orange_a01 }
  - name: pallet
    source:
      type: forge
      prompt: a wooden shipping pallet
    weight: 2
scene: { type: warehouse }
randomize:
  fov_deg: [30, 70]   # [min, max], sampled per frame
  scale: 1            # a single number fixes the value
images: 500
formats: [coco, yolo]
```

`parseRecipeYaml(text, { catalogIds })` parses the YAML into plain data and hands it to `validateRecipe` unchanged, so the YAML lane accepts exactly what the JSON lane accepts. It returns `{ ok, recipe, errors, warnings }`:

- **Errors carry the YAML line.** `line 14: randomize.fov_deg must stay within 10 to 120 (got 5 to 200).` Syntax errors are reported the same way.
- **Unknown keys are warnings, with a suggestion.** The validator ignores keys it does not read, so a typo would silently fall back to the default. The YAML layer catches it: `line 18: randomise is not a recipe field and is ignored (did you mean randomize?).`
- **YAML 1.2 scalars.** `yes` and `on` are strings, not booleans, so `hdri: yes` is an error rather than a silent true.
- **Safe on untrusted input.** Sources over 64 KB, duplicate keys and alias expansion past 50 aliases are refused.

`recipeToYaml(recipe)` writes a recipe back out as commented YAML with flow-style ranges (`fov_deg: [ 30, 70 ]`). The output parses back to the identical normalized recipe; every preset stage is round-tripped in the tests.

## Curricula

A detector trained on one wide distribution from the start learns slowly and fails in ways that are hard to diagnose. The standard sim-to-real loop trains in stages instead. Each stage keeps everything the previous stage randomized and opens up one more axis:

1. **Pose, camera and color**: object yaw, tilt and scale, camera field of view, distance and elevation, object hue, saturation, brightness and tint. Light, texture and clutter stay fixed.
2. **Lighting and textures**: light intensity, color temperature, environment lighting (HDRI), surface grime (`texture_noise`).
3. **Clutter**: distractor objects (real models such as wet-floor signs and barrels, half of them dropped right beside a labeled object), occlusion, more objects per frame, sensor noise.

A curriculum spec names a `base` (a recipe without `randomize`), a `start` randomize block, and `stages`, each of which overlays a `widen` block on everything before it:

```yaml
name: Bin picking
seed: 5
images_per_stage: 400
base:
  classes:
    - name: spray_can
      source: { type: catalog, id: lubricant_spray }
  scene: { type: tabletop }
start:
  fov_deg: 50
  distractors: 0
stages:
  - name: Camera
    focus: pose_camera
    widen:
      fov_deg: [35, 70]
  - name: Clutter
    focus: clutter
    widen:
      distractors: [0, 8]
    objects_per_image: [2, 8]
    noise_sigma: 0.02
```

`buildCurriculum(spec)` (or `parseCurriculumYaml(text)`) validates every stage as a full recipe and enforces the curriculum rule: **a stage may only widen.** If any range would shrink relative to the stage before it (or relative to `start` for stage 1), or if a stage widens nothing, the build fails and names the field and the YAML line. Raising a distractor range from `0` to `[3, 16]` is rejected because it drops the clutter-free frames the model saw before; `[0, 16]` is accepted. Each stage reports which fields it widened.

Seeds are spaced `SEED_STRIDE` (1000) apart per stage, and `expandStage(recipe, n)` splits a stage into `n` shard recipes with consecutive seeds and evenly spread image counts. No two stages or shards render the same frames, and each shard validates on its own, so it can be submitted as an independent job.

### Presets

- `warehouse_pallet_jack`: a pallet jack detector in a warehouse, the classic three iterations: color and camera, then textures and lighting, then distractors. The pallet jack class comes from a Forge prompt because the live asset catalog has no pallet jack model; a cardboard box from the catalog is the second class. The distractor stage drops catalog wet-floor signs, barrels and propane tanks around them (the catalog has no traffic cone). 2,000 images per stage at 1280x720, COCO and YOLO.
- `conveyor_inspection`: mixed packages on an inspection line seen from overhead (60 to 90 degrees elevation), three catalog classes (cleaner bottle, spray can, gallon jug) at 1024x1024. Tilt widens to 25 degrees in stage 1 for products that tip over on the belt; stage 2 adds saturation and brightness spread for label print variation.

`presetSpec(id)` returns an editable copy.

## CLI

```bash
node scripts/synthetic-recipe.mjs presets
node scripts/synthetic-recipe.mjs check recipe.yaml --assets
node scripts/synthetic-recipe.mjs to-yaml recipe.json > recipe.yaml
node scripts/synthetic-recipe.mjs curriculum conveyor_inspection --images 500 --shards 2 --out ./conveyor --assets
node scripts/synthetic-recipe.mjs curriculum my-curriculum.yaml --out ./run
node scripts/synthetic-recipe.mjs compare ./before/report.json ./after/report.json
```

`curriculum --out` writes `stage-N.yaml` (the stage as editable YAML) and `stage-N.recipe.json` (or one `stage-N.shard-K.recipe.json` per shard). `--assets` resolves every catalog class and distractor model against the live catalog (`GET /api/catalog?id=object:<id>`) and writes `assets.json`. Those two files are exactly the inputs of the worker's `POST /jobs` and of its local runner:

```bash
python workers/synthetic-data/tools/local_run.py conveyor/stage-1.shard-1.recipe.json conveyor/assets.json --out /tmp/stage-1
```

A Forge model is listed as unresolved with the instruction to generate it first and add its GLB URL to `assets.json`. Every emitted recipe also passes the worker's Python mirror validator (`recipe_mirror.check_recipe`).

## Materials and distractor models

Two optional recipe fields cover the parts of domain randomization beyond pose, light and camera:

```yaml
randomize:
  hue_shift_deg: [-180, 180]  # degrees around the color wheel; 0 keeps the original
  saturation: [0.6, 1.3]      # 1 keeps the original
  brightness: [0.7, 1.3]      # 1 keeps the original
  texture_noise: [0, 0.6]     # grime blotches and roughness change; 0 is off
  tint: [0, 0.8]              # blend in a random color; colors grey and white surfaces
distractors: [0, 16]          # under randomize; how many per layout
distractor_assets:            # top level; up to 16
  - name: wet_floor_sign
    source: { type: catalog, id: WetFloorSign_01 }
  - name: barrel
    source: { type: catalog, id: Barrel_01 }
```

- **Material jitter** gives each labeled object and each distractor model its own recolored materials, sampled per instance. It works on textured and plain materials and on models without UVs. Defaults are the identity, so a recipe without these keys renders as it always did. In a curriculum they widen like any other range.
- **Tint** exists because a hue shift cannot color a grey or white surface: a cardboard box or a metal can barely changes under `hue_shift_deg`. `tint` gives a grey surface the hue and saturation of a random color and keeps its own lightness, so labels, print and wear stay readable. A surface that already has a color is tinted in its own hue, so the tint only deepens it (a blend toward the opposite hue would wash it out to grey); the hue shift then turns either one to any color.
- **Distractor models** replace the procedural cubes and spheres when listed: `randomize.distractors` still sets the count, each draw picks one listed model, and it is placed upright at real size, unlabeled, and counted as an occluder. Half of all distractors (models or procedural) land on a ring right beside a random labeled object, so some camera angles see the object partly hidden; the rest scatter over the layout. `max_occlusion` still rejects views that hide an object too much. A name must differ from every class name because both key the worker's asset map. `--assets` resolves them with the classes.

How the worker renders them: [workers/synthetic-data/README.md](../workers/synthetic-data/README.md).

## Measuring a dataset

A preview grid shows that colors changed; it does not show by how much, or whether clutter ever hides anything. Every finished dataset's `report.json` carries a `diversity` section, per class:

- `hue_spread_deg`: circular spread of the objects' visible hue, weighted by saturation (hue means nothing on grey), 180 for hues spread evenly around the wheel.
- `mean_saturation`, `saturation_sd`, `brightness_sd`: how colorful the objects are and how much that varies.
- `occluded_share` and `mean_occlusion`: the share of instances hidden past 5%, and the average hidden fraction, from the occlusion ray grid.

Compare two datasets, for example two curriculum stages or a recipe before and after a change:

```bash
node scripts/synthetic-recipe.mjs compare stage-1/report.json stage-3/report.json
```

Classes with fewer than 30 labeled instances are flagged: at that size the spread figures move a lot from seed to seed. For a fair comparison keep the seed and change one material range in a recipe that already randomizes materials: every material value is then drawn whether its range is zero or not, so both recipes get the same layouts and cameras and only the appearance differs. Changing the classes, counts or clutter reshuffles the layouts, so judge those changes over more images. These numbers measure the training data, not the detector. Whether a model trained on it does better on real cameras is only answered by scoring it on real labeled images.

Tests: [tests/synthetic-recipe-yaml.test.js](../tests/synthetic-recipe-yaml.test.js) (YAML lane, round trip, curricula, sharding), [tests/synthetic-recipe.test.js](../tests/synthetic-recipe.test.js) (the schema, and its parity with the worker's Python mirror) and [tests/synthetic-diversity.test.js](../tests/synthetic-diversity.test.js) (report comparison).
