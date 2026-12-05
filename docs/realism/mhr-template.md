# MHR avatar template

`workers/avatar-reconstruction/templates/mhr.glb` is a rigged avatar template built from Meta's Momentum Human Rig (MHR, Apache-2.0). It drops into the reconstruction pipeline the way `parametric.glb` does: canonical `mixamorig:` skeleton, a separate `Head` mesh with the 52 ARKit shapes and 15 visemes, and a self-describing root `extras.reconstruction`. It is NOT registered in the worker yet (that is order 894); this page covers the template, its build and its evidence.

## What ships

- `templates/mhr.glb` (about 5.8 MB, 22,574 vertices, 52 bones). Parts: `Body` (13,919 verts), `Head` (5,579 verts, 69 morph targets: 52 ARKit, 15 visemes, `bodyMasculine`, `bodyFeminine` on Body), `Eyes` (1,344), `Teeth` (896), `Tongue` (360), `Mouth` (476).
- Materials: `MHR_Skin` (shared by Body and Head, neutral albedo for the worker to paint), `MHR_Eye`, `MHR_Teeth`, `MHR_Tongue`, `MHR_Mouth`. All five resolve to a realism class in `src/shared/avatar-material-realism.js` (skin, eye, teeth, teeth, teeth).
- `templates/mhr_shape.npz` (2 MB): the 45 identity shape directions, so a worker applies a shape vector without the 696 MB `mhr_model.pt`. Loader: `workers/avatar-reconstruction/mhr_shape.py`.
- `templates/mhr.NOTICE` and `templates/mhr.LICENSE.txt`: the Apache-2.0 attribution and the licence text from the release archive. The licence register is [licences.md](licences.md).

## Source and licence

- MHR release v1.2.2, `assets.zip`, 198,943,157 bytes, sha256 `e4f4f205cd87c0fa106577ba1de4fc763e4eb197c924461d2ef7e6944e9d6b94` (pinned in `scripts/fetch-mhr-assets.mjs`, which refuses an archive that does not match).
- The fetch script extracts only the members the build reads, into the gitignored `.cache/mhr/` (override with `MHR_CACHE`). Downloaded archives are untrusted: extraction goes into a fresh directory and nothing from it is executed.
- The MHR to SMPL converter in the `mhr` package is never called and nothing from the SMPL family is in the template.
- Expression shapes come from ICT-FaceKit (MIT), the same source as the parametric template.

## Rebuild

```bash
node scripts/fetch-mhr-assets.mjs
MHR_CACHE=.cache/mhr .cache/mhr/venv/bin/python -s scripts/build-mhr-template-data.py --cache .cache/mhr
node scripts/build-mhr-template.mjs
```

The GLB build is deterministic: two builds from the same data hash identically (`test_build_is_deterministic` also checks that the committed GLB is not stale). The Python environment is CPU only (torch, pymomentum, `mhr`), pinned in `fetch-mhr-assets.mjs`.

## Web LOD choice

Measured with `scripts/measure-mhr-lods.py`. Every LOD has UVs and the same 127 joints.

- LOD0: 73,639 verts, 147,274 tris. Too heavy for the web.
- LOD1: 18,439 verts, 36,874 tris. Chosen: keeps nasolabial fold, lids and ears, and the whole body sits at 22.6k verts with the generated eyes and mouth parts.
- LOD2: 10,661 verts. Below the 15k to 30k whole-body target, with roughly 58% of LOD1's vertices for the face.
- LOD3 to LOD6: 4,899, 2,461, 971, 595 verts. Far below the budget; a recognisable face needs more.

MHR ships UVs on every LOD, so xatlas was not needed. The head gets the same UV layout as the body; the worker paints into it.

## Skeleton

MHR's 127 joints are folded onto the canonical 52 `mixamorig:` bones. Twist, metacarpal and helper joints merge into the canonical ancestor the clips drive, and the skin weights are folded with them. `scripts/measure-mhr-pose-correctives.py` measures the fold against MHR's full 127-joint skinning on nine poses. It is lossless where no folded joint moves (walk, sit, elbow, arm raises, hips: 0.0 mm). It is lossy only for twist joints: forearm roll 30 mm max (0.9 mm mean), spine bend 35 mm max (0.6 mm mean, flexible spine joints), wave 6.4 mm max.

The rest pose has joints placed by translation only (identity rotations), as `src/glb-canonicalize.js` and `glb_ops.bake_body_type` expect. No new bone names were needed.

## Eyes, teeth, tongue, mouth

MHR's web mesh has no eyeballs, teeth, tongue or open mouth (the lips are a sealed slit). `scripts/build-mhr-template-data.py` generates them, fitted to the skin around the lids and lips, and binds them to an anchor kernel (K=8 nearest skin vertices) so they follow face shape changes from the identity vector. ICT's eyeLook shapes only deform lids, so the eyeball look shapes are synthesized as real eyeball rotations.

## Expression choice

Default path used: ICT-FaceKit transfer, with the registration and transfer code of `scripts/build-ict-expression-targets.py` adapted to MHR topology (lip classes derived from the jaw skin weights). MHR's own 72 expression parameters were not used, so no per-shape fit table is needed. The 15 visemes are composed with `OCULUS_TO_ARKIT`, never invented. At weight 1 the largest single-vertex displacement is 40.1 mm for `viseme_aa` and 42.2 mm for `jawOpen`.

## Shape space and the 0.5 mm gate

MHR's identity model is linear (response error 0.002 mm), so `mhr_shape.npz` stores the mean LOD1 mesh and 45 int16 directions with one scale each (0.005 mm resolution). Components 0 to 19 are body, 20 to 39 head, 40 to 44 hands. Skeleton does not depend on identity.

`test_sidecar_matches_the_mhr_forward_pass_under_half_a_millimetre` compares the sidecar against `mhr`'s own forward pass for four identity draws (two Gaussian draws at 1.5 and 2.5 sigma, plus PC1 at +3 and PC0 at -3). Measured max vertex errors: 0.0056, 0.0045, 0.0014 and 0.0029 mm. The gate is 0.5 mm.

## Body-type presets

`male`, `female` and `neutral` are stored where `glb_ops.bake_body_type` reads them. PC0 is body mass and PC1 is the sex axis (negative masculine), read off renders at +-3 sigma. Male is PC1 = -1.2, PC0 = -0.3, 1.756 m. Female is PC1 = +1.2, PC0 = -0.6, 1.629 m. Both bake as the `bodyMasculine` and `bodyFeminine` morphs plus re-solved joints and a floor offset, so the feet stay on y = 0.

## Pose correctives: measured, not shipped

MHR applies learned pose correctives on top of linear blend skinning. glTF has no pose-space deformers, so the question is whether the missing correctives are visible. `scripts/measure-mhr-pose-correctives.py` compares MHR with correctives on and off at nine poses (the table is millimetres, per vertex over LOD1):

- walk-like: max 22.9, 99th percentile 15.5, mean 1.8
- wave: max 29.5, p99 19.8, mean 1.0
- sit: max 52.1, p99 35.2, mean 2.4
- elbow 90: max 18.4, p99 11.1, mean 0.7
- arm raise: max 27.0, p99 19.1, mean 1.2
- arm forward: max 34.3, p99 16.4, mean 1.1
- forearm roll: max 6.3, mean 0.2
- hip flex: max 43.0, p99 27.0, mean 1.9
- spine bend: max 17.9, mean 1.1

Verdict: locally visible in the joint creases (shoulder, hip, knee flexion) at the extremes, with a mean under 2.5 mm over the body. They are not shipped as morph targets with a runtime driver. The corrective model is driven by MHR's own 204 pose parameters; the canonical clips drive 52 retargeted bones, and there is no defined mapping from those rotations back to MHR's parameters, so a driver would be an invented approximation. The viewer proof below shows walk, wave and idle without visible candy-wrapper twisting or collapsing joints at web LOD. If a later order wants them, the measurement script is the baseline to beat.

## Viewer and animation proof

`scripts/mhr-template-proof.mjs` loads the template in the real `/avatar-embed` page (dev port 4893), plays canonical clips through `animation-manager.js`, and reads the skeleton back from the live scene. Results, saved in [img/mhr-proof.json](img/mhr-proof.json), with the maximum rotation from bind pose in degrees:

- idle: arms 25, legs 29, fingers 32
- walk: arms 27, legs 54, fingers 50
- wave: arms 57, legs 59, fingers 58
- visemes (largest single-vertex reach read from the loaded Head geometry): `viseme_aa` 40.1 mm, `viseme_O` 23.9 mm, `viseme_PP` 31.6 mm, `viseme_FF` 2.7 mm
- page console errors: 0

Finger joints move in every clip, so the hands are driven. Screenshots: [idle](img/mhr-idle.png), [walk](img/mhr-walk.png), [wave](img/mhr-wave.png), [face neutral](img/mhr-face-neutral.png), [face viseme_aa](img/mhr-face-viseme-aa.png). The proof also reads each viseme target's vertex reach from the loaded geometry and exits nonzero when a clip leaves the body still or the page logs an error.

## Wardrobe

The proof script attaches the first catalog hair (`short-wavy-brown-hair-hairstyle-510390`) and the first outfit top (`a-white-oxford-cotton-dress-cf4ea6`) to the template through the real `attachGarment` path. Both bind with coverage 1.00 and no rejection reason ([render](img/mhr-wardrobe.png)). The audit `scripts/audit-garments.mjs --avatars <mhr.glb>,public/avatars/parametric-base.glb` runs the same bind for every catalog garment and compares gait against the parametric base; its first rows (dress, jeans, biker jacket) bind at 1.00 on both rigs with gait mean 3.4 to 4.2 cm. It measures gait against every non-garment skinned mesh, so head slots (hair, glasses) are checked against the Head mesh as well as the Body.

## Parameter table

- 0 to 19: body identity (PC0 mass, PC1 sex axis, then proportions)
- 20 to 39: head identity
- 40 to 44: hand identity
- range: model units, 1 = one standard deviation, tested to +-3
- stored in `extras.reconstruction.mhr` as group ranges, with the sidecar name

Rebuilding and re-measuring uses only scripts in `scripts/` (`fetch-mhr-assets.mjs`, `build-mhr-template-data.py`, `build-mhr-template.mjs`, `measure-mhr-lods.py`, `measure-mhr-pose-correctives.py`, `mhr-template-proof.mjs`) and tests in `workers/avatar-reconstruction/test_mhr_template.py` and `tests/mhr-template.test.js`.

## Selfie reconstruction template (`RECON_TEMPLATE=mhr`)

`workers/avatar-reconstruction` selects its template at boot from `RECON_TEMPLATE`. `mhr` is registered in [recon_templates.py](../../workers/avatar-reconstruction/recon_templates.py) beside `wolf3d` (the default) and `parametric`. An unknown value stops the worker at boot. Production stays on wolf3d: flipping the env var on the production service is the owner's call and has not been made.

What the selection changes, and nothing else:

- the base GLB is `templates/mhr.glb` (52 mixamorig bones, Head with 52 ARKit blendshapes and 15 visemes, `MHR_Skin` shared by Body and Head, no hair mesh);
- the face identity morph, dense fit and texture transfer run on the MHR head using the precomputed [face_uv_map.mhr.json](../../workers/avatar-reconstruction/face_uv_map.mhr.json) (generated with `precompute_uv.py --template mhr`, anchors alignment from the five facial anchors in the GLB extras);
- the iris is recoloured on the `MHR_Eye` texture, skin tint strength 0.85.

The pipeline code needed no per-template branch: every parametric-template test passes unchanged against MHR. One real gap showed up and is fixed: Teeth, Tongue and Mouth are separate meshes, so when the identity morph moved the lips back they stayed put and the teeth stood proud of the face. `glb_ops.set_head_geometry` now carries those meshes with the head (a rigid translation by the mean displacement of the 48 head vertices nearest each mesh's centroid, so the mouth keeps its shape while the lips move) on templates that declare `skinMeshes`; Wolf3D is untouched and the eyes stay fixed because the iris texture is aligned to the template anchors.

### Atlas note

Body and Head share one 2048 atlas, so the head UV island occupies one quarter of it. The painted face therefore has about half the linear texel density of Wolf3D's dedicated head texture. Face-only atlas repacking would raise it but would change the template UVs the wardrobe and sidecar depend on, so it is not done here.

### Identity score, six benchmark faces

`python -m eval.run_eval --local --photos <6 faces>` on CPU with the real MediaPipe models (no rembg, original image used), ISE as in `eval/identity_eval.py`, lower is better:

- mhr: mean 0.1440, worst 0.1464
- parametric: mean 0.1539, worst 0.1564
- wolf3d: mean 0.1573, worst 0.1596

MHR scores best, so there is no regression to explain. The 0.014 gap to wolf3d is small next to the 0.40 template floor, so read it as "no worse", not "much better". The `scripts/likeness-eval.mjs` path goes through the production API and therefore only reaches the template production runs; to score MHR it needs a worker URL, so use `eval.run_eval --url` on the staging revision (below).

### Known limitation

The morph is driven by MediaPipe's single-view depth. Against the MHR template it pulls the nose tip back by about 50 mm and the mean of the front-of-face vertices by about 14 mm on the benchmark photo, while eyes and mouth corners move about 4 mm. The face reads slightly flat from the front. This is the depth scale of the morph, shared by all templates, and tuning it touches the working wolf3d lane's behaviour, so it is left for an owner-reviewed change.

The body also renders pale next to a brown face on this photo (see the speaking frame), so the skin-tone tint does not reach the Body in the viewer. The cause is not yet traced; it is open work, and it needs its own failing test before a fix.

### Tests and proof

- `python -m pytest -q workers/avatar-reconstruction/test_mhr_reconstruction.py` pins the registry entry, the boot gate (a typo raises), the rig, the UV map, the neck seam, the iris recolour, the mouth-interior follow and a whole `face_pipeline.process` job on the benchmark photo. The image build also runs `smoke_test.py` with `RECON_TEMPLATE=mhr` (8 assertions, passing locally).
- Viewer proof of a real reconstruction: [idle](img/mhr-recon-idle.png), [walk](img/mhr-recon-walk.png), [wave](img/mhr-recon-wave.png), [wardrobe](img/mhr-recon-wardrobe.png), [face neutral](img/mhr-recon-face-neutral.png), [face viseme_aa](img/mhr-recon-face-viseme-aa.png), [speaking](img/mhr-recon-speaking.png), numbers in [mhr-recon-proof.json](img/mhr-recon-proof.json). The speaking frame is real lipsync: a 12 second recording of spoken "hello" (Wikimedia Commons `En-us-hello.ogg`, looped, not committed) sent through `v1.avatar.speak` with `a2f=off` drives the amplitude `LipsyncDriver` and the jaw and funnel morphs on the reconstructed head. Measured on a software-rendered, heavily loaded page, so frames are sparse: jaw weight peaked at 0.12 to 0.33 across runs and the funnel weight at 0.70 to 1.00, and both returned to 0 when the clip ended. Clips: idle, walk and wave move arms, legs and fingers (arms 24 to 57 degrees); wardrobe hair and top bind at coverage 1.00; page console errors 0.
- UV map check: [mhr-uvmap-debug.png](img/mhr-uvmap-debug.png).

### Staging

Staging is the unwired service `avatar-reconstruction-staging` (project `three-ws`, us-east1, min 0, max 1, `RECON_TEMPLATE=mhr`), URL https://avatar-reconstruction-staging-360846920264.us-east1.run.app. Production (`avatar-reconstruction`) is not touched. Build from committed code and deploy with the steps in the header of `workers/avatar-reconstruction/cloudbuild.staging.yaml` (`git archive HEAD` build context, then `gcloud run deploy avatar-reconstruction-staging`, `--account nich@three.ws`). Score it:

```
python -m eval.run_eval --photos eval/refs --url https://avatar-reconstruction-staging-360846920264.us-east1.run.app --out eval/reports/staging-mhr.json
```

Measured on 2026-12-05 against that service (build 28805d8f from aea509cc45, one image, the template switched between runs with `--update-env-vars RECON_TEMPLATE=...`), six benchmark faces, 0 failures: mhr mean 0.1440 (worst 0.1464), parametric 0.1539 (0.1564), wolf3d 0.1573 (0.1596). They match the local run above to four decimals. Production stays on `wolf3d` until the pale body is fixed and the shape-fit row exists; the reasoning is in [README.md](README.md#likeness).

The image copies `mhr.glb`, the UV map and the `mhr_shape.npz` sidecar (the shape fit below uses it) and excludes `mhr_model.pt` (`.dockerignore`).

### Identity shape fit (order 896)

`workers/avatar-reconstruction/shape_fit.py` applies SAM 3D Body's predicted MHR identity parameters to this template before the landmark morph: shape fit, landmark morph, dense fit, texture. Design, the full-body gate, clamping, the joint re-solve, the `shape_fit` job field and the privacy rules are in the worker README ([Identity shape fit](../../workers/avatar-reconstruction/README.md#identity-shape-fit-mhr-template-only)).

Measured here, on CPU, with the real MHR shape model and real MediaPipe on the benchmark photo:

- 55 pytest cases in `test_shape_fit.py` (52 without the MediaPipe models on disk): aggregation and outlier rejection, the full-body gate, the client retry policy at the HTTP boundary, clamping, vertex count and order, skin weights and all 69 morph targets unchanged, inverse bind matrices equal to the node chain after a body fit, each joint equal to an independent skin-weighted mean displacement, and the None fallback on every failure path. Three whole-job tests run `face_pipeline.process` on the benchmark photo with the SAM worker unset, answering 503 `model_unavailable`, and answering a fit.
- A job with the worker unavailable still succeeds on the template shape and records `shape_fit.skipped`.

Not measured, and why: the likeness table (wolf3d, mhr without shape fit, mhr with shape fit) needs the SAM 3D Body worker live. Its weights are gated under the SAM License (manual Hugging Face approval) and this session had no gcloud login. Once the worker is deployed (`workers/model-sam3d-body/README.md`):

```
gcloud run services update avatar-reconstruction-staging --region us-east1 --project three-ws --account nich@three.ws --update-env-vars SAM3D_BODY_URL=<sam3d-body url>
python -m eval.run_eval --photos eval/refs --url https://avatar-reconstruction-staging-360846920264.us-east1.run.app --out eval/reports/staging-mhr-shapefit.json
```

Run it once with `SAM3D_BODY_URL` unset on the same service for the "mhr without shape fit" row (and `RECON_TEMPLATE=wolf3d` for the wolf3d row, via a config-only `--update-env-vars`). Record the three means here and the first `shape_fit.latency_ms` values; then tune `SAM3D_BODY_TIMEOUT_S`, `SAM3D_BODY_RETRIES` and `SAM3D_BODY_DEADLINE_S` from them.
