# Kimodo against the current motion engine: evaluation, 2026-12-08

**Status: under evaluation.** NVIDIA Kimodo (`nvidia/Kimodo-SOMA-SEED-v1.1`) is
built, tested and wired behind the current text-to-motion engine, and serves no
traffic. Every table below is written by `scripts/nvidia-kimodo-eval.mjs` from
the run files in `data/evals/kimodo/runs/`; the tables that need the deployed
Kimodo service say so until the owner has deployed it (work order 872,
[design](../builds/872-kimodo-motion-engine.md),
[worker](../../../workers/model-kimodo/README.md)).

## Step 0: the lane as it stood on 2026-12-08

- **The current engine is not serving production.** `GCP_TEXT2MOTION_URL` is
  not set on `three-ws-api`, so `POST /api/forge-motion` answers "not
  configured". Both `model-text2motion` services (us-east4 revision 00004,
  us-central1 revision 00008, project `aerial-vehicle-466722-p5`) run with
  `internal` ingress, and `three-ws-api` sends only private ranges through its
  VPC connector, so restoring the variable alone would not reach them either
  (recorded in work order 131 as an owner action).
- **No finished motion jobs in the last 7 days.** The engine writes every clip
  to `gs://three-ws-avatar-reconstructions/motion-clips/mdm/`: 1,215 clips from
  2026-07-23 to 2026-11-27, none since. The lane is not in
  `/api/nvidia/stats`. By the protected-lanes rule (20 finished jobs at 85% or
  better over 7 days) it is not protected; it was left untouched anyway, and
  `git diff --stat` shows no change under `workers/model-text2motion/` or
  `workers/model-trellis/`.
- **The contract a motion clip must meet** (from `workers/model-text2motion`,
  `api/_lib/motion-seed.js`, `api/_lib/motion-quality.js`): a
  `THREE.AnimationClip.toJSON()` clip with Wolf3D bone names, one `.quaternion`
  track per bone plus `Hips.position` in metres, rotations against the
  HumanML3D raw rest directions, 30 fps by default. The API converts it with
  `libraryReadyClip` (rest-basis rebase, foot-flick despike, root drift and
  contact lock) and the library gate checks structure, rest basis, foot
  sliding per stride, ground penetration, world step ratio and pose sanity.

## What the design got wrong

- **SOMA output is 77 joints, not 30.** Kimodo's `posed_joints` is the full
  `somaskel77` skeleton. `soma_to_clip.py` takes the 22 joints that match the
  HumanML3D topology and accepts both the 30 and 77-joint layouts; the tests
  cover both.
- **Rotations are not carried over.** SOMA's rest pose is not the HumanML3D
  T-pose, so the worker converts global joint positions and solves each bone's
  rotation, rather than retargeting Kimodo's joint rotations.
- **The weights cannot come from `gs://three-ws-model-weights`.** That bucket is
  us-central1, and a cross-region FUSE read failed `model-cosmos-reason`'s
  startup probe on 2026-11-16. The service runs in europe-west4 and reads
  `gs://three-ws-model-weights-euw4/kimodo`.
- **The text encoder is gated.** LLM2Vec is built on
  `meta-llama/Meta-Llama-3-8B-Instruct`, which needs the Llama 3 license
  accepted on Hugging Face by the account behind the `hf-token` secret before
  the weights can be staged.

## Skeleton map in a real browser: three clips on two rigs

Real current-engine motions carried onto Kimodo's SOMA 77-joint skeleton and
back through the Kimodo worker's own converter (`scripts/kimodo-soma-fixture.py`,
round trip at most 0.003 degrees per bone and 0.0012 mm on the root at 30 fps),
then served exactly as the API serves a clip (`libraryReadyClip`) and played
through the site's retargeter (`src/animation-retarget.js`) on
`public/avatars/cz.glb` and the Mixamo-style `public/avatars/xbot.glb`, in
headless Chromium. The sources are the engine's raw clips in
`motion-clips/mdm/`: `walk-kimodo` is `17a31cc4-d24a-4c8c-84d4-40349b06c5d7`
(walk-forward-relaxed), `dance-kimodo` is `e43c8948-07fa-4c49-803c-59efc1c0232d`
(dance-hip-hop) and `sit-kimodo` is `e3364a01-d672-4782-8ac7-6b9fd88b8802`
(idle-sit-ground). After the deploy, `node scripts/nvidia-kimodo-eval.mjs rigs`
repeats it on three clips fresh from Kimodo.

Every frame of the six filmstrips was looked at: the walk strides upright, the
dance bounces and kicks, the sit lowers to the floor and stays there, on both
rigs. The Gate column is the backup gate on the clip as served: the hip-hop
dance skates 0.49 m on its planted feet, so the API would refuse and refund it
rather than serve it. That is the gate doing its job on the current engine's
motion, not a skeleton-map fault.

What the check caught on its first run: the walk played upside down on both
rigs. The cause was the input, a clip that was already in the served basis
carried onto SOMA as if it were raw worker output, and every gate rule passed
it. The backup gate now refuses a clip whose head never rises above its feet
(`upside_down`, `api/_lib/motion-fallback.js`), and the fixture builder refuses
a served clip as its source.

<!-- kimodo-rigs:start -->
Run 2026-12-08, supplied clips: every clip played on both rigs with no console errors.

| Clip | Source | Gate | Rig | Coverage | Console errors | Prompt match |
|---|---|---|---|---|---|---|
| walk-kimodo | walk-kimodo.json | pass | cz.glb (52 bones) | 100% | 0 | n/a |
| walk-kimodo | walk-kimodo.json | pass | xbot.glb (67 bones) | 100% | 0 | n/a |
| dance-kimodo | dance-kimodo.json | fail | cz.glb (52 bones) | 100% | 0 | n/a |
| dance-kimodo | dance-kimodo.json | fail | xbot.glb (67 bones) | 100% | 0 | n/a |
| sit-kimodo | sit-kimodo.json | pass | cz.glb (52 bones) | 100% | 0 | n/a |
| sit-kimodo | sit-kimodo.json | pass | xbot.glb (67 bones) | 100% | 0 | n/a |
<!-- kimodo-rigs:end -->

## Cold and warm latency

<!-- kimodo-latency:start -->
Not measured yet: model-kimodo is not deployed. Run `node scripts/nvidia-kimodo-eval.mjs latency` after the deploy.
<!-- kimodo-latency:end -->

## The 40-prompt comparison

Forty prompts from `data/motion-prompts.json`, the set the animation library is
generated from: 8 walks, 8 gestures, 6 dances, 6 sports, 6 idles and 6 sit and
stand transitions (`COMPARISON_GROUPS` in `scripts/lib/kimodo-eval.mjs`, written
to `data/evals/kimodo/prompts.json`). Kimodo samples prompt *i* with seed
872000 + *i*; the current engine takes no seed. Each clip is:

1. converted exactly as the API serves it (`libraryReadyClip`);
2. gated by the API's own gate for a backup clip (`gateBackupClip`: the motion
   library gate plus the rest-basis check). "Served" counts the clips that pass,
   the ones a user would get. Foot slide is the gate's `footSlideMetres`
   (total horizontal travel of a planted foot), with `slidePerStride` beside it;
3. rendered as a fixed-camera filmstrip, six frames from the front and the side,
   on `public/avatars/cz.glb` through the site's retargeter;
4. graded blind by `nvidia/nemotron-3.5-super-vl-120b-a12b` on the NVIDIA API
   key: one filmstrip and the prompt per request, never the engine, temperature
   0, a 1 to 5 grade for prompt match and for natural motion.

The current engine's side is its first clip for each prompt as it already sits
in GCS (the engine cannot be reached to generate fresh ones, see Step 0), so it
has no latency column. Kimodo's side waits for the deploy.

<!-- kimodo-compare:start -->
| Group | Engine | Clips | Served (gate pass) | Latency p50 s | Foot slide m | Slide per stride | Prompt match (1-5) | Natural (1-5) |
|---|---|---|---|---|---|---|---|---|
| walks | current (MDM, existing clips) | 8/8 | 5 (63%) | n/a | 0.434 | 3.260 | 2.63 | 2.38 |
| gestures | current (MDM, existing clips) | 8/8 | 8 (100%) | n/a | 0.248 | 0.216 | 3.00 | 3.13 |
| dances | current (MDM, existing clips) | 6/6 | 0 (0%) | n/a | 0.631 | 10.601 | 3.83 | 3.00 |
| sports | current (MDM, existing clips) | 6/6 | 3 (50%) | n/a | 0.628 | 0.568 | 2.33 | 2.00 |
| idles | current (MDM, existing clips) | 6/6 | 4 (67%) | n/a | 0.305 | 0.619 | 2.17 | 2.33 |
| sit and stand | current (MDM, existing clips) | 6/6 | 5 (83%) | n/a | 0.223 | 0.202 | 2.67 | 2.00 |
| **all** | current (MDM, existing clips) | 40/40 | 25 (63%) | n/a | 0.404 | 2.494 | 2.77 | 2.50 |

- current (MDM, existing clips): 40 prompts, run 2026-12-08, first clip the engine made for each prompt, read from GCS (no latency); no browser console errors
<!-- kimodo-compare:end -->

What the current engine's side shows (run 2026-12-08, every filmstrip looked
at): 15 of its 40 first takes would be refused as served, 11 on foot slide, 2 on
a frame discontinuity (a pose jump between two frames) and 2 as too still to
read as the prompt. No dance passes: each one skates its planted feet, even
though the judge scored the dances' prompt match highest of any group (3.83).
`idle-crouch-down` is a folded body hovering at chest height for the whole clip
(gate `motion_too_still`, judge 1 and 1). The bar Kimodo has to clear is
therefore 63% served, a prompt match of 2.77 and a natural score of 2.50 on the
same rig and the same judge.

## Serving Kimodo first (the owner's decision)

Today Kimodo is reached only after the current engine has failed. To make it
the first engine, insert this one line in `api/forge-motion.js`, as the first
statement inside the submit's `try {` (right after
`const backup = provider.supportsMode(KIMODO_MODE);`):

```js
		if (backup) { const k = await provider.submit({ mode: KIMODO_MODE, sourceUrl: null, params }); await recordChargeForJob(res, `tool:${k.extJobId}`); return json(res, 202, { job_id: k.extJobId, status: 'queued', eta_seconds: k.eta, note, engine: 'kimodo' }); }
```

While the current engine is unconfigured (Step 0), the configured check a few
lines above also has to accept Kimodo alone:
`if (!provider.supportsMode('text2motion') && !provider.supportsMode(KIMODO_MODE)) return unconfigured(res);`.

Its jobs then poll through `pollBackupJob`, so every clip still passes the
quality gate or is refunded. What the line does not do is the reverse fallback:
with it, a Kimodo failure is a failed request, and the current engine is not
tried. Wait for the comparison above before deciding, and ship the change with
a test beside `tests/forge-motion-kimodo.test.js`.

## Licenses

Quoted in full in the [worker README](../../../workers/model-kimodo/README.md#licenses):

- Code, `nv-tlabs/kimodo`: Apache License 2.0, section 2 (perpetual,
  worldwide, royalty-free copyright license to reproduce, prepare derivative
  works and distribute).
- Weights, `nvidia/Kimodo-SOMA-SEED-v1.1`: NVIDIA Open Model License, "Models
  are commercially usable", and section 1.1, "An output is not a Derivative
  Model". The clips are outputs.
- Text encoder: LLM2Vec adapters under MIT; the Meta Llama 3 base under the
  Meta Llama 3 Community License, section 1.b.i ("Built with Meta Llama 3" on a
  related page) and section 2 (a separate license only above 700 million
  monthly active users).
- Only SOMA-SEED-v1.1 is staged. The SMPL-X and G1 variants are research-only
  and never downloaded.

> Built with Meta Llama 3.
> Kimodo-SOMA-SEED-v1.1 licensed by NVIDIA Corporation under the NVIDIA Open Model License.

## Reproduce

```bash
node scripts/nvidia-kimodo-eval.mjs rigs --clips a.json,b.json,c.json   # any raw worker clips
node scripts/nvidia-kimodo-eval.mjs compare --engines current --current gcs
# after the deploy (workers/model-kimodo/README.md "Deploy"):
node scripts/nvidia-kimodo-eval.mjs latency
node scripts/nvidia-kimodo-eval.mjs compare --engines kimodo
node scripts/nvidia-kimodo-eval.mjs rigs
```
