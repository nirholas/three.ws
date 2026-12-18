# usd-export: Forge GLB to simulation-ready OpenUSD

Turns any Forge model (a GLB) into a validated OpenUSD package that opens in
NVIDIA Omniverse and Isaac Sim with physics already set up:

- **`asset.usd`** (binary crate), **`asset.usda`** (text, diff-able),
  **`asset.usdz`** (single-file package with textures), **`asset.zip`**
  (`asset.usd` plus its `textures/` folder), and **`report.json`** (everything
  below, including every validator finding).
- **Geometry and materials**: glTF meshes become `UsdGeom.Mesh` with normals,
  UVs and vertex colours; PBR materials become `UsdPreviewSurface` networks with
  their textures. glTF is Y-up meters, the stage is Z-up meters
  (`metersPerUnit = 1`, `upAxis = Z`), and the model stands on the ground at
  the origin.
- **Physics**: [CoACD](https://github.com/SarahWeiii/CoACD) (MIT) convex
  decomposition of the visual mesh, authored as `UsdPhysics` collision meshes
  (`MeshCollisionAPI` approximation `convexHull`), a `RigidBodyAPI` on the root,
  a `PhysicsMaterialAPI` (friction, restitution) and a `MassAPI` whose mass is
  hull volume times a density chosen from the prompt's object class. The method
  is written into the asset metadata and `report.json`. Buildings, trees and
  terrain are static: one collider on the exact triangle mesh (approximation
  `none`), no rigid body and no mass, so walls do not fall and doorways stay
  open (convex hulls would fill them). Inside such an asset, a glTF node whose
  `extras.threews_physics` names a `revolute` joint (every door hinge from
  /floor-plan-to-3d) becomes its own rigid body with a convex hull, a mass, a
  `PhysicsRevoluteJoint` with the file's limits and an angular drive for hinge
  damping, and is left out of the static collider and filtered against it
  (`physics:filteredPairs`), since a leaf hangs closer to its jambs than any
  solver's contact offset.
- **Semantics**: a class label (`chair`, `vehicle`, `robot`, ...) from the
  prompt and its group, applied with the OpenUSD `UsdSemantics` labels schema
  (instances `class` and `category`) so synthetic-data annotators pick it up.
- **Skeletons**: a rigged GLB becomes a `UsdSkel` SkelRoot with one Skeleton per
  skin, joint bindings and weights, blend shapes, and one shared
  `SkelAnimation` per joint topology. Rigged assets are kinematic bodies.
- **Validation**: every file is checked with OpenUSD's `UsdValidation`
  framework (the engine behind `usdchecker` in OpenUSD 26) and NVIDIA's
  [omniverse-asset-validator](https://pypi.org/project/omniverse-asset-validator/)
  (Apache-2.0). Any error fails the job; warnings are recorded in the report.
- **Simulation check** (under evaluation): a finished `asset.usd` is dropped and
  rendered by [workers/sim-validate](../sim-validate/README.md) in NVIDIA
  ovphysx, Newton and NVIDIA ovrtx; the API attaches the verdict to the export
  job as `simulation`. This worker is unchanged by it and never waits on it.

CPU only. A FastAPI service: jobs answer `202` immediately and run in a
background task. In production it runs on the three.ws Oracle server
([deploy/oracle/usd-export.sh](../../deploy/oracle/usd-export.sh)) with
`FILES_DIR`: packages are kept on local disk and served by this service at
`https://usd.three.ws/files/<task_id>/<file>`. With `GCS_BUCKET` instead (the
Cloud Run setup used until 2026-12-10) they go to a Google Cloud Storage bucket.

## API

All routes except `/health` and `/files` need `Authorization: Bearer $API_KEY`.

```
POST /export
  { glb_url, prompt?, category?, label?, size_m?, density_kg_m3?, creation_id?, hull_vertex_limit? }
  -> 202 task record   (200 with the finished record on a cache hit)

GET /tasks/{task_id}
  -> { task_id, status: queued|running|done|error, stage, stages,
       files?: { usd, usda, usdz, zip, report }, summary?, error? }

GET /health -> { ok, service, exporter, openusd }
```

Stages, in order: `fetching`, `converting`, `physics`, `packaging`,
`validating`, `uploading`. Task ids are a hash of the request and the exporter
version, and the record lives in GCS at `usd/<task_id>/status.json`, so a
repeat request is a cache hit and any instance can answer a poll. Output files
are public under `https://storage.googleapis.com/$GCS_BUCKET/usd/<task_id>/`.

`hull_vertex_limit` (8 to 255, off unless sent) caps every convex collision
hull at that many vertices. Physics engines cut hulls to 64 vertices when they
cook them (PhysX by default, Newton on import), and CoACD hulls on curved models
carry hundreds or thousands, so without the cap the simulated hull is smaller
than the authored one: a chair export rested on its reduced hulls with the
authored ones 8.55 cm under the floor. Send 64 to get hulls the engines keep as
written; the report's `physics.collision` then records `hull_vertex_limit` and
`hulls_capped`. A request without it keeps its task id and its output byte for
byte. Measured effect: [the simulation evaluation](../../docs/nvidia/evals/simready-physics-2026-12-08.md).

The platform calls this worker through
[`api/forge/export-usd.js`](../../api/forge/export-usd.js), which resolves a
creation id, guards caller URLs and holds the key. Do not call it from a
browser.

## Environment

| Variable | Meaning |
|---|---|
| `API_KEY` | bearer secret (Secret Manager `avatar-reconstruction-key`) |
| `GCS_BUCKET` | output bucket (`three-ws-avatar-reconstructions`) |
| `MAX_CONCURRENT` | parallel exports per instance (default 2) |
| `GLTFPACK_BIN` | gltfpack binary used to decode meshopt GLBs (set in the image) |

## Files

| File | Role |
|---|---|
| `main.py` | FastAPI service, task records, GCS upload |
| `export.py` | the pipeline: scale policy, stages, report; also a CLI (`python export.py in.glb out/`) |
| `gltf_reader.py` | GLB parser (refuses Draco with a clear message) |
| `gltf_to_usd.py` | UsdGeom, UsdShade and UsdSkel authoring |
| `physics.py` | CoACD hulls, volume, mass and inertia, UsdPhysics authoring |
| `semantics.py` | prompt classifier, class table (label, group, density, typical size) |
| `validate.py` | UsdValidation and omniverse-asset-validator runs |
| `gltf_meshopt.py`, `worker_security.py` | vendored shared modules (`npm run check:vendored`) |
| `test_export.py` | build-time gate (runs in the Dockerfile) |
| `test_hull_limit.py` | build-time gate for the opt-in hull vertex limit (runs in the Dockerfile) |
| `bench.py` | export real Forge creations, locally or through the deployed service |
| `drop_test.py` | physics drop test in Newton (not shipped in the image) |
| `hinge_test.py` | door hinge test in Newton: close, open, kick and coast every articulated part (not shipped in the image) |
| `render_preview.py` | glTF, USD visual mesh and collision hull preview image (not shipped in the image) |
| `test_preview.py` | local check for `render_preview.py` (needs matplotlib; not in the image) |

## Test

```
python test_export.py                       # 20 tests, both validators
python test_hull_limit.py                   # the opt-in hull vertex limit, 8 tests
python test_preview.py                      # preview renderer, needs matplotlib
USD_EXPORT_KEY=... python bench.py --worker https://usd-export-service-lp642k3kpa-uc.a.run.app \
  --json ../../docs/openusd-export/bench-results.json
pip install 'newton[importers]' && python drop_test.py out/asset.usd
python hinge_test.py out/asset.usd          # a building with hinged doors
python render_preview.py --glb model.glb --usd out/asset.usdz --out preview.png
```

## Deploy

Deploy from a clean export of the committed worker, not the live worktree:
other agents add and delete files while gcloud builds its upload tarball, and
a file that vanishes mid-upload crashes `gcloud builds submit`.

```
SRC=$(mktemp -d) && git archive HEAD workers/usd-export | tar -x -C "$SRC"
CLOUDSDK_CORE_ACCOUNT=nich@sperax.io gcloud builds submit "$SRC" --project aerial-vehicle-466722-p5 \
  --config "$SRC/workers/usd-export/cloudbuild.yaml" --substitutions SHORT_SHA=$(git rev-parse --short HEAD)
```

Cloud Build runs `test_export.py` inside the image build, so a regression never
reaches Cloud Run. The API service reads the worker from `GCP_USD_EXPORT_URL`.
Full write-up: [`docs/openusd-export.md`](../../docs/openusd-export.md).

## Fleet facts (2026-11-27)

Checked against the code and the `three-ws-api` service env for the Forge fleet audit (`docs/ops/gcp-model-workers.md`).

- **Serves:** OpenUSD export (`api/forge/export-usd.js`).
- **Production:** Wired: `GCP_USD_EXPORT_URL` is set. It went missing in the 2026-12-07 project move (every export answered `not_configured`) and was restored on 2026-12-08, revision `three-ws-api-00583-4w7`.
- **GPU and memory:** CPU only (no GPU): 8 vCPU, 16 GiB.
- **Cold start:** No model: startup imports OpenUSD, so a cold start is the container boot. Scales to zero (repo default `_MIN_INSTANCES` is 0).
- **Deploy:** `gcloud builds submit` on a `git archive HEAD workers/usd-export` export (see Deploy above).
