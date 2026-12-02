# three-live worker (Scene Forge)

Cloud Run service that compiles, renders, simulates and exports three-live scene
scripts for [Scene Forge](../../docs/scene-forge.md). It wraps Google's
[`three-live-cli`](https://github.com/google/three-live) 1.5.1 (Apache-2.0), the
statically linked Linux release, pinned by version and sha256 in the
[Dockerfile](Dockerfile).

The API ([api/_lib/scene-forge/worker.js](../../api/_lib/scene-forge/worker.js))
is the only caller.

## Endpoints

Every POST needs `Authorization: Bearer $THREE_LIVE_WORKER_TOKEN`.

- `GET /health`: `{ ok, isolation, cli, tools, busy, queued, maxConcurrent }`. No auth.
- `POST /build` with `{ code, width?, height?, heroWidth?, heroHeight? }`. Validates
  the script first. When it is valid, one CLI session produces:
  - the quad contact sheet (front, top, right and iso, with grid and annotations)
  - a hero frame at the camera view: a clean render with grid and annotations
    off (the MCP render tool defaults both on), rendered 24 px taller and
    cropped so the CLI's fixed "CAMERA" viewport label is gone (`cropPngTop` in
    `png.js`). It is the gallery thumbnail and the share image.
  - GLB and USDZ exports
  - a play link (`/scene-forge/play#s=z:...`)
  
  An invalid script returns `{ ok: false, stage: 'validate', validation }` with
  the TL diagnostics, which the API's repair loop feeds back to the writer model.
- `POST /tool` with `{ name, arguments }`. Runs any of the ten `three_live_*` MCP
  tools except the gym pair: `validate`, `render`, `convert`, `sim`, `link`,
  `from_image`, `bake_textures` and `docs`. Output files come back inline as
  base64 in `files[]`.
- `POST /gym/reset` and `POST /gym/step`. Run closed-loop gym episodes. They are
  stateless: the response returns the episode `session` and the caller sends it
  back with the next step. The API stores sessions in Postgres.

## Isolation

Scene scripts are untrusted (model output or user input). Each CLI run gets:

1. **The CLI's own sandbox:** QuickJS with a 250k loop budget, mesh, vertex and
   texture quotas, and no `fetch`, `require`, `process`, `eval` or loaders
   (diagnostic TL105 on a runaway loop).
2. **Namespaces:** fresh network, PID, IPC, UTS and mount namespaces via
   [api/_lib/sandbox/exec-core.js](../../api/_lib/sandbox/exec-core.js), the same
   isolation the sandbox runner uses. The process drops to uid 65534 with no
   capabilities and `no-new-privs`.
3. **Kernel limits** via `prlimit`: wall clock, CPU, 1.5 GB address space, and
   output file size.
4. **A clean environment:** only `PATH`, `HOME`, `TMPDIR`, `LANG` and the stack
   size. The worker's own secrets never reach the child.
5. **Argument sanitizing:** `inputPath`, `outputPath`, `texturePackPath`,
   `aiEndpoint`, `aiImageEndpoint` and `base` are stripped from every call.
   Images are accepted only as `data:image/...` URIs (12 MB max). Sizes, frame
   counts, durations and tick counts are clamped.

Only `three_live_from_image` and `three_live_bake_textures` keep a network
interface. They need it to reach the three.ws AI proxy
(`/api/scene-forge/ai/*`), which they authenticate to with `THREE_LIVE_AI_KEY`.

The test suite proves each layer against the real binary: real compiles,
renders, exports and a gym episode, plus escape attempts covering `fetch`, host
runtime globals, `eval`, the environment canary and an infinite loop.

## Run and test locally

```bash
docker build -t three-live-worker:dev -f workers/three-live/Dockerfile .
docker run --rm --privileged three-live-worker:dev node --test 'workers/three-live/test/*.test.mjs'
docker run --rm --privileged -p 8787:8080 -e THREE_LIVE_WORKER_TOKEN=dev-token three-live-worker:dev
curl -s localhost:8787/health
```

Point a local API at it with `GCP_THREE_LIVE_URL=http://localhost:8787` and
`THREE_LIVE_WORKER_TOKEN=dev-token`.

## Environment

- `THREE_LIVE_WORKER_TOKEN` (required): shared bearer secret. The server refuses
  to start without it.
- `THREE_LIVE_CLI_BIN`: defaults to `/usr/local/bin/three-live-cli`.
- `MAX_CONCURRENT` / `MAX_QUEUE`: default 3 / 6. Past the queue, requests get `503 busy`.
- `JOB_TIMEOUT_S` / `AI_JOB_TIMEOUT_S`: default 90 / 280.
- `SCENE_FORGE_PLAY_BASE`: base URL for play links. Defaults to `https://three.ws/scene-forge/play`.
- `THREE_LIVE_AI_ENDPOINT`, `THREE_LIVE_AI_IMAGE_ENDPOINT`, `THREE_LIVE_AI_MODEL`,
  `THREE_LIVE_AI_IMAGE_MODEL`, `THREE_LIVE_AI_KEY`: the AI proxy used by
  `from_image` and `bake_textures`.

## Deploy

Deploys need owner approval. One-time setup creates the run account (no roles),
the two secrets, and the image repository, and lets the build account deploy
as the run account. The build account cannot create Artifact Registry
repositories itself, so the repository is created here by an owner. Store each
secret's value with Secret Manager. The API needs the same two values:
`THREE_LIVE_WORKER_TOKEN` to call the worker, and `SCENE_FORGE_AI_KEY` to
accept the worker's AI proxy calls, so the API's runtime account reads both.

```bash
P=aerial-vehicle-466722-p5
gcloud iam service-accounts create three-live-sandbox --project $P \
  --display-name "three-live worker (no roles)"
for S in three-live-worker-token three-live-ai-key; do
  openssl rand -hex 32 | gcloud secrets create $S --project $P --data-file=-
  for M in three-live-sandbox three-ws; do
    gcloud secrets add-iam-policy-binding $S --project $P \
      --member serviceAccount:$M@$P.iam.gserviceaccount.com \
      --role roles/secretmanager.secretAccessor
  done
done
gcloud artifacts repositories create three-live --project $P \
  --repository-format=docker --location=us-central1
gcloud iam service-accounts add-iam-policy-binding \
  three-live-sandbox@$P.iam.gserviceaccount.com --project $P \
  --member serviceAccount:three-ws-build@$P.iam.gserviceaccount.com \
  --role roles/iam.serviceAccountUser
```

Then point the API at the worker (config-only, keeps every other variable):

```bash
URL=$(gcloud run services describe three-live --project $P \
  --region us-central1 --format='value(status.url)')
gcloud run services update three-ws-api --project $P --region us-central1 \
  --update-env-vars GCP_THREE_LIVE_URL=$URL \
  --update-secrets THREE_LIVE_WORKER_TOKEN=three-live-worker-token:latest,SCENE_FORGE_AI_KEY=three-live-ai-key:latest
```

Build, test and deploy in one command (min-instances 0):

```bash
gcloud builds submit --config workers/three-live/cloudbuild.yaml \
  --region us-central1 --project aerial-vehicle-466722-p5 \
  --substitutions=SHORT_SHA=manual$(date +%s) .
```

To build and run the suite on Cloud Build without pushing or deploying, use
`workers/three-live/cloudbuild.verify.yaml`.
