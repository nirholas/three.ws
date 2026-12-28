# GCP model workers — the self-host generation lanes

three.ws runs open 3D models on our **own** Google Cloud Run GPU workers, against
the project's GCP credits. These self-host lanes are the resilient default for
`/api/forge`: every generation we can serve on our own hardware costs no vendor
money and carries no BYOK dependency. This runbook covers what is deployed, the
env that wires it in, how routing picks a lane, and how to (re)start a worker.

> **State since 2026-12-10:** the Google Cloud billing account closed and every
> worker below went with it (production now runs on Oracle, see
> [oracle-production.md](./oracle-production.md)). The self-host lanes stay out of
> routing until the workers run on a GPU host again. Until then the hosted
> lanes carry the load: free Hugging Face Spaces first, NVIDIA for text prompts
> after it (see [forge.md](../forge.md)). The deploy and restart commands here
> need a funded project first.

> Scope: routing + operations for the **forge** generation lanes. The avatar
> reconstruction pipeline (controller + the `model-rig` auto-rigger) is documented in
> `workers/deploy/README.md`; only its shared bearer secret overlaps here.

---

## The workers

Each model runs as its own Cloud Run service (NVIDIA L4 GPU, `us-central1`),
built and deployed from `workers/<dir>/cloudbuild.yaml`. They all speak the same
task shape — `POST /<endpoint> → { task_id }`, `GET /tasks/:id → { status,
result_* }` — and authenticate with one shared bearer secret.

| Lane (`backend` id) | Worker dir            | Cloud Run service  | Path served | What it does |
|---------------------|-----------------------|--------------------|-------------|--------------|
| `trellis2`          | `workers/model-trellis2` | `model-trellis2` | `image`  | Named first in the image fallback list, but not serving: `MODEL_TRELLIS2_URL` is unset on `three-ws-api`, so the lane is skipped and `trellis_selfhost` serves photos (0 trellis2 jobs in the 7 days to 2026-11-26). On the 32 GiB L4 shape it serves at most `512`; see [trellis2-lane-decision.md](./trellis2-lane-decision.md) before setting the URL. TRELLIS.2 (MIT): PBR GLB with alpha, `resolution` 512/1024/1536, meshopt packed. Weights staged by `workers/model-trellis2/stage_weights.sh`. The pixal3d and trellis2 stagers abort on an empty repo file listing instead of reporting success after staging nothing (`test_stage_weights.py` in each worker). |
| `trellis_selfhost`  | `workers/model-trellis`  | `model-trellis`  | `image`  | Native single-hop image→3D (Microsoft TRELLIS). Accepts user photos and the FLUX-synthesized view for text prompts. Textured GLB. |
| `hunyuan3d`         | `workers/model-hunyuan3d`| `model-hunyuan3d`| `image`  | High-poly image-conditioned reconstruction (Tencent Hunyuan3D). Poly-budget aware. |
| `modly`             | `workers/modly`          | `model-modly`    | `image`  | TripoSG through Modly's headless backend (MIT). Single photo to untextured GLB, repaired and decimated to the tier's face budget. Weights staged by `workers/modly/stage_weights.sh`. |
| `modly_hunyuan`     | `workers/modly`          | `model-modly`    | `image`  | Hunyuan3D 2 Mini Turbo on the same worker. Untextured. A Tencent lane: never routed to a restricted or unknown territory (`api/_lib/forge-territory.js`); `GET /api/forge?territory` reports which engines the caller's region excludes so the composer can disable them. The visitor's territory is carried through the API's own self-calls as a signed two-hour `x-forge-territory` relay (HMAC under `JWT_SECRET`), so the gate holds on follow-up calls. Behind the Cloudflare Tunnel (`GEO_EDGE=cloudflare`, set by `deploy/oracle/up.sh`) the country comes from `cf-ipcountry` and nothing else. Behind the Google load balancer, with the optional `EDGE_PROOF_SECRET` set, geo headers count only beside the load balancer's `X-Edge-Proof` header (setup in `gcp-production.md`). |
| `triposg`           | `workers/model-triposg`  | `model-triposg`  | `sketch` | Sketch→3D (TripoSG-scribble): a drawing + a prompt naming it → untextured geometry. |
| `pixal3d`           | `workers/model-pixal3d`  | `model-pixal3d`  | `image`  | Opt-in "Match my photo" lane: 1 to 4 labeled photos fused pixel-aligned into one PBR GLB (TencentARC Pixal3D on the TRELLIS.2 backbone). Weights staged by `workers/model-pixal3d/stage_weights.sh`. |
| `anigen`            | `workers/model-anigen`   | `model-anigen`   | `image`  | Opt-in pre-rigged lane: mesh, skeleton and skin weights in one pass from one photo (VAST-AI-Research AniGen). |
| `partcrafter`       | `workers/model-partcrafter` | `model-partcrafter` | `image` | Opt-in editable-parts lane: one photo decoded into N individually named part meshes (PartCrafter). |

`pixal3d`, `anigen` and `partcrafter` are opt-in only: never a named free default or a
failover target, so a plain request never lands on them and a caller asks for them
explicitly. All three are scale-to-zero and sit in the keepwarm registry unwarmed by default.

All of these lanes are `provider: 'gcp'`, `free: true`. `model-trellis` pins one
always-warm instance and bursts to three under load (`_MIN_INSTANCES: "1"`,
`_MAX_INSTANCES: "3"`): a cold FUSE-mounted weight load can stall for many
minutes, and the GCP credit budget covers the standing GPU-hour.
`model-hunyuan3d` ran at min 1 until it was set to `--min-instances=0` on
2026-07-26 to free the shared us-central1 L4 pool, and its cloudbuild now
defaults to min 0, max 1 (3 L4s granted; see the `gpu-quota-starved` signature in
`docs/ops/production-log-triage.md`); `model-triposg` scales to zero. `model-trellis`'s liveness probe is
`periodSeconds=120,timeoutSeconds=90,failureThreshold=5` because xatlas holds the
GIL and can freeze `/health` for minutes mid-job (142 s on 2026-11-05, which
killed the instance under the old 10 s x 3 probe). A
**cold start** on a scale-to-zero worker pays a one-time model-load before the
job runs. We surface that honestly (see *Cold start*), never as a fake timer,
and the `gpu-keepwarm` cron (`api/cron/gpu-keepwarm.js`, every 10 min during
peak hours via Cloud Scheduler) holds allowlisted scale-to-zero lanes resident
where warming them does not contend for that L4 pool (`FORGE_KEEPWARM_LANES`
overrides the set without a deploy). A lane id in that override that matches no
known lane comes back in the tick's `unknown_lanes` and drops its `ok` to false,
so a typo in the env var fails visibly instead of quietly warming nothing.

Every routed lane that scales to zero must appear in that registry even when it
is not warmed by default, because the registry is what the override can reach: a
lane missing from it is unwarmable at any quota, and its absence is invisible
(the tick's `skipped_for_quota` simply lists one fewer deferred lane and still
reads healthy). `model-hunyuan3d` sat outside it that way despite carrying the
fleet's longest spin-up. `tests/cron-forge-lane-guards.test.js` now pins the
registry against `BACKENDS`: every `provider: 'gcp'` lane with a
`coldStartSeconds` budget must be listed, under the same URL env var the router
itself resolves that worker from, so a typo'd `urlEnv` (which would report
`unconfigured` forever without ever throwing) fails the suite instead.

`us-east4` has its own grant of 3 L4s and the same arithmetic applies there. It
runs standbys of `model-trellis` (pinned at min 1), `model-hunyuan3d`,
`model-triposr`, and `model-text2motion`, which is that region's production lane
(`GCP_TEXT2MOTION_URL`, max 2) and the only one of the four carrying user
traffic. The `model-triposr` standby was pinned at min 1 until 2026-08-11, which
left text2motion a single slot to burst into; it now scales to zero, as does the
`model-triposr-warm` Cloud Scheduler probe in `us-central1` (paused the same
day, since each 10-minute ping cold-booted an L4 for a lane with no traffic).
Re-pinning either one is a quota decision: name the lane giving up the slot.

In-world forge submits (`POST /api/forge` with a `world` id from /play) are also held to
a per-player cooldown (one per 20 s) and a per-world admission cap (4 per 90 s), both
constants in `api/_lib/rate-limit.js` (`FORGE_WORLD_*`), answering 429 with `scope`
(`player` or `world`) and `retry_after`; a malformed `world` is a 400 `invalid_world`
(`api/_lib/forge-world-limits.js`). This bounds how many generations a crowded world
can queue onto the shared L4 pool.

Wire shapes: `model-trellis` and `model-hunyuan3d` both speak the standard task
shape (`POST /infer` → `{ task_id }`, `GET /tasks/:id` → `result_gcs_url`);
the gcp provider drives them with modes `trellis` and `hunyuan` respectively.
The Hunyuan worker also aliases `/reconstruct` + `/jobs/:id` (returning
`glb_url`) for callers still on the avatar-controller contract; new code should
use the `hunyuan` mode.

The `remesh`, `stylize`, `texture`, `rembg`, `segment` workers back
post-generation tools (Game-Ready export, retexture, etc.), not the primary
generation lanes; they follow the same task shape and bearer secret.

---

## Forge fleet truth (measured 2026-12-08)

What the code calls, what production is configured with, and what the page
offers, side by side. Measured on 2026-12-08 against production commit
`0759dcbb3` (built 2026-12-08T05:29Z) from public endpoints only, because
`gcloud` needed a fresh login: `GET /api/forge?health=1`, `GET /api/forge?catalog=1`,
`GET /api/nvidia/stats` (7 days) and one `GET /health` per CPU-only editing
service. No GPU worker was woken, nothing was deployed, no config was changed.
Re-measure with the same three URLs, then `npm run workers:fleet -- --markdown`
(needs `gcloud auth login`) for the Cloud Run side, which
[workers-fleet.md](./workers-fleet.md) last captured on 2026-11-13.

The shared key `GCP_RECONSTRUCTION_KEY` is present on `three-ws-api` (the OpenUSD
export, which needs it, reports available, and `trellis_selfhost`, which
requires it, serves). What is missing is every editing-worker URL: the
2026-12-07 project move dropped them, and only `GCP_USD_EXPORT_URL` was put back
(2026-12-08, revision `three-ws-api-00583-4w7`).

Shape is the repo default in each worker's `cloudbuild.yaml` (GPU, vCPU, memory,
minimum instances); the live floor can differ and needs `gcloud` to read.

| Worker dir | Cloud Run service | Shape (repo default) | Env var on `three-ws-api` | Features that call it | Production on 2026-12-08 |
|---|---|---|---|---|---|
| `workers/model-trellis` | `model-trellis` | L4, 8 vCPU, 32 GiB, min 2 | `MODEL_TRELLIS_URL` | Photo and text to 3D (`trellis_selfhost`) | Serving and **protected**: 2112 done, 12 failed in 7 days (99.4%) |
| NVIDIA NVCF (not a worker) | none | hosted | `NVIDIA_API_KEY` | Free text and photo to 3D (`trellis_nvcf`) | Serving and **protected**: 382 done, 58 failed (86.8%) |
| `workers/model-trellis2` | `model-trellis2` | L4, 8 vCPU, 32 GiB, min 0 | `MODEL_TRELLIS2_URL` | `trellis2` photo lane | Unset, lane skipped, 0 jobs |
| `workers/model-hunyuan3d` | `model-hunyuan3d` | L4, 8 vCPU, 32 GiB, min 0 | `GCP_HUNYUAN3D_URL` | `hunyuan3d` lane | Unset, 0 jobs |
| `workers/modly` | `model-modly` | L4, 8 vCPU, 32 GiB, min 0 | `MODEL_MODLY_URL` | `modly`, `modly_hunyuan` lanes | Unset |
| `workers/model-pixal3d` | `model-pixal3d` | L4, 8 vCPU, 32 GiB, min 0 | `MODEL_PIXAL3D_URL` | "Match my photo" lane | Unset, 0 jobs |
| `workers/model-anigen` | `model-anigen` | L4, 8 vCPU, 32 GiB, min 0 | `MODEL_ANIGEN_URL` | Pre-rigged photo lane | Unset |
| `workers/model-partcrafter` | `model-partcrafter` | L4, 4 vCPU, 16 GiB, min 0 | `MODEL_PARTCRAFTER_URL` | Editable-parts photo lane | Unset |
| `workers/model-triposg` | `model-triposg` | L4, 8 vCPU, 32 GiB, min 0 | `GCP_TRIPOSG_URL` | Sketch to 3D, last-resort photo rung | Unset now; 12 done, 2 failed in 7 days, none in the last 24 hours |
| `workers/remesh` | `remesh-service` | CPU, 8 vCPU, 16 GiB, min 1 | `GCP_REMESH_URL` | Optimize Quad and Low-poly, non-GLB formats, FBX and 3MF downloads, Game-ready, `/remesh` convert, Forge workflows | Unset; `/health` gave no answer in 25 s |
| `workers/model-lato2` | `model-lato2` | L4, 8 vCPU, 24 GiB, min 0 | `MODEL_LATO2_URL` | Game-ready "Artist mesh" | Unset |
| `workers/stylize` | `stylize-service` | CPU, 8 vCPU, 16 GiB, min 1 | `GCP_STYLIZE_URL` | Stylize panel, Refine, Forge workflows | Unset; worker healthy (`/health` 200 in 16.8 s) |
| `workers/segment` | `segment-service` | CPU, 8 vCPU, 16 GiB, min 1 | `GCP_SEGMENT_URL` | Split into parts panel, `/segment` | Unset; worker healthy (`/health` 200 in 14.1 s) |
| `workers/rembg` | `rembg-service` | CPU, 4 vCPU, 16 GiB, min 1 | `GCP_REMBG_URL` | Background removal (workbench, Dad) | Unset; `/health` gave no answer in 25 s |
| `workers/rig` | `model-rig` | L4, 4 vCPU, 16 GiB, min 1 | `GCP_UNIRIG_URL` (or the Replicate rerig lane: `REPLICATE_API_TOKEN` plus `REPLICATE_RERIG_MODEL`) | Rig for animation, `/rig`, Game-ready rig | Both unset; not probed (GPU) |
| `workers/rig-nonhuman` | `model-rig-nonhuman` | L4, 4 vCPU, 16 GiB, min 0 | `RIG_NONHUMAN_URL` on `model-rig`, not on the API | Non-humanoid rigs, called only by `model-rig` | Unreachable while `model-rig` is |
| `workers/texture` | `texture-service` | L4, 8 vCPU, 32 GiB, min 0 | `GCP_TEXTURE_URL` | Magic Brush, Retexture, Tile | Unset |
| `workers/texture-ultratex` | `texture-ultratex-service` | L4, 8 vCPU, 32 GiB, min 0 | `GCP_TEXTURE_ULTRATEX_URL` | UltraTex retexture | Unset |
| `workers/model-text2motion` | `model-text2motion` | L4, 4 vCPU, 16 GiB, min 0 | `GCP_TEXT2MOTION_URL` | Text to motion (viewer, `/pose`) | Unset |
| `workers/model-holopart` | `model-holopart` | L4, 4 vCPU, 16 GiB, min 0 | `MODEL_HOLOPART_URL` | Restyle "Regenerate part", `/segment` complete parts | Unset |
| `workers/model-sam3d-objects` | `model-sam3d-objects` | GPU (`_GPU_TYPE`), min 0 | `MODEL_SAM3D_URL` | Scene objects from a photo | Unset |
| `workers/model-triposplat` | `model-triposplat` | L4, 4 vCPU, 16 GiB, min 0 | `MODEL_TRIPOSPLAT_URL` | Splat generation | Unset |
| `workers/usd-export` | `usd-export-service` | CPU, 8 vCPU, 16 GiB, min 0 | `GCP_USD_EXPORT_URL` | OpenUSD export | **Set** and serving (`/health` 200 in 14.1 s, catalog `usd_export` available) |
| `workers/model-triposr` | `model-triposr` | L4, 4 vCPU, 16 GiB, min 0 | none | None: no API mode reads it | Deployed (2026-11-13 snapshot), never called |
| `workers/agent-forge` | none (operator CLI) | none | none | Headless Live Avatar Forge caster | Not a service |

### Mismatches found on 2026-12-08

1. **Every editing worker URL is missing in production.** The catalog reported
   all twelve editing tools unavailable except `usd_export`, but `/forge` still
   offered Rig, Stylize, Split into parts (panel and `/segment` link), Quad and
   Low-poly optimize with every file format, and the FBX and 3MF downloads; each
   failed with 501/503 after the click. Fixed in code: each now reads the
   catalog `tools` map and hides what cannot run (`tests/forge-tool-offers.test.js`).
   The Artist mesh, Magic Brush and Regenerate part were already gated.
2. **The catalog said auto-rig was unavailable when the Replicate rerig lane
   could serve it.** The rig handler falls back to Replicate when the GCP worker
   is unset; the catalog did not. Fixed (`tests/api/forge-tool-availability.test.js`).
3. **Seven generation lanes are configured in code and unset in production**:
   `trellis2`, `hunyuan3d`, `modly`, `modly_hunyuan`, `pixal3d`, `anigen`,
   `partcrafter`, plus `triposg`. Routing skips them honestly and the catalog
   reports them `configured: false`; nothing is offered that cannot run. Turning
   any of them on is an owner decision (GPU quota and cost); `trellis2` has its own
   decision record in [trellis2-lane-decision.md](./trellis2-lane-decision.md).
4. **Restoring the URLs is one owner command** once `gcloud auth login` is done:
   read each URL with `gcloud run services describe <service> --region us-central1
   --project aerial-vehicle-466722-p5 --format='value(status.url)'` and set them
   with `gcloud run services update three-ws-api --region us-central1 --project
   aerial-vehicle-466722-p5 --update-env-vars GCP_REMESH_URL=...,GCP_STYLIZE_URL=...`
   (never `--set-env-vars`, which replaces the whole set). The exact list is in
   `prompts/finish/_context/production-100-OWNER-ACTIONS.md` (row for order 183).

### Deployed but never called (owner decision on cost)

- **`model-triposr`**: deployed (L4, min 0 by repo default), and no API mode,
  lane or page reads a TripoSR worker URL; the only TripoSR in the code is the
  Hugging Face Space rung in `api/_providers/huggingface.js`. At min 0 it costs
  only image storage and any stray wake; delete the service or wire a lane.
- **Editing services with a warm floor that production cannot reach**: by repo
  default `remesh-service`, `segment-service`, `stylize-service` and
  `rembg-service` (CPU) and `model-rig` (one L4 GPU, the costly one) keep one
  instance warm. While their URLs are unset on `three-ws-api` that floor serves
  nothing. The 14 to 17 second `/health` answers from segment and stylize read as
  cold starts, so their live floor may already be 0; confirm with
  `gcloud run services describe <service> --format='value(spec.template.metadata.annotations)'`.
  Either restore the URLs (mismatch 4) or lower the floors; this order changes
  neither.
- **`model-rig-nonhuman`**: called only by `model-rig`, so it is idle while
  `model-rig` is unreachable. Min 0, so no idle GPU cost.

### Health routes and READMEs (checked 2026-12-08)

Every Forge worker's `GET /health` reads state that is already loaded (flags,
`torch.cuda.is_available()`, a lock-free counter) and none loads a model, so a
platform probe never pays a cold load. `workers/agent-forge` is a CLI with no
route. Every Forge worker README states what it serves, its GPU and memory, its
cold start and how it deploys. `npm run check:vendored` passes (105 vendored
copies across 69 workers).

---

## Environment

A self-host lane is **configured** only when its worker URL **and** the shared
key are present; a deployment missing either degrades cleanly — the lane drops
out of routing and the catalog reports it `configured: false`. Nothing is ever
faked.

| Env var                 | Used by                | Notes |
|-------------------------|------------------------|-------|
| `MODEL_TRELLIS2_URL`    | `trellis2`             | Cloud Run URL of `model-trellis2`. Unset means the lane is skipped (the production state). Setting it makes `trellis2` the first choice for every photo, so read [trellis2-lane-decision.md](./trellis2-lane-decision.md) first. |
| `MODEL_TRELLIS_URL`     | `trellis_selfhost`     | Cloud Run URL of `model-trellis`. |
| `GCP_HUNYUAN3D_URL`     | `hunyuan3d`            | Cloud Run URL of `model-hunyuan3d`. **Not** `GCP_RECONSTRUCTION_URL` — that is the avatar face pipeline, which rejects non-face images. |
| `MODEL_MODLY_URL`       | `modly`, `modly_hunyuan` | Cloud Run URL of `model-modly`. Unset means both Modly lanes are skipped. |
| `MODEL_PIXAL3D_URL`     | `pixal3d`              | Cloud Run URL of `model-pixal3d`. Unset means the lane is skipped. |
| `MODEL_ANIGEN_URL`      | `anigen`               | Cloud Run URL of `model-anigen`. |
| `MODEL_PARTCRAFTER_URL` | `partcrafter`          | Cloud Run URL of `model-partcrafter`. |
| `GCP_TRIPOSG_URL`       | `sketch`, `triposg`    | Cloud Run URL of `model-triposg`. Serves the sketch lane and the last-resort, untextured photo rung of the poll-time failover. |
| `GCP_UNIRIG_URL`        | auto-rig (`rerig`)     | Cloud Run URL of `model-rig` (the env name predates the engine swap that retired the old `unirig` service). Without it the rig handler falls back to the Replicate rerig lane (`REPLICATE_API_TOKEN` plus `REPLICATE_RERIG_MODEL`), and with neither the catalog reports `rig` unavailable and `/forge` does not offer the button. A direct `POST /api/forge?action=rig` (and the gpt-forge rig tool) then answers `501 rig_unconfigured` with `retryable: false`, not the `503` that text-to-3D uses for a missing lane. The provider speaks the worker's native schema (`mesh_gcs_url` in, `rigged_gcs_url` out) when this is set. |
| `GCP_RECONSTRUCTION_KEY`| all of the above       | Shared bearer secret every worker checks (`avatar-reconstruction-key` in Secret Manager; `model-rig`'s `API_KEY` references the same secret). |
| `GCP_REMESH_URL`        | Game-Ready export      | `model`/`remesh` worker (post-gen). |
| `MODEL_LATO2_URL`       | Game-Ready "Artist mesh" | Cloud Run URL of `model-lato2` (LATO.2, MIT). Optional: unset means the Artist mesh topology quietly delivers QuadriFlow output. Deploy: run `workers/model-lato2/stage_weights.sh`, then `gcloud builds submit --config workers/model-lato2/cloudbuild.yaml`. |
| `MODEL_FLORENCE2_URL`   | creation descriptions (post-gen) | Cloud Run URL of `model-florence2` (Florence-2, MIT): captions, tags and alt text from each creation's poster, run by `/api/cron/creation-describe`. Not a generation lane. Unset means the cron reports `worker_unconfigured` and creations stay queued. See `docs/creation-descriptions.md`. |
| `FORGE_PREFER_FREE`     | routing (optional)     | Defaults on. Set `false` only to restore the paid-default ordering once the paid account is funded. |
| `FORGE_PAID_FIRST`      | routing (optional)     | Off by default. Set `true` to use the prepaid Replicate account first on the image path at every tier. When it runs out of credit the free lanes take over by themselves, and a top-up brings it back on the next health probe. Our own seed and smoke jobs stay on the free lanes. People keep the free hourly allowance; past `FORGE_PAID_DAILY_CAP` (per person, default 60) or `FORGE_PAID_GLOBAL_HOURLY` (everyone, default 600) requests go to a free lane. A model costs about $0.043 (TRELLIS about $0.04, plus $0.003 for a text prompt's reference image), so 600 an hour is about $26 an hour: the daily limit that protects a prepaid balance is `SPEND_REPLICATE_DAILY_USD` (default 2, about 46 models). For a $50 balance, 10 a day buys about 230 models and lasts five days. |

The URL each worker registers on the `three-ws-api` Cloud Run service env is
printed at the end of `workers/deploy/deploy-all.sh`, or read it from
`gcloud run services describe <service> --region us-central1 --format='value(status.url)'`.

Secrets never appear in logs or the public catalog.

---

## How routing picks a lane

Routing is health-aware and free-first. For a request with no explicitly chosen
backend, `/api/forge` builds the ordered list of free lanes that can serve the
`(path, tier, userImages)` request (`freeLaneCandidates` in
`api/_lib/forge-tiers.js`), then picks with a cached liveness snapshot
(`api/_lib/forge-lane-health.js`):

1. **Healthy self-host first.** The first lane the liveness probe confirms `ok`,
   and our own GPU workers lead the ordering — so a healthy `trellis_selfhost`
   (then `hunyuan3d`) wins before any external free lane.
2. **Then another healthy free lane.** NVIDIA NIM (native text→3D, draft/standard)
   or HuggingFace Spaces (photos + high tier) when no self-host lane is healthy.
3. **Only then the paid default.** The standing Replicate TRELLIS lane is the
   last resort, used solely when **every** free lane is confirmed down or none is
   configured, and skipped for 5 minutes after its account refuses for lack of
   credit (`api/_lib/forge-capacity.js`). BYOK vendors (Meshy/Tripo/Rodin) are never auto-selected: they
   stay explicitly selectable in the catalog.

Liveness combines two signals, both fail-open (missing telemetry never blocks a
lane — an unknown lane is treated as usable):

- A recent submit failure records a short **cooldown** in the shared cache, so
  every instance skips a just-failed lane until it expires.
- A cheap **authenticated GET** against the worker root (Cloud Run answers
  `<500` once routable). Round-trip latency doubles as a warmth signal.

The snapshot is cached per instance (~20s), so a burst of generations shares one
probe and the hot path usually pays no probe latency.

### Submit-time failover

Health routing skips a lane known-bad *before* submit. As a safety net, if the
chosen self-host worker still errors or times out at submit (cold, restarting,
throttled), the handler cools that lane and transparently retries the next
configured lane for the path — `trellis_selfhost` → `hunyuan3d` → HuggingFace →
paid Replicate — before surfacing any error. The `sketch` path has a single lane,
so when TripoSG is down or not deployed the drawing is built as a picture: the
self-host image lanes first, then HuggingFace, then paid Replicate, with
`failover_note` in the response. If none takes it, the answer is a designed,
retryable `503`, or `501 backend_unconfigured` where no sketch worker exists. When
the only lane left is one the caller's region may not use, the answer is
`403 no_engine_in_region` (`retryable: false`).
Every response reports the `backend` that actually served it, so a failover is
never silent.

### Poll-time failover

A worker can also accept a task and then fail it asynchronously — the failure
only surfaces on a later `GET /api/forge?job=<id>` poll. That poll
(`api/_lib/forge-failover.js`) cools the failed lane, recovers the original
inputs from the creation row (prompt + reference image), resubmits to the next
configured async lane (`trellis_selfhost` → `hunyuan3d` → paid Replicate, up to
3 backups per job), and binds old-handle → new-handle in Redis. The client
keeps polling the same id and sees `status: "running"` with the new `backend`
plus `failover_from` — the failure never reaches the user. When no automatic
lane remains, the terminal `failed` response names the still-configured lanes
in `retry_backends` so the forge UI offers one-click engine switches (and hops
to the first one automatically). HuggingFace can't be driven from a poll (its
provider blocks through the generation), so it appears only in the
suggestions, served by the client's fresh resubmit. Without Redis the
successor chain disables cleanly and only the suggestion layer applies.

### Cold start

When the liveness probe reaches a self-host worker but it answers slowly (a
scale-to-zero container spinning up), the response carries `cold_start: true` and
the `eta_seconds` is widened by that worker's cold-start budget
(`coldStartSeconds` in the registry). This only widens the **estimate** — actual
progress still comes from real polling of `GET /api/forge?job=<id>`.

---

## The realism pipeline (text→3D)

Everything below runs on GCP credits; no third-party API is involved.

1. **Prompt direction.** The Granite art-director pass runs by default on text
   prompts (`director: false` opts out): it rewrites the raw prompt into a
   single-subject spec with photoreal-by-default material cues
   (`api/_lib/forge-director-prompts.js`). Fail-soft: a dead LLM lane keeps
   the raw prompt.
2. **Reference image.** `textToImage()` leads with the Vertex Gemini image
   model (`gemini-3.1-flash-image`, with the retired `gemini-2.5-flash-image`
   tried only on a model-not-found answer; both ids live in
   `api/_lib/image-model.js`) when `GOOGLE_CLOUD_PROJECT` is set,
   materially more photoreal than 4-step distilled FLUX. `VERTEX_IMAGEN_FIRST=0`
   restores the legacy NIM-first order. `enhanceFluxPrompt()` appends realism +
   isolation cues unless the caller named an art style or composition.
3. **Turnaround views.** For the fusing self-host TRELLIS lane at standard/high
   tier, `synthesizeTurnaroundViews()` rotates the reference into side + back
   views via the Vertex Gemini edit lane (identity-preserving instructions).
   Without Vertex, Grok paints them only for an account with its own saved xAI key
   (or an internal account on the platform key); other jobs keep one view.
   Best-effort: a failed view means fewer views, never a failed job.
4. **Multi-view fusion.** `workers/model-trellis` fuses all supplied views of
   one subject (`TrellisImageTo3DPipeline.run_multi_image`) so unseen sides
   stop being hallucinated. Single view uses the plain `run()` path.
5. **Per-tier sampler/export budgets.** `SELFHOST_TRELLIS_QUALITY`
   (`api/_lib/forge-tiers.js`) scales diffusion steps, kept geometry and baked
   texture size per tier (draft 12 steps/1K, standard 35/2K, high 50/4K;
   texture sizes must be powers of two or the nvdiffrast bake hard-fails); the
   worker clamps every knob server-side (`_clamped_quality`, defaults 40 steps
   / 4K texture / 0.75 simplify). The Hunyuan3D worker maps `tier` +
   `target_polycount` to its own generation budgets.

---

## Health & cost observability

- **Live health:** `GET /api/forge?health` probes every lane (auth/quota gates,
  zero vendor spend), the limiter store, and recent real generation outcomes.
- **Free-vs-paid serve counts:** the same payload's `metrics.by_cost` reports how
  many generations were served `free` (our GPU workers + free external lanes) vs
  `paid` (Replicate platform credits / BYOK), plus `metrics.free_share`. This is
  the headline number proving the vendor-cost reduction. Counters are the rolling
  buckets in `api/_lib/forge-events.js`; they need Redis (omitted otherwise).
- **Waiting-line places:** a place given in the image-step waiting line is not a failure. `GET /api/nvidia/stats` reports it as `queued_places` in `end_to_end`, and a place left without a turn (Cancel, or the page stopped checking in) counts as a failure at the reference step.
- **Structured logs:** every terminal generation logs one `evt:"forge_gen"` JSON
  line with `backend`, so a log drain can compute the same split with no Redis.

---

## (Re)starting a GPU worker

The workers scale to zero; they do not need a manual "start" for normal traffic —
the first request wakes a container (cold start). You restart/redeploy when
shipping a new image or recovering a wedged service.

**Redeploy a single worker** (Cloud Build builds the image and deploys the
service in one step):

```bash
gcloud builds submit --config workers/model-trellis/cloudbuild.yaml . \
  --region us-central1 --project aerial-vehicle-466722-p5 \
  --substitutions=SHORT_SHA=manual$(date +%s)
# swap in workers/model-hunyuan3d/… or workers/model-triposg/… as needed
```

`SHORT_SHA` is only populated for trigger-driven builds. A manual submit must
pass it, because these configs tag and deploy `.../server:$SHORT_SHA`, and an
empty tag fails the deploy step after the whole image has already built.

**Provision/redeploy the whole pipeline** (idempotent; prints the URLs to set on
the `three-ws-api` Cloud Run service env):

```bash
PROJECT_ID=<gcp-project> SERVICES="hunyuan3d trellis triposg rig" \
  workers/deploy/deploy-all.sh
```

**Force a fresh revision / clear a wedged container** without a code change:

```bash
gcloud run services update model-trellis --region us-central1 \
  --update-env-vars OPS_BUMP="$(git rev-parse --short HEAD)"
```

**Keep a worker warm** (eliminates cold starts at a standing GPU cost — use only
under sustained load):

```bash
gcloud run services update model-trellis --region us-central1 --min-instances 1
```

**Verify a worker is live** (same check the router's liveness probe makes):

```bash
curl -sS -o /dev/null -w '%{http_code}\n' \
  -H "authorization: Bearer $GCP_RECONSTRUCTION_KEY" "$MODEL_TRELLIS_URL"
# any <500 means up and routable
```

> Note: GPU-backed Cloud Run requires L4 quota in the region (`us-central1`).
> Quota approval can take hours — request it before a first deploy. The shared
> A100 workbench used for experiments is separate from these serving workers and
> may be stopped without affecting them.

Fleet-wide deployed state, ship commands and build-only verify configs for every worker (not just the forge lanes): [workers-fleet.md](./workers-fleet.md), refreshed with `npm run workers:fleet -- --markdown`.
