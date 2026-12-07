# Run Microsoft TRELLIS on Your Own NVIDIA NIM

The free Forge lane uses NVIDIA's **hosted** TRELLIS preview, which only generates from text prompts. To reconstruct a 3D model from **real photos**, and to own the whole pipeline, you run the **TRELLIS NIM container** on your own NVIDIA GPU and point three.ws at it. This tutorial wires up a self-hosted NIM and drives it through the `/api/forge-nim` contract behind the [/forge-nim](/forge-nim) demo.

**What you'll build:** your own NVIDIA NIM serving text- and image-to-3D, reachable through the three.ws `/api/forge-nim` endpoint and the live [/forge-nim](/forge-nim) demo.

**Prerequisites:** an NVIDIA GPU (an L4 or better is plenty), Docker with the NVIDIA Container Toolkit, and an [NVIDIA NGC](https://ngc.nvidia.com) account for the API key that pulls NIM containers.

---

## Step 1: Pull and run the TRELLIS NIM

TRELLIS ships as a NIM container at `nvcr.io/nim/microsoft/trellis` (the `large:image` build accepts real reference images).

```bash
# Log in to NGC with your NVIDIA API key
docker login nvcr.io -u '$oauthtoken' -p "$NGC_API_KEY"

# Run the NIM: it serves an OpenAPI inference server on :8000
docker run --rm --gpus all \
  -e NGC_API_KEY="$NGC_API_KEY" \
  -p 8000:8000 \
  nvcr.io/nim/microsoft/trellis:latest
```

The container exposes two endpoints three.ws relies on:

- `GET /v1/health/ready`: readiness probe (NIM convention).
- `POST /v1/infer`: reconstruct a GLB, returned **synchronously**.

A cold `large:image` build can take a while on its first hit; after that an L4 reconstructs in roughly **15-45 seconds**.

---

## Step 2: Expose it over HTTPS

three.ws will only talk to a NIM over **https** whose host isn't a private, loopback, link-local, or cloud-metadata address. That is an SSRF guard, so the proxy can never be turned into an internal-network probe. Put your container behind a TLS terminator with a public hostname:

- a reverse proxy (Caddy/nginx) with a real certificate, or
- a tunnel (Cloudflare Tunnel, `ngrok`), or
- a managed GPU host (Cloud Run, a GPU VM) with HTTPS in front.

The result is a base URL like `https://trellis.yourdomain.com`.

---

## Step 3: Point three.ws at your NIM

Set two environment variables on your three.ws deployment. Production runs on Google Cloud Run (service `three-ws-api`, region `us-central1`), so the env lives on the Cloud Run service rather than in a checked-in file.

| Variable | What it is |
|----------|-----------|
| `NIM_TRELLIS_URL` | The public https origin of your NIM, e.g. `https://trellis.yourdomain.com` |
| `NIM_TRELLIS_KEY` | Bearer token forwarded to the NIM (if your gateway requires auth). `NVIDIA_API_KEY` is accepted as a fallback |

```bash
gcloud run services update three-ws-api --region us-central1 \
  --update-env-vars NIM_TRELLIS_URL=https://trellis.yourdomain.com

gcloud run services update three-ws-api --region us-central1 \
  --update-env-vars NIM_TRELLIS_KEY=your-ngc-token
```

`--update-env-vars` merges into the existing set. Never use `--set-env-vars` for a single key: it replaces the service's entire environment.

`NIM_TRELLIS_URL` is deliberately separate from `MODEL_TRELLIS_URL`. The latter points at the platform's own Cloud Run TRELLIS worker, which speaks an async `/infer` plus `/tasks/{id}` API rather than the NIM's synchronous `/v1/infer`, so the two are never interchangeable.

A `baseUrl` passed on a request is treated as untrusted: it is reached only through the pinned SSRF guard and never receives `NIM_TRELLIS_KEY` or `NVIDIA_API_KEY`. Only the operator-configured `NIM_TRELLIS_URL` gets the bearer token, so a NIM you point at per request must not need one.

Confirm three.ws can see it:

```bash
curl "https://three.ws/api/forge-nim?action=health"
# → { "configured": true, "reachable": true, "endpoint": "/v1/infer", "detail": null }
```

`configured` means the URL is set; `reachable` means the readiness probe answered. When it did not, `detail` says why in a plain sentence. The answer never contains the NIM's address or its bearer: the deployment's NIM is reported by its path only, so a public health check cannot be used to find your GPU. (A `baseUrl` you pass yourself is echoed back as its bare origin.)

---

## Step 4: Reconstruct from a prompt

`POST /api/forge-nim` is a thin, honest proxy: it shapes the request, forwards it to your NIM's `/v1/infer`, checks that what comes back is a real GLB, and hands it straight back as base64. Each call is a real GPU reconstruction, so it needs a free three.ws account: a script sends an API key from [/dashboard/api-keys](https://three.ws/dashboard/api-keys) as `Authorization: Bearer`, exported here as `THREE_WS_API_KEY`. Without one it answers `401` with `error: "sign_in_required"`. Each account gets 30 generations an hour.

```bash
curl -X POST "https://three.ws/api/forge-nim" \
  -H "authorization: Bearer $THREE_WS_API_KEY" \
  -H "content-type: application/json" \
  -d '{ "mode": "text", "prompt": "a glazed ceramic teapot", "tier": "draft" }'
```

Response:

```json
{
  "ok": true,
  "mode": "text",
  "tier": "draft",
  "contract": "artifacts[0].base64",
  "endpoint": "/v1/infer",
  "steps": 15,
  "bytes": 184320,
  "ms": 21540,
  "glb_base64": "Z2xURgIAAAA..."
}
```

Decode `glb_base64` to a file:

```bash
node -e 'const b=require("fs").readFileSync(0,"utf8");const o=JSON.parse(b);require("fs").writeFileSync("teapot.glb",Buffer.from(o.glb_base64,"base64"))' < response.json
```

`tier` maps to TRELLIS sampling steps: `draft` runs 15/15 (sparse-structure / structured-latent steps), `high` runs 50/50 for more refinement. Prompts are truncated to TRELLIS's 77-character window, and a prompt that names no lighting or style picks up a `, studio lighting` suffix so text results match the production forge lane. Keep prompts tight.

---

## Step 5: Reconstruct from a photo

This is the payoff of self-hosting: a NIM accepts a **real reference image** (the hosted preview won't). Send a data URI or a public image URL:

```bash
curl -X POST "https://three.ws/api/forge-nim" \
  -H "authorization: Bearer $THREE_WS_API_KEY" \
  -H "content-type: application/json" \
  -d '{ "mode": "image", "image": "https://example.com/chair.jpg", "tier": "high" }'
```

Reference images are capped at **10 MB**. The same `{ glb_base64, bytes, ms }` envelope comes back.

---

## Step 6: See it in the browser

Open [three.ws/forge-nim](/forge-nim). The demo page calls the same `/api/forge-nim` endpoint, decodes the returned base64 into a Blob, and renders the GLB in a live viewer, in text mode and with the photo dropzone. It's the fastest way to confirm your NIM is wired correctly, with the NVIDIA NIM wire contract visible end to end: no R2 round-trip, no mocks, the raw bytes straight from your GPU.

---

## The raw NIM contract

If you'd rather call your NIM directly (bypassing three.ws), this is the contract `/api/forge-nim` speaks:

```http
POST {baseUrl}/v1/infer
{
  "mode": "image" | "text",
  "image": "data:image/png;base64,..."   // image mode
  "prompt": "a glazed ceramic teapot",    // text mode
  "ss_sampling_steps": 15,
  "slat_sampling_steps": 15,
  "ss_cfg_scale": 7.5,                     // TRELLIS default
  "slat_cfg_scale": 5.0,                   // above the 3.0 default: stays faithful to the source
  "output_format": "glb",
  "seed": 0                                // optional, for reproducibility
}

200  { "artifacts": [ { "base64": "<glb>" } ] }
```

The proxy normalizes every documented artifact shape (inline `base64`, a bare string, a `data` field, or a URL artifact) to GLB bytes, so your NIM build just needs to return one of them.

---

## Troubleshooting

| Symptom | Cause & fix |
|---------|-------------|
| `configured: false` from health | `NIM_TRELLIS_URL` isn't set on the deployment |
| `reachable: false` | The NIM's `/v1/health/ready` didn't answer. Check the container and your TLS front |
| `nim_timeout` (504) | The NIM did not answer within 2 minutes, usually a cold `large:image` start. The answer carries `retry_after`; retry once the GPU is warm |
| `nim_busy` (503) | The NIM answered 429 or 503. The answer carries `retry_after` (and a `Retry-After` header) taken from the NIM's own, bounded to 5-300 seconds; the /forge-nim page holds its retry button for that long |
| `nim_unreachable` (502) | The connection failed. The message names the kind of failure (refused, DNS, TLS certificate) without the address |
| `nim_bad_artifact` (502) | The NIM answered 200 with something that is not a GLB (an HTML error page, an empty file) |
| `rate_limited` (429) | The account used its 30 generations for the hour; `retry_after` says when the next one opens |
| `nim_auth` (502) | The NIM rejected the bearer. Check `NIM_TRELLIS_KEY` (or `NVIDIA_API_KEY`) or your gateway auth |
| `nim_error` (502) with a 404 body | The base URL isn't serving the NIM contract. A plain `/infer` API is not a NIM: the container must answer `POST /v1/infer` |
| `bad_base_url` (400) | An override `baseUrl` was http, an IP literal, or a private/`.internal` host, or its DNS resolved or redirected to one |

---

## What's next

- **The no-code version** → [Generate 3D Models Free, Powered by NVIDIA](/tutorials/nvidia-3d-free).
- **Batch it from code** → [Generate 3D Models from Code](/tutorials/generate-3d-api).
- **Run the whole backend yourself** → [Self-host the agent backend](/tutorials/self-host-agent-backend).
