# Generate 3D Models from Code

Everything the [Forge](https://three.ws/forge) does in the browser is available as a plain HTTP API: send a prompt, poll a job, download a GLB. No SDK needed: it's the same endpoint the Forge UI calls, rate-limited, and free on the free lane. Making a model needs a free three.ws account, so a script sends one API key as `Authorization: Bearer`.

**What you'll build:** a script that turns any text prompt into a downloaded `.glb` file, then a batch version that generates a whole asset pack from a prompt list.

**Prerequisites:** comfortable with `fetch` or `curl`, and a free three.ws API key from [/dashboard/api-keys](https://three.ws/dashboard/api-keys), exported as `THREE_WS_API_KEY`. Examples use Node.js 18+ (built-in `fetch`), but any language with an HTTP client works the same way.

[![The Forge page showing text and image to 3D generation options](../images/forge-hero.webp)](https://three.ws/forge)

*The Forge accepts a sentence or an image and returns a textured GLB.*

---

## The flow in one picture

```
POST /api/forge          { prompt, tier }     →  { job_id, status: "queued" }
GET  /api/forge?job=ID   (poll every few s)   →  { status: "running", backend: "..." }
GET  /api/forge?job=ID                        →  { status: "done", glb_url: "https://..." }
GET  glb_url                                  →  your model
```

Two wrinkles worth knowing up front. On the fast free lane the first response can already be `status: "done"` with a `glb_url`, so no polling is needed. And because the free lane is a shared GPU pool, the submit itself can answer `429 rate_limited` with a `retry_after` even on your very first call. Handle both and you're done.

---

## Step 1 — Generate from a prompt

```bash
curl -s https://three.ws/api/forge \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $THREE_WS_API_KEY" \
  -d '{"prompt": "a glazed ceramic teapot", "tier": "draft"}'
```

Response (async case):

```json
{
  "job_id": "…",
  "creation_id": "…",
  "status": "queued",
  "mode": "text_to_3d",
  "tier": "draft",
  "backend": "…",
  "eta_seconds": 13
}
```

The request body:

| Field | Type | Notes |
|-------|------|-------|
| `prompt` | string | The object description, 3–1000 chars. Same [prompt rules](prompts-for-3d.md) as the UI. |
| `tier` | `"draft"` \| `"standard"` \| `"high"` | Polygon budget + textures. Defaults to `standard`. High adds PBR materials. |
| `aspect_ratio` | `"1:1"` \| `"4:3"` \| `"3:4"` \| `"16:9"` \| `"9:16"` | Shape of the intermediate reference image. Optional. |
| `image_urls` | string[] | 1 to 6 public HTTPS image URLs for photo→3D (Step 4). Omit for text→3D. |
| `backend` | string | Pin a specific engine from the catalog (Step 5). Optional — the Forge picks for you. |

The model is saved to the account that owns the key, unlisted (its link works, but it stays out of the public gallery) until you publish it from its page.

`draft` and `standard` are free. `high` on the platform engines is paid: without a payment you get a `402` with instructions (pay per generation, or sign in and spend prepaid credits via `pay_with: "credits"`). Bring-your-own-key engines skip it. Agents that would rather pay in USDC per call should use the x402 twin in Step 6, where `high` is a flat $0.50.

---

## Step 2 — Poll until done

```bash
curl -s 'https://three.ws/api/forge?job=JOB_ID'
```

While running you'll see:

```json
{ "job_id": "…", "status": "running", "backend": "…", "tier": "draft", "path": "text" }
```

Each poll echoes the job's provenance (`backend`, `tier`, `path`, and the view counts for photo jobs), so a caller that only polls still learns how the model is being made. When it completes:

```json
{ "job_id": "…", "status": "done", "glb_url": "https://three.ws/cdn/…" }
```

If `status` is `"failed"`, the response carries an `error` message — usually a prompt or quota problem you can act on.

---

## Step 3 — The whole thing as one script

```js
// generate.mjs — node generate.mjs "a glazed ceramic teapot"
import { writeFile } from 'node:fs/promises';

const BASE = 'https://three.ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A 429 is the shared free lane asking you to come back, not a failure, and it
// can land on your very first call. The wait comes back in `retry_after` (and in
// the Retry-After header); honour it and the submit eventually goes through.
async function submitJob(body) {
  for (;;) {
    const res = await fetch(`${BASE}/api/forge`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.THREE_WS_API_KEY}`,
      },
      body: JSON.stringify(body),
    });
    const job = await res.json();
    if (res.ok) return job;
    if (res.status !== 429) throw new Error(job.message || job.error);
    const wait = Number(job.retry_after || res.headers.get('retry-after') || 10);
    console.log(`  lane busy, retrying in ${wait}s`);
    await sleep(wait * 1000);
  }
}

async function generateModel(prompt, tier = 'standard') {
  let job = await submitJob({ prompt, tier });
  const jobId = job.job_id;

  // Fast lane: the model may already be done in the first response.
  while (job.status !== 'done') {
    if (job.status === 'failed') throw new Error(job.error);
    await sleep(4000);
    const poll = await fetch(`${BASE}/api/forge?job=${encodeURIComponent(jobId)}`);
    if (poll.status === 429 || poll.status >= 500) continue; // temporary, poll again
    job = await poll.json();
    if (!poll.ok) throw new Error(job.message || job.error);
    console.log(`  ${job.status}${job.backend ? ` (${job.backend})` : ''}`);
  }
  return job.glb_url;
}

const prompt = process.argv[2] || 'a glazed ceramic teapot';
console.log(`Generating: ${prompt}`);
const glbUrl = await generateModel(prompt, 'draft');
const glb = await fetch(glbUrl);
const file = `${prompt.replace(/\W+/g, '-').slice(0, 40)}.glb`;
await writeFile(file, Buffer.from(await glb.arrayBuffer()));
console.log(`Saved ${file}`);
```

Run it:

```bash
node generate.mjs "a low-poly treasure chest, iron-banded wood"
```

**Batch an asset pack** by looping prompts through `generateModel` one at a time. Keep it sequential: the endpoint is rate-limited per account (about 60 free generations an hour), so a `Promise.all` over a hundred prompts will hit `429 rate_limited`. Because `submitJob` already backs off and retries, a batch survives both a busy lane and an exhausted window without any extra handling.

---

## Step 4 — Photo → 3D from code

Two requests: get a presigned upload slot, `PUT` your image to it, then pass the returned public URL into the generate call. Images must be PNG, JPEG or WebP, up to 8 MB each; a `size_bytes` outside that range is refused.

Uploading a photo needs a free three.ws account, so the presign call carries an API key from [/dashboard/api-keys](https://three.ws/dashboard/api-keys). Without one it answers `401` with `error: "sign_in_required"`. The generate call needs the same key whether the image is uploaded here or already public (pass its URL straight to `image_urls`).

```js
import { readFile } from 'node:fs/promises';

const BASE = 'https://three.ws';

async function uploadImage(buffer, contentType = 'image/jpeg') {
  const presign = await fetch(`${BASE}/api/forge-upload`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${process.env.THREE_WS_API_KEY}`,
    },
    body: JSON.stringify({ content_type: contentType, size_bytes: buffer.byteLength }),
  });
  const slot = await presign.json();
  if (!presign.ok) throw new Error(slot.message || slot.error);
  const put = await fetch(slot.upload_url, { method: slot.method, headers: slot.headers, body: buffer });
  if (!put.ok) throw new Error(`Upload failed: ${put.status}`);
  return slot.public_url;
}

// Then:
const url = await uploadImage(await readFile('front.jpg'));
// 1 to 6 views of the same object; more views = better reconstruction
const submit = await fetch(`${BASE}/api/forge`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    authorization: `Bearer ${process.env.THREE_WS_API_KEY}`,
  },
  body: JSON.stringify({ image_urls: [url], tier: 'standard' }),
});
```

Photos are pre-checked by a vision model before any generation is spent; an unusable primary image comes back as a `422` with `error: "image_not_usable"`, an `issue` code, and a plain-language `message` (blurry, busy background, multiple objects). Pass `skip_validation: true` to override: the same as the UI's "Generate anyway" button (the response's `override` field spells this out). Flagged secondary views are silently dropped rather than failing the job. The [photo guidelines](https://three.ws/tutorials/image-to-3d) apply exactly as in the browser.

---

## Step 5 — Discover engines and pricing

The catalog endpoint is the live source of truth for what's available right now:

```bash
curl -s 'https://three.ws/api/forge?catalog'
```

It returns every backend (id, label, which paths it serves, whether it needs a bring-your-own key, ETA) and every tier with its polygon budget and price. Engines that need your own [Meshy](https://meshy.ai) or [Tripo](https://www.tripo3d.ai) key accept it per-request via the `x-forge-provider-key` header — it's used for that call and never stored.

Some engines run models whose licence excludes whole regions (the EU, the UK and South Korea, and any request whose country cannot be resolved). `GET /api/forge?territory` lists the engines your request's region may not use. Pinning one of them with `backend` answers `403 region_restricted` with a `retry_backends` list; leave `backend` out and the Forge routes you to an engine that is available everywhere.

---

## Step 6 — For autonomous agents: pay per call with x402

The free endpoint is rate-limited, which is fine for scripts and prototyping. Agents that need guaranteed, metered capacity can use the paid twin at `POST /api/x402/forge`, same request body without `backend`, billed per generation in USDC on Solana over the [x402 protocol](https://www.x402.org). It needs no account or API key: the payment is the credential.

| Tier | Price per generation |
|------|---------------------|
| Draft | $0.05 |
| Standard | $0.15 |
| High | $0.50 |

The flow is standard x402: the first call returns a `402` with payment instructions, your x402 client settles it, and the retried call returns `{ job_id, poll_url }` — then you poll exactly as in Step 2. Retries with the same payment are idempotent, so a network hiccup never double-charges. A bare `GET /api/x402/forge` returns the current price list.

If you've never made an x402 call, start with [Discover and pay for an x402 service](https://three.ws/tutorials/pay-for-x402-service), which covers the client side.

---

## Troubleshooting

| Response | Meaning | Fix |
|----------|---------|-----|
| `401 sign_in_required` | No API key, or one that was revoked | Create a key at [/dashboard/api-keys](https://three.ws/dashboard/api-keys) and send it as `Authorization: Bearer <key>`. Polling a job needs no key |
| `429 rate_limited` | Two causes, same code: the shared GPU lane is busy right now (`queued: false`, and it can hit your first call), or your account's hourly window is exhausted (about 60 free generations an hour) | Sleep for `retry_after` seconds and resubmit, as `submitJob` does in Step 3. Neither is a ban; keep batches sequential |
| `422 image_not_usable` | Photo failed the vision pre-check | Reshoot per the `message`, or send `skip_validation: true` |
| `402` on `tier: "high"` | High tier is paid on platform engines | Pay per generation, use credits, or use the x402 endpoint |
| `403 region_restricted` | You pinned a `backend` whose model licence excludes your region | Omit `backend`, or use one from `retry_backends` |
| `status: "failed"` mid-job | Upstream generation error | Read `error`; retry once — transient provider errors happen |
| `glb_url` 404s later | You waited a long time to download | Download promptly after `done`; re-fetch the job for a fresh URL |

---

## What's next

- [Prompt Recipes for 3D Generation](prompts-for-3d.md) — feed better prompts into your batch script.
- [Turn Photos into a 3D Model](https://three.ws/tutorials/image-to-3d) — what makes reconstruction photos good.
- [Upload a custom GLB avatar](upload-custom-glb.md) — use your generated models as agent bodies.
- [API Reference](../api-reference.md) — the rest of the platform's HTTP surface.
