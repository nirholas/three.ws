# model-kimodo

NVIDIA Kimodo as the platform's second text-to-motion engine. One checkpoint,
`nvidia/Kimodo-SOMA-SEED-v1.1`, on one L4 in `europe-west4`, scale to zero.

**Status: under evaluation.** It serves no production traffic until the owner
has deployed it, set `GCP_KIMODO_URL` on `three-ws-api` and read the
comparison in `docs/nvidia/evals/kimodo-motion-2026-12-08.md`. Even then it is
only a fallback: the API calls it only after the current engine
(`workers/model-text2motion`, MDM / MoMask) has failed a request, and its clip
must pass the same quality gates before anyone sees it.

## Files

| File | What it does |
|---|---|
| `main.py` | FastAPI service: `/infer`, `/tasks/:id`, `/health`, `/`. Shared-key auth, background model load, GCS upload. |
| `kimodo_sampler.py` | Loads Kimodo-SOMA-SEED-v1.1 from the mounted weights and samples SOMA joint positions with a fixed seed. |
| `soma_to_clip.py` | SOMA joint positions to the HumanML3D 22-joint topology, then the current worker's own decode into a three.js clip. |
| `motion_decode.py`, `smpl_to_clip.py`, `worker_security.py` | Vendored byte-identical from `workers/model-text2motion` (`npm run check:vendored`). |
| `kimodo_weights.py` | The pinned weight tree, its layout, and the cold-start proof (`verify_tree`) and page-cache warm. |
| `stage_weights.py` | Downloads the pinned tree from the Hugging Face Hub and checks every byte against the Hub's own digests. |
| `cloudbuild.weights.yaml` | Runs `stage_weights.py` on Cloud Build and syncs the tree into `gs://three-ws-model-weights-euw4/kimodo`. |
| `cloudbuild.yaml` | Tests, builds, pushes and deploys the service. |
| `test_*.py` | 58 tests: the skeleton map, the service contract, seeds, the duration limit, staging. |

## Contract

The same request, response and clip JSON as `workers/model-text2motion`, so
the API reaches it with no new shape.

```
POST /infer      Authorization: Bearer $API_KEY
  { prompt: str (3-1000), duration_seconds?: float = 4, fps?: int 8-60 = 30,
    seed?: int 0..2147483647, model?: str (ignored), job_id?: str }
  -> 202 { task_id, status: "queued" }
  -> 400 { detail: "duration_seconds 12 is over Kimodo's 10-second limit; request 10 seconds or less" }

GET /tasks/:id   Authorization: Bearer $API_KEY
  -> { task_id, status: queued|running|done|failed, model: "kimodo",
       result_url?, frames?, fps?, seed?, elapsed_ms?, load_wait_ms?, inference_ms?,
       instance: { request, uptime_ms, model_load_ms? }, error? }

GET /health -> { ok, model_loaded, status: loading|ready|failed, load_error, max_duration_seconds }
```

`result_url` is `https://storage.googleapis.com/three-ws-avatar-reconstructions/motion-clips/kimodo/<task>.json`,
a `THREE.AnimationClip.toJSON()` clip: Wolf3D bone names
(`Hips`, `Spine`, `LeftUpLeg`, `LeftForeArm`, ...), one `.quaternion` track per
bone plus `Hips.position`, `blendMode` 2500. The API's `libraryReadyClip`
(`api/_lib/motion-seed.js`) rebases it exactly as it does a current-engine clip.

Three things differ from the current worker, all deliberately:

- **Seeds are honored.** The same prompt, duration, fps and seed return the same
  clip (`kimodo.tools.seed_everything(seed, deterministic=True)`, TF32 off).
- **Every task reports its instance.** `instance.request` is 1 for an
  instance's first request, `uptime_ms` is the instance's age at submit, and
  `load_wait_ms` / `inference_ms` split `elapsed_ms` into waiting for the model
  and generating. The cold-start measurement rejects a sample that was not its
  instance's first request.
- **Ten seconds is a hard limit.** Kimodo is trained on clips of at most 10 s. A
  longer request is refused with a 400 that names the limit. It is never
  silently shortened.

## How a prompt becomes a clip

1. Kimodo samples `round(duration * 30)` frames at its native 30 fps: 100 DDIM
   steps, separated classifier-free guidance at [2, 2], its foot-skate
   post-processing on. These are kimodo's own `generate.py` defaults for a SOMA
   model.
2. The output is `posed_joints`: global positions for the 77-joint SOMA
   skeleton (`somaskel77`).
3. `soma_to_clip.py` picks the 22 SOMA joints that match the HumanML3D topology
   (`SOMA_TO_HUMANML3D`), resamples to the requested fps in position space, and
   solves each bone's local rotation from its rest direction in the HumanML3D
   T-pose (`T2M_RAW_OFFSETS`).
4. The rotations go through `smpl_to_clip.smpl_motion_to_clip`, the same code
   the current worker uses, so the clip's track names, rotation basis and root
   convention are identical.

Positions are converted rather than Kimodo's own joint rotations, because
SOMA's rest pose is not the HumanML3D T-pose and a rotation-space retarget would
carry the rest-pose difference into every frame. The tests prove the map on a
T-pose (identity rotations), an elbow bend (one 90 degree rotation at the
right joint), forward walking (root translation along +Z) and both the 30 and
77-joint SOMA skeletons.

## Weights

Pinned, staged once, read from a GCS FUSE mount. Nothing is downloaded at
request time (`HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`).

```
gs://three-ws-model-weights-euw4/kimodo/            mounted read-only at /weights/kimodo
  checkpoints/Kimodo-SOMA-SEED-v1.1/                nvidia/Kimodo-SOMA-SEED-v1.1 @ aae3af194322
  text-encoders/McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp/             @ 31474e395ada
  text-encoders/McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp-supervised/  @ baa8ebf04a1c
  text-encoders/meta-llama/Meta-Llama-3-8B-Instruct/                          @ 8afb486c1db2
  MANIFEST.json   every file's staged size and SHA-256, and the Hub digest it was proven against
  REVISION        written last; its presence marks the tree complete
```

About 17.4 GB in all, nearly all of it the bf16 Llama 3 8B the text encoder is
built on. The Hub's `original/` consolidated checkpoint (a 16 GB duplicate) is
skipped. The two LLM2Vec `adapter_config.json` files are rewritten at staging
time to name the mounted Llama 3 copy; nothing else is modified.

At every cold start the sampler checks `REVISION` against this code's pins and
every `MANIFEST.json` file against its size, then reads each large file once
sequentially (one thread per file) to fill the page cache before the model
loads. A drifted or partial tree is a loud load error and `/health` reports
`failed`.

The bucket is the europe-west4 regional copy, not `three-ws-model-weights`
(us-central1): a cross-region FUSE read failed `model-cosmos-reason`'s startup
probe on 2026-11-16, so each GPU service reads weights in its own region.

## Where it runs

`europe-west4`, one `nvidia-l4`, 8 vCPU / 32 GiB, `--min-instances=0
--max-instances=1`. That region has 8 L4s of Cloud Run quota and serves neither
the protected `model-trellis` lane (us-central1) nor `model-text2motion`
(us-east4 primary, us-central1 standby), so this service can never take their
GPUs. No keep-warm: the spend rule of 2026-11-25 keeps every evaluation lane at
minimum zero.

`--concurrency=4` with `MAX_CONCURRENT=1`: one generation at a time on the GPU,
while task polls still reach the one instance that holds the task record.

## Deploy (owner)

These are owner actions: an unattended session never submits a Cloud Build.

```bash
# 1. once: accept the Meta Llama 3 Community License on
#    https://huggingface.co/meta-llama/Meta-Llama-3-8B-Instruct with the Hugging
#    Face account whose token is in the `hf-token` secret (the repo is gated).

# 2. once: stage the weights (skips when REVISION already matches the pins)
TMPDIR=/home/user/.cache/gcloud-tmp gcloud builds submit \
  --config workers/model-kimodo/cloudbuild.weights.yaml \
  --project aerial-vehicle-466722-p5 workers/model-kimodo

# 3. once: the build service account cannot create registries
gcloud artifacts repositories create model-kimodo --repository-format=docker \
  --location=europe-west4 --project aerial-vehicle-466722-p5

# 4. build and deploy
TMPDIR=/home/user/.cache/gcloud-tmp gcloud builds submit \
  --config workers/model-kimodo/cloudbuild.yaml \
  --project aerial-vehicle-466722-p5 workers/model-kimodo
```

The image pins kimodo to commit `e1c219c99b4b94ba48be1fb6a1cbc64ecee4c954`
(`--build-arg KIMODO_COMMIT` in the Dockerfile). Kimodo's interactive extras
(viser, soma-x, gradio) are left out: nothing on the generation path imports
them.

## Verify

```bash
URL=$(gcloud run services describe model-kimodo --region europe-west4 \
  --project aerial-vehicle-466722-p5 --format='value(status.url)')
KEY=$(gcloud secrets versions access latest --secret avatar-reconstruction-key \
  --project aerial-vehicle-466722-p5)

curl -s "$URL/health"                     # status: ready once the weights are in
curl -s -X POST "$URL/infer" -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"prompt":"a person walks forward and waves","duration_seconds":4,"fps":30,"seed":42}'
curl -s "$URL/tasks/<task_id>" -H "authorization: Bearer $KEY"

# The 400:
curl -s -X POST "$URL/infer" -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"prompt":"a person walks forward","duration_seconds":12}'
```

## Measure (owner, after deploy)

```bash
set -a; . ./.env.local; set +a        # GCP_KIMODO_URL, GCP_TEXT2MOTION_URL, GCP_RECONSTRUCTION_KEY, NVIDIA_API_KEY
node scripts/nvidia-kimodo-eval.mjs latency     # 5 cold starts (the service is scaled to zero before each) and 30 warm requests
node scripts/nvidia-kimodo-eval.mjs compare --engines kimodo   # Kimodo's 40 clips, fixed seeds, blind judge
node scripts/nvidia-kimodo-eval.mjs rigs        # three fresh Kimodo clips on cz.glb and xbot.glb in headless Chromium
```

`compare` runs both engines when both URLs are set. While the current engine
cannot be reached, `--current gcs` reads its first clip of each prompt from
`gs://three-ws-avatar-reconstructions/motion-clips/mdm/` instead (already run:
see the eval). `rigs --clips a.json,b.json,c.json` plays any raw worker clips.
Every command writes `data/evals/kimodo/runs/` and rebuilds the tables in
`docs/nvidia/evals/kimodo-motion-2026-12-08.md`.

## API wiring

`api/_providers/gcp.js` reaches this service as mode `text2motion_kimodo`
when `GCP_KIMODO_URL` is set. `api/forge-motion.js` (with
`api/_lib/motion-fallback.js`) sends every request to the current engine first,
byte for byte as before, and takes Kimodo only after it failed: when the submit
fails, or when its job ends failed on a later poll. The poll case works from a
signed job id (`kf1-...`) that carries the request, so a poll cannot start a
Kimodo job nobody paid for; the charge moves to the Kimodo job exactly once
(`moveCharges` in `api/_lib/forge-charge-ledger.js`). Every Kimodo clip passes
the motion library's gate (`api/_lib/motion-quality.js`) on the clip as served,
plus the rest-basis check and an upright check (`upside_down`: the head never
rises above the feet), or the job fails and is refunded. With the variable unset none of this runs.
Proven by `tests/forge-motion-kimodo.test.js`. The library seeder
(`scripts/gcp/seed-motion.mjs`) never seeds a Kimodo clip.

```bash
gcloud run services update three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 \
  --update-env-vars GCP_KIMODO_URL=$URL
```

## Tests

```bash
cd workers/model-kimodo
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt httpx
.venv/bin/python -m unittest discover -p 'test_*.py'
```

No GPU, torch or weights: the sampler is replaced with one that returns real
SOMA joint positions, so the worker's conversion, serialization and upload code
runs end to end. Kimodo's diffusion itself is proven by the deployed smoke run
above.

## Licenses

Every component permits a hosted commercial service. Quoted from the files at
the pinned commits:

- **Code**, `nv-tlabs/kimodo`, Apache License 2.0, section 2: "each Contributor
  hereby grants to You a perpetual, worldwide, non-exclusive, no-charge,
  royalty-free, irrevocable copyright license to reproduce, prepare Derivative
  Works of, publicly display, publicly perform, sublicense, and distribute the
  Work and such Derivative Works in Source or Object form."
- **Weights**, `nvidia/Kimodo-SOMA-SEED-v1.1`, NVIDIA Open Model License:
  "Models are commercially usable. You are free to create and distribute
  Derivative Models. NVIDIA does not claim ownership to any outputs generated
  using the Models or Derivative Models." Section 1.1: "An output is not a
  Derivative Model." The generated clips are outputs. We do not redistribute
  the weights; if we ever did, section 3.1 requires the notice "Licensed by
  NVIDIA Corporation under the NVIDIA Open Model License".
- **Text encoder adapters**, `McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp`
  and `-mntp-supervised`: MIT (`license: mit` on both model cards).
- **Text encoder base**, `meta-llama/Meta-Llama-3-8B-Instruct`, Meta Llama 3
  Community License, section 1.b.i: "If you distribute or make available the
  Llama Materials (or any derivative works thereof), or a product or service
  that uses any of them, including another AI model, you shall (A) provide a
  copy of this Agreement with any such Llama Materials; and (B) prominently
  display "Built with Meta Llama 3" on a related website, user interface,
  blogpost, about page, or product documentation." Section 2 requires a
  separate license from Meta only above 700 million monthly active users.
  Section 1.b.iv binds us to the Acceptable Use Policy
  (https://llama.meta.com/llama3/use-policy).

Attribution, carried here and on any page that names this engine:

> Built with Meta Llama 3.
> Kimodo-SOMA-SEED-v1.1 licensed by NVIDIA Corporation under the NVIDIA Open Model License.

`Kimodo-SMPLX-RP-v1` is under NVIDIA's research-only R&D model license and is
never staged or served. The RP checkpoints (`Kimodo-SOMA-RP-v1.1`, `-v1.2`)
also carry the NVIDIA Open Model License as of 2026-12-08 and are trained on
more motion capture; work order 872 cleared only SOMA-SEED-v1.1, so they stay
out until evaluated on their own.
