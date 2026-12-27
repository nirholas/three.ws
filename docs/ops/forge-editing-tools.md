# Forge editing tools: where each one runs and how to bring it back

The Forge's editing tools (everything that works on a model after it is made)
each need a worker. `GET /api/forge?catalog=1` reports them in its `tools` map,
one `{ label, available }` per tool, and every page hides or disables a tool
whose flag is `false` (`src/forge-tool-availability.js`). This page says why a
tool is off and the one command that turns it on.

## How `available` is decided

`api/_lib/forge-tool-availability.js` applies the same gate the tool's own
endpoint applies before it dispatches:

1. **Configured.** The worker's URL variable is set, and there is a key to call
   it with: the worker's own `<URL variable>` with `_KEY` in place of `_URL`
   (for example `GCP_REMESH_KEY`), else the fleet's shared
   `GCP_RECONSTRUCTION_KEY` (`workerKeyEnvForMode` in `api/_providers/gcp.js`).
   OpenUSD export reads `GCP_USD_EXPORT_URL` and `USD_EXPORT_KEY`; Grok image
   editing reads the xAI key.
2. **Running**, for a worker on the site's own Docker network (an `http://`
   URL such as `http://forge-remesh:8080`): its `/health` answered within the
   last 30 seconds (15 seconds after a failure). Such a worker is always on, so
   asking costs nothing. An `https://` worker (Cloud Run and other
   scale-to-zero hosts) is never probed, so the catalog never wakes a GPU.

When a tool is off, its endpoint answers 503 with
`{ error: "unconfigured", code: "tool_unavailable", tool, message, fix }`
(`toolUnavailableBody`): `message` is for the person using it (the Forge pages
show their "Not available on this site right now" panel), `fix` is the
operator's command. MCP tools that call these endpoints pass both through.

## The 13 tools (state on 2026-12-27)

The Google Cloud billing account closed on 2026-12-10 and took every Cloud Run
worker and the GCS result bucket with it. The worker URLs were carried into the
Oracle server's environment, the shared key was not, so every Cloud Run tool
read as unconfigured. That was accurate: those URLs point at services that no
longer exist.

| Tool id | Tool | Why it was off | Runs on | Fix |
| --- | --- | --- | --- | --- |
| `remesh` | Optimize and Game-Ready export | Cloud Run `remesh-service` and its GCS bucket are gone. Triangle optimize of a GLB never needed it: it runs inside the API (`api/_lib/glb-optimize.js`) and stays offered. | CPU | `sudo bash /opt/three-ws/cpu-workers.sh up remesh` |
| `stylize` | Stylize | Cloud Run `stylize-service` gone. | CPU | `sudo bash /opt/three-ws/cpu-workers.sh up stylize` |
| `segment` | Segment into parts | Cloud Run `segment-service` gone. | CPU | `sudo bash /opt/three-ws/cpu-workers.sh up segment` |
| `rembg` | Background removal | Cloud Run `rembg-service` gone. | CPU | `sudo bash /opt/three-ws/cpu-workers.sh up rembg` |
| `usd_export` | OpenUSD export | Not off: runs on the server since 2026-12-18 (`usd.three.ws`). | CPU | `sudo bash /opt/three-ws/usd-export.sh up` |
| `lato2` | Artist-mesh retopology | Never deployed (no `MODEL_LATO2_URL` since 2026-11-27). LATO.2 needs CUDA 12.4. | Free Space lane | `HF_TOKEN` on the site: runs on the `0x4c48/lato2-mesh-generation` ZeroGPU Space (measured 14 s). Unlimited: `SERVICES=lato2` GPU deploy |
| `rig` | Auto-rig | Cloud Run `model-rig` gone, and no `REPLICATE_RERIG_MODEL`. | Free Space lane | `HF_TOKEN` on the site: runs on `jasongzy/Make-It-Animatable`, the model `workers/rig` wraps (measured 18 s); tried before paid Replicate. Unlimited: `SERVICES=rig` GPU deploy |
| `text2motion` | Animate from text | Cloud Run `model-text2motion` gone. | CPU | `sudo bash /opt/three-ws/cpu-workers.sh up text2motion`: MoMask on CPU (`Dockerfile.cpu`; its build gate samples 60 frames in about 16 s) |
| `texture` | Magic Brush region retexture | Never deployed (no `GCP_TEXTURE_URL` since 2026-11-27). | CPU + free Space | `sudo bash /opt/three-ws/cpu-workers.sh up texture-region`: the GLB surgery on the server, the SDXL inpaint on `diffusers/stable-diffusion-xl-inpainting` (same checkpoint) with the site's `HF_TOKEN` |
| `holopart` | Regenerate a part | Never deployed. No free path: every public HoloPart Space asks for a 300-600 s GPU slot, longer than a free caller may request. Restyle falls back to the segment worker's split parts. | GPU (L4) | `PROJECT_ID=<p> SERVICES=holopart bash workers/deploy/deploy-editing.sh` |
| `sam3d` | Photo to scene objects | Never deployed. SAM 3D Objects needs a 32 GB+ GPU. | Free Space lane | `HF_TOKEN` on the site: each object is cropped from the photo and rebuilt on `trellis-community/TRELLIS` (a 120 s ZeroGPU slot per object, about 20-30 s used), then laid out flat on a picture plane; objects found by the vision chain, else Florence-2 on `gokaygokay/Florence-2`. Boxes only (no masks), at most `HF_SCENE_MAX_OBJECTS` (default 4) per scene, a few objects a day on a free account. Production runs it with the token: an anonymous test from a server IP gets the lowest ZeroGPU queue priority and can fail with "No GPU was available after 60s" (seen twice on 2026-12-27), which is not the lane being broken. Unlimited, with real depth and pose: `SERVICES=sam3d` GPU deploy (RTX PRO 6000) |
| `triposplat` | Gaussian splat from an image | Cloud Run `model-triposplat` gone. | Free Space lane | `HF_TOKEN` on the site: runs on `VAST-AI/TripoSplat` (measured 24 s, 11 s of GPU; `.splat` + `.ply`). Unlimited: `SERVICES=triposplat` GPU deploy |
| `grok_image` | Grok image editing | The xAI key is held on purpose (owner decision 2026-11-21, see `CLAUDE.md`). | xAI | (none) |

`SERVICES=gpu` deploys all seven GPU workers at once. The script prints the
`set-env.sh` lines that connect each one to the site.

## Free GPU lanes (Hugging Face ZeroGPU Spaces)

Three GPU tools come back for free on public ZeroGPU Spaces that run the same
models (`api/_providers/hf-tools.js`), and the Magic Brush sends only its
inpaint to one (`workers/texture/inpaint_space.py`). They turn on with
`HF_TOKEN` on the site (a read token; the account's daily ZeroGPU quota is
what is spent: 5 GPU-minutes for a free account, 40 for PRO). When that quota
is used up a job retries once anonymously on the server's own per-IP quota (2
minutes); when both are spent the tool reads unavailable in the catalog until
the reset time the Space stated, and its endpoint says when it is back. A
connected worker always wins over a Space (no daily limit).

| Variable | Effect |
| --- | --- |
| `HF_TOKEN` | turns the Space lanes on (already set for the photo-to-3D lane) |
| `HF_TOOL_LANES=off` | turns them off |
| `HF_SPACE_TRIPOSPLAT`, `HF_SPACE_LATO2`, `HF_SPACE_RERIG` | use another Space, for example our own duplicate (a free account may host 2 ZeroGPU Spaces), so a stranger's Space going down does not take the tool with it |
| `INPAINT_SPACE` (on the `texture-region` worker) | the inpainting Space |

How it runs: the input is uploaded into the Space (newer Gradio will not fetch a
URL), the job runs through Gradio's queue protocol (its `/call` route reports a
spent quota as a bare null), the outputs are copied to first-party storage the
moment they exist (a Space's temporary files vanish within minutes), and the job
record is stored beside them, so a poll after a restart still finds a finished
job.

## CPU workers on the server (`deploy/oracle/cpu-workers.sh`)

remesh, stylize, segment, rembg, text2motion (MoMask) and texture-region (the Magic Brush, inpaint on a Space) need no GPU. They run in their own
containers next to the site, one job at a time each (the server has 2 OCPUs),
with a read-only root filesystem, no capabilities, and memory caps (4 GB for
remesh, 3 GB for the others). Each keeps its results on the server's disk under
`/opt/three-ws/forge-workers/<worker>/files`, serves them itself at
`https://<worker>.three.ws/files/...` (`workers/<worker>/result_store.py`, the
same arrangement as `usd.three.ws`), and prunes files older than 72 hours
(`FILES_TTL_HOURS`). Callers that keep a result copy it to first-party storage.

Once, from the operator machine (Cloudflare token with Tunnel and DNS edit):

```bash
for w in remesh stylize segment rembg text2motion texture-region; do
  CF_API_TOKEN=... CF_ACCOUNT_ID=... bash deploy/oracle/tunnel-route.sh $w.three.ws http://forge-$w:8080
done
for f in set-env.sh cpu-workers.sh; do ssh ubuntu@<server> "sudo install -m 700 /dev/stdin /opt/three-ws/$f" < deploy/oracle/$f; done
```

Then on the server:

```bash
sudo bash /opt/three-ws/cpu-workers.sh up all       # or one worker: up remesh
sudo bash /opt/three-ws/cpu-workers.sh status
```

`up` builds each image from `main` (the build runs the worker's tests, so a
broken worker never replaces a good one), starts it, checks that `/health`
answers and that a call without the key is refused, rolls back to the previous
image if not, and checks that the public hostname reaches the worker. Only then
does it write `GCP_<WORKER>_URL` and `GCP_<WORKER>_KEY` into `app.env`, which
restarts the site's container once. One worker failing does not stop the rest.
`down <worker>` stops one; the API reports it offline within 30 seconds, and the catalog served from Cloudflare's edge within its 10-minute cache (`s-maxage=600`). The tool's own endpoint answers its 503 at once either way.

## GPU workers (`workers/deploy/deploy-editing.sh`)

Each GPU worker has a `Dockerfile`, a `cloudbuild.yaml` that builds and deploys
it to Cloud Run with a GPU, and a `/health` route. `deploy-editing.sh` provisions
a project (APIs, service accounts, the result bucket, the shared bearer secret
`avatar-reconstruction-key`) and builds and deploys the services you name.
Weights are staged once per bucket before the first deploy:

| Worker | Stage once |
| --- | --- |
| `texture` | Magic Brush region retexture | Never deployed (no `GCP_TEXTURE_URL` since 2026-11-27). | CPU + free Space | `sudo bash /opt/three-ws/cpu-workers.sh up texture-region`: the GLB surgery on the server, the SDXL inpaint on `diffusers/stable-diffusion-xl-inpainting` (same checkpoint) with the site's `HF_TOKEN` |
| `text2motion` | Animate from text | Cloud Run `model-text2motion` gone. | CPU | `sudo bash /opt/three-ws/cpu-workers.sh up text2motion`: MoMask on CPU (`Dockerfile.cpu`; its build gate samples 60 frames in about 16 s) |
| `lato2` | Artist-mesh retopology | Never deployed (no `MODEL_LATO2_URL` since 2026-11-27). LATO.2 needs CUDA 12.4. | Free Space lane | `HF_TOKEN` on the site: runs on the `0x4c48/lato2-mesh-generation` ZeroGPU Space (measured 14 s). Unlimited: `SERVICES=lato2` GPU deploy |
| `rig` | Auto-rig | Cloud Run `model-rig` gone, and no `REPLICATE_RERIG_MODEL`. | Free Space lane | `HF_TOKEN` on the site: runs on `jasongzy/Make-It-Animatable`, the model `workers/rig` wraps (measured 18 s); tried before paid Replicate. Unlimited: `SERVICES=rig` GPU deploy |
| `holopart` | Regenerate a part | Never deployed. No free path: every public HoloPart Space asks for a 300-600 s GPU slot, longer than a free caller may request. Restyle falls back to the segment worker's split parts. | GPU (L4) | `PROJECT_ID=<p> SERVICES=holopart bash workers/deploy/deploy-editing.sh` |
| `triposplat` | Gaussian splat from an image | Cloud Run `model-triposplat` gone. | Free Space lane | `HF_TOKEN` on the site: runs on `VAST-AI/TripoSplat` (measured 24 s, 11 s of GPU; `.splat` + `.ply`). Unlimited: `SERVICES=triposplat` GPU deploy |
| `sam3d` | `HF_TOKEN=... npm run stage:sam3d-objects -- --accept-sam-license` (the SAM License must be accepted on Hugging Face first) |

The old project's bucket names (`three-ws-avatar-reconstructions`,
`three-ws-model-weights`) still belong to the closed project, so a new project
passes its own: `OUTPUT_BUCKET=<name> WEIGHTS_BUCKET=<name>`. Add the output
bucket to `GCS_RESULT_BUCKETS` on the site. GPU time costs money: get the
owner's approval before deploying.

## Checking it

```bash
curl -s https://three.ws/api/forge?catalog=1 | jq '.tools | map_values(.available)'
```

A tool that reads `true` has a key, a URL and (on the server's network) a
worker that answered its health check in the last 30 seconds when the origin
built that copy of the catalog (the edge keeps a copy for up to 10 minutes).
