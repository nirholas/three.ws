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

1. **Pose and camera**: object yaw, tilt and scale, camera field of view, distance and elevation. Light, color temperature and clutter stay fixed.
2. **Lighting**: light intensity, color temperature, environment lighting (HDRI).
3. **Clutter**: distractor objects, occlusion, more objects per frame, sensor noise.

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

- `warehouse_pallet_jack`: a pallet jack detector in a warehouse, the classic three iterations. The pallet jack class comes from a Forge prompt because the live asset catalog has no pallet jack model; a cardboard box from the catalog is the second class. 2,000 images per stage at 1280x720, COCO and YOLO.
- `conveyor_inspection`: mixed packages on an inspection line seen from overhead (60 to 90 degrees elevation), three catalog classes (cleaner bottle, spray can, gallon jug) at 1024x1024. Tilt widens to 25 degrees in stage 1 for products that tip over on the belt.

`presetSpec(id)` returns an editable copy.

## CLI

```bash
node scripts/synthetic-recipe.mjs presets
node scripts/synthetic-recipe.mjs check recipe.yaml --assets
node scripts/synthetic-recipe.mjs to-yaml recipe.json > recipe.yaml
node scripts/synthetic-recipe.mjs curriculum conveyor_inspection --images 500 --shards 2 --out ./conveyor --assets
node scripts/synthetic-recipe.mjs curriculum my-curriculum.yaml --out ./run
```

`curriculum --out` writes `stage-N.yaml` (the stage as editable YAML) and `stage-N.recipe.json` (or one `stage-N.shard-K.recipe.json` per shard). `--assets` resolves every catalog class against the live catalog (`GET /api/catalog?id=object:<id>`) and writes `assets.json`. Those two files are exactly the inputs of the worker's `POST /jobs` and of its local runner:

```bash
python workers/synthetic-data/tools/local_run.py conveyor/stage-1.shard-1.recipe.json conveyor/assets.json --out /tmp/stage-1
```

A Forge class is listed as unresolved with the instruction to generate it first and add its GLB URL to `assets.json`. Every emitted recipe also passes the worker's Python mirror validator (`recipe_mirror.check_recipe`).

## Not yet covered

The recipe schema randomizes pose, scale, lighting, HDRI, camera and the count of procedural distractors. It does not yet randomize the materials and colors of the labeled objects, and the worker's distractors are procedural cubes and spheres rather than catalog models such as wet-floor signs and barrels. Both need a recipe field plus worker support; they belong to the synthetic data studio work order (`prompts/finish/200-twin-01-synthetic-data-studio.md`).

Tests: [tests/synthetic-recipe-yaml.test.js](../tests/synthetic-recipe-yaml.test.js) (YAML lane, round trip, curricula, sharding) and [tests/synthetic-recipe.test.js](../tests/synthetic-recipe.test.js) (the schema).
