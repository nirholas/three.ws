# MHR avatar template

`workers/avatar-reconstruction/templates/mhr.glb` is a rigged avatar template built from Meta's Momentum Human Rig (MHR, Apache-2.0). It drops into the reconstruction pipeline the way `parametric.glb` does: canonical `mixamorig:` skeleton, a separate `Head` mesh with the 52 ARKit shapes and 15 visemes, and a self-describing root `extras.reconstruction`. It is NOT registered in the worker yet (that is order 894); this page covers the template, its build and its evidence.

## What ships

- `templates/mhr.glb` (10.6 MB, 22,574 vertices, 52 bones). Parts: `Body` (13,919 verts, 26 morph targets: `bodyMasculine`, `bodyFeminine` and 24 pose correctives), `Head` (5,579 verts, 93 morph targets: 52 ARKit, 15 visemes, the two body-type morphs and the 24 pose correctives), `Eyes` (1,344), `Teeth` (896), `Tongue` (360), `Mouth` (476). The root node `ReconstructionTemplate` carries the pose-corrective network in `extras.poseCorrectives` (see below).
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
node scripts/fetch-mhr-assets.mjs && node scripts/build-mhr-template.mjs
```

The fetch step downloads and verifies the archive and builds the CPU Python environment (torch, pymomentum, `mhr`, pinned in `fetch-mhr-assets.mjs`; with uv when `python3` has no ensurepip). The build runs the data step (`scripts/build-mhr-template-data.py`, which writes `templates/mhr_shape.npz` and the build directory) when the cache has no build yet, then writes the GLB. `--data` forces the data step.

The build is deterministic. The data step pins its thread pools and kernels (one thread, no AVX2 dispatch in ATen), so float reductions run in one order. On 2026-12-08 a rebuild from an empty cache (`MHR_CACHE=~/.cache/mhr-clean893`, fresh download, fresh venv) gave the committed bytes: `mhr.glb` sha256 `71908a8750124346a2058428e4c2f7c341b4cf491172faadf6af8ecc41c5f457` and `mhr_shape.npz` sha256 `478d81dd737b48b7b61217e9d3c5cdcb2dc9c6859d078fcc9efb6d3d94b54309`. `test_build_is_deterministic` builds twice and checks that the committed GLB is not stale.

## Web LOD choice

Measured with `scripts/measure-mhr-lods.py`. Every LOD has UVs and the same 127 joints.

- LOD0: 73,639 verts, 147,274 tris. Too heavy for the web.
- LOD1: 18,439 verts, 36,874 tris. Chosen: keeps nasolabial fold, lids and ears, and the whole body sits at 22.6k verts with the generated eyes and mouth parts.
- LOD2: 10,661 verts. Below the 15k to 30k whole-body target, with roughly 58% of LOD1's vertices for the face.
- LOD3 to LOD6: 4,899, 2,461, 971, 595 verts. Far below the budget; a recognisable face needs more.

MHR ships UVs on every LOD, so xatlas was not needed. The head gets the same UV layout as the body; the worker paints into it.

## Skeleton

MHR's 127 joints are folded onto the canonical 52 `mixamorig:` bones. Twist, metacarpal and helper joints merge into the canonical ancestor the clips drive, and the skin weights are folded with them. The fold was measured against MHR's full 127-joint skinning on nine poses set in MHR's own parameters (walk, wave, sit, elbow, arm raise and forward, forearm roll, hip flex, spine bend; the measurement is the first version of `scripts/measure-mhr-pose-correctives.py`, in commit aab40ba8a4, which now measures the pose correctives on the clip library instead). It is lossless where no folded joint moves (walk, sit, elbow, arm raises, hips: 0.0 mm). It is lossy only for twist joints: forearm roll 30 mm max (0.9 mm mean), spine bend 35 mm max (0.6 mm mean, flexible spine joints), wave 6.4 mm max.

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

## Pose correctives: shipped as morph targets with a runtime driver

MHR applies learned pose correctives on top of linear blend skinning: a shoulder keeps its volume as the arm lifts, a knee folds instead of pinching. glTF has no pose-space deformers, so the template ships them as 24 morph targets (`corrective_00` to `corrective_23`, on `Body` and on the neck end of `Head`) plus the network that weighs them, and `src/pose-correctives.js` runs that network every frame.

**Why they ship.** `scripts/measure-mhr-pose-correctives.py` replays 16 clips of the animation library on the template (24 poses each, as `animation-manager.js` drives them, recorded by `scripts/capture-mhr-clip-poses.mjs` into `scripts/data/mhr-clip-poses.json`) and measures what MHR's correctives do. Largest single-vertex correction per clip, in mm: idle 18.7, walk 29.1, jog 35.3, wave 25.7, sitloop 50.2, av-stand-crouch-stand 86.2, farm-kneeling-idle 37.1, bow 24.4, digging 49.4, jump 41.5, av-celebrating 34.8, dance 61.9, av-boxer-dance 39.4, capoeira 55.3, pray 49.7, point 37.0. Centimetres in the knee, hip and shoulder creases are visible, so they ship.

**The mapping.** MHR's corrective model reads 6D features of 125 joints' parameter rotations, through one sparse 750 to 3000 layer, a ReLU and 3000 blendshapes. On the template every MHR joint turns with the canonical bone its skin was folded onto, so a joint's parameter rotation is `Wb^T D_parent^T D_bone Wb` (its bind world rotation `Wb`, and `D`, the canonical bones' world rotation change from the translation-only bind pose). Only joints whose canonical owner differs from their parent's can turn: 51 of the 125, which keep 2,784 of the 3,000 hidden units live. `test_pose_correctives_match_mhr_itself` checks this mapping against MHR itself. Random poses and the clip reference poses go through MHR's own inverse kinematics (`skeleton_state_to_joint_parameters`) and its own feature function, and they agree with ours to under 1e-6 (the test allows 1e-5).

**The basis.** 3,000 blendshapes are too many for a web morph stack, so the build stores the network up to the ReLU and a 24-target basis of what the blendshapes do on the clip poses: the leading components of the corrective motion over the 384 poses. The hidden-to-target map is the blendshapes projected onto that basis, so a pose outside the fitted set still gets the exact projection of its own correction. Basis error, in mm (over the 384 fitted poses: the largest residual, and the 99th percentile of each vertex's worst residual; then the worst clip when it is left out of the fit):

| targets | fitted max | fitted p99 | held-out worst |
|---|---|---|---|
| 8 | 28.4 | 19.4 | 34.1 (dance) |
| 16 | 18.3 | 11.7 | 32.0 (digging) |
| 24 | 13.2 | 7.3 | 29.4 (pray) |
| 32 | 12.0 | 5.9 | 24.2 (pray) |
| 48 | 6.5 | 3.3 | 16.1 (av-stand-crouch-stand) |

24 targets keeps the p99 residual at 7.3 mm (from up to 86 mm uncorrected) and grows the GLB from 5.8 MB to 10.6 MB. Displacements under 0.02 mm are dropped from the targets.

**Runtime.** `AnimationManager` attaches the driver on `attach()` when the model carries `extras.poseCorrectives` (GLTFLoader puts it in the root node's `userData`). After the mixer and VRM update it reads the 52 local quaternions, runs the sparse layer and the ReLU, and writes the 24 weights: one sparse matrix-vector product, a ReLU and a 24 by 2,784 product per frame, with no allocation. A model without the data, or without a bone the data names, gets no driver, and `detach()` zeroes the weights. The rest pose gives exactly zero features, so exactly no correction. `tests/pose-correctives.test.js` pins the JS against the weights numpy computed for 16 reference poses, the rest pose, the morph writes on Body and Head (jawOpen untouched), the refusals, and the AnimationManager hook on a playing clip.

The browser proof below holds the template on the av-stand-crouch-stand reference pose (that clip's frame of largest correction) and renders it twice, with the correctives zeroed and as the driver computes them: [img/mhr-correctives.png](img/mhr-correctives.png) (left off, right on). Uncorrected, the folded knee pinches and caves in; corrected, it keeps its volume.

## Viewer and animation proof

`scripts/mhr-template-proof.mjs` loads the template in the real `/avatar-embed` page (dev port 4893), plays canonical clips through `animation-manager.js`, and reads the skeleton back from the live scene. Results, saved in [img/mhr-proof.json](img/mhr-proof.json), with the maximum rotation from bind pose in degrees:

- idle: spine 11, arms 27, legs 25, fingers 37
- walk: spine 9, arms 34, legs 42, fingers 51
- wave: spine 16, arms 57, legs 59, fingers 58
- talk: the agent runtime's text lipsync (`src/runtime/lipsync.js` `startLipsync`, the viseme lane `src/runtime/speech.js` uses when a voice gives no timestamps) speaks "The quick brown fox jumps over a lazy dog. She checks the thin violin, and we all hum." while idle plays. Over 451 animation frames 13 of the 15 visemes pass 0.3 (`viseme_PP` 0.98, `viseme_aa` 0.89, `viseme_O` 0.88, `viseme_TH` 0.99; `viseme_sil` and `viseme_nn` stay at 0, as the text lane never emits them), and every viseme is back at 0 when the sentence ends.
- visemes (largest single-vertex reach read from the loaded Head geometry): `viseme_aa` 40.1 mm, `viseme_O` 23.9 mm, `viseme_PP` 31.6 mm, `viseme_FF` 2.7 mm
- pose correctives on the av-stand-crouch-stand reference pose: the driver, running on the loaded model, reproduces the weights the build computed to 1.7e-7, the largest weight is 1.0, the correction moves the skin up to 86 mm, and a hook on the Body records 0 corrective weight drawn in the "off" frame and 1.0 in the "on" frame
- wardrobe: hair and top bind at coverage 1.00, and the top hides the torso and upper arms (see Wardrobe)
- page console errors: 0

Finger joints move in every clip, so the hands are driven. Screenshots: [idle](img/mhr-idle.png), [walk](img/mhr-walk.png), [wave](img/mhr-wave.png), [talk](img/mhr-talk.png), [face neutral](img/mhr-face-neutral.png), [face viseme_aa](img/mhr-face-viseme-aa.png), [pose correctives off and on](img/mhr-correctives.png), [wardrobe](img/mhr-wardrobe.png). The proof exits nonzero when a clip leaves the body still, fewer than eight visemes reach 0.3 or any stays up after the sentence, the corrective driver disagrees with the build or draws weight in its "off" frame, a garment binds under 0.9 or its regions stay visible, or the page logs an error. The run above took about 40 minutes on a shared host with a load average near 150 (software WebGL); `--only=talk`, `--only=correctives` and `--only=wardrobe` run one step.

## Wardrobe

The proof script dresses the template the way the closet does (`src/garment-closet.js`): the first catalog hair (`short-wavy-brown-hair-hairstyle-510390`) and the first outfit top (`a-white-oxford-cotton-dress-cf4ea6`) are bound by `attachGarment`, then `applySkinOcclusion` hides the skin under the top's clamped `occludes` regions (torso and upper arms; the template ships no region mask, so this is the bone-cull path). Both bind with coverage 1.00 and no rejection reason ([render](img/mhr-wardrobe.png)).

Known fit gap, measured: catalog garments are cut on the parametric base body, and the MHR template's torso is broader. Bound without occlusion, the top stays entirely inside the MHR skin (an earlier version of this proof rendered it that way, which is why the step now runs the occlusion). With occlusion the top shows, but it is narrower than the torso it replaces, so the culled skin leaves dark gaps under the arms and at the sides. Garments follow a body's identity morphs (`conformGarments`), not a change of base body, so dressing MHR well needs the catalog refitted to it (or a cross-body garment transfer) before the template leaves staging. No work order covers that yet. The audit `scripts/audit-garments.mjs --avatars <mhr.glb>,public/avatars/parametric-base.glb` runs the same bind for every catalog garment and compares gait against the parametric base; its first rows (dress, jeans, biker jacket) bind at 1.00 on both rigs with gait mean 3.4 to 4.2 cm. It measures gait against every non-garment skinned mesh, so head slots (hair, glasses) are checked against the Head mesh as well as the Body.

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

Staging was the unwired service `avatar-reconstruction-staging` (project `three-ws`, us-east1, min 0, max 1, `RECON_TEMPLATE=mhr`), URL https://avatar-reconstruction-staging-360846920264.us-east1.run.app. It went down with project three-ws on 2026-12-07 (its trial billing ended); production (`avatar-reconstruction`, project `aerial-vehicle-466722-p5`, us-central1) was never touched and still runs `RECON_TEMPLATE=wolf3d` (checked 2026-12-08). The next staging service is built from committed code and deployed beside production in `aerial-vehicle-466722-p5` with the commands in the header of `workers/avatar-reconstruction/cloudbuild.staging.yaml`, which also scores it:

```
python -m eval.run_eval --photos eval/refs --url <staging service URL> --keep-glb --out eval/reports/staging-mhr.json
```

Measured on 2026-12-05 against that service (build 28805d8f from aea509cc45, one image, the template switched between runs with `--update-env-vars RECON_TEMPLATE=...`), six benchmark faces, 0 failures: mhr mean 0.1440 (worst 0.1464), parametric 0.1539 (0.1564), wolf3d 0.1573 (0.1596). They match the local run above to four decimals. Production stays on `wolf3d` until the pale body is fixed and the shape-fit row exists; the reasoning is in [README.md](README.md#likeness).

**Viewer proof of a staged output (2026-12-08).** The staging jobs wrote their GLBs to `gs://three-ws-avatar-reconstructions/avatars/`, which outlived the service. The MHR output of one synthesised benchmark face from the scoring run above (`56b3827c-c0a2-4a08-82aa-146184fb8a37.glb`, written 2026-12-05 23:32 UTC) was loaded unchanged through `scripts/mhr-template-proof.mjs --file` on the real `/avatar-embed` page. Its file carries the canonical 52 `mixamorig:` bones, a Head with 69 morph targets (52 ARKit, 15 visemes, the two body-type morphs), the five MHR materials and the painted skin and eye textures. In the viewer, with page console errors 0 ([mhr-staged-proof.json](img/mhr-staged-proof.json)):

- clips: idle, walk and wave move arms 23 to 57 degrees, legs 22 to 59 and fingers 31 to 58 from bind pose ([idle](img/mhr-staged-idle.png), [walk](img/mhr-staged-walk.png), [wave](img/mhr-staged-wave.png));
- lipsync: the agent runtime's text lipsync (`src/runtime/lipsync.js`) speaking a pangram drives 13 of the 15 visemes past 0.3 on the reconstructed head, and every weight returns to 0 at the end ([talk](img/mhr-staged-talk.png), [face viseme_aa](img/mhr-staged-face-viseme-aa.png), [face neutral](img/mhr-staged-face-neutral.png));
- wardrobe: the first catalog hair and top bind through `attachGarment` at coverage 1.00, with the torso and upper arms hidden under the top ([render](img/mhr-staged-wardrobe.png)).

The run exits nonzero only at the corrective stage, because this file was built before the template gained its pose correctives (2026-12-08); showing them on a reconstruction needs a staging image built from the current template (item 2 of the realism owner actions). The frames also show what keeps the template off production: the painted face ends at a visible mask edge, the body is paler than the face, the eyes read too white, and the catalog top fits the broader MHR torso badly (the fit gap under [Wardrobe](#wardrobe)).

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
