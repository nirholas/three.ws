# three.ws 3D API

Free 3D for AI agents. No wallet and no charge: an autonomous agent can turn a
text prompt into a real textured GLB model in one call. Making a model needs a free
three.ws account, so every model has an owner who can find, publish or delete it:
create an API key at [/dashboard/api-keys](https://three.ws/dashboard/api-keys) and
send it as `Authorization: Bearer <key>`. Reading (discovery, polling, inspect,
diff, quotes) needs no key. This is
the only text→3D lane in the x402 / agent-payments ecosystem that gives draft
generation away for free, and it funnels into the paid quality tiers when an
agent needs production output.

Base URL: `https://three.ws`

> This page documents the **free** 3D endpoints. Higher-quality generation and
> rigging are paid: **Forge Pro** (quality tiers) at [`/api/x402/forge`](https://three.ws/api/x402/forge)
> and **Rigged Avatars** (animation-ready skeletons) via `POST /api/forge?action=rig`.
> The rig action is POST-only, so there is nothing to open at `/api/forge` itself;
> for a browsable view of what the forge can do, open
> [`/api/forge?catalog`](https://three.ws/api/forge?catalog) (the path / tier /
> backend matrix).

Prefer a browsable landing page? See [three.ws/3d](https://three.ws/3d) — hero,
live endpoint table, a runnable inspection console, an embedded 3D viewer, and the
free→paid ladder.

---

## Discovery — one URL for the whole API

Point one request at `GET /api/3d` and you get the entire free API: every
endpoint, its inputs/outputs, a live example, and the paid tiers it graduates to.
The list is assembled from the API catalog at request time, so a new endpoint
appears the moment it ships — nothing is hand-maintained.

```bash
curl https://three.ws/api/3d
```

```jsonc
{
  "name": "three.ws 3D API",
  "free": true,
  "keyless": false,   // generate needs an account; inspect, diff and quotes are keyless
  "version": "1.0.0",
  "endpoints": [
    { "slug": "generate", "methods": ["POST"], "path": "/api/3d/generate", "title": "Text → 3D (free draft)", "account": true, "…": "…" },
    { "slug": "inspect",  "methods": ["GET", "POST"], "path": "/api/3d/inspect", "title": "3D Model Inspect & Validate", "…": "…" },
    { "slug": "diff",     "methods": ["GET", "POST"], "path": "/api/3d/diff", "title": "3D Model Diff", "…": "…" },
    { "slug": "print-quote",   "methods": ["POST"], "path": "/api/print/quote", "title": "Printability Report & Print Quote", "…": "…" },
    { "slug": "print-prepare", "methods": ["POST"], "path": "/api/print/prepare", "title": "Repair & Export for Printing (STL, 3MF, GLB)", "…": "…" }
  ],
  "count": 5,
  "paidTiers": [
    { "name": "Forge Pro", "path": "/api/x402/forge", "price": "from $0.05 USDC", "why": "…" },
    { "name": "Rigged Avatar", "path": "/api/forge?action=rig", "price": "from $0.05 USDC", "why": "…" }
  ],
  "openapi": "/api/3d/openapi.json",
  "docs": "/docs/3d-api",
  "ts": "2026-07-07T00:00:00.000Z"
}
```

Send `Accept: text/html` for a browsable version of the same data; anything else
(the agent path) returns JSON.

### OpenAPI 3.1

`GET /api/3d/openapi.json` is a real OpenAPI 3.1 document generated from the same
catalog — point any toolchain (LangChain's `OpenAPIToolkit`, `openapi-generator`,
Swagger UI) at it for typed clients and callable tools. Reading the spec needs no
key; calling `POST /api/3d/generate` from it needs your API key as
`Authorization: Bearer <key>`.

```bash
curl https://three.ws/api/3d/openapi.json
```

GET endpoints expose their inputs as query/path `parameters`; POST endpoints
expose them as a JSON `requestBody`. Because both the index and the spec derive
from one catalog, they can never drift.

---

## Text → 3D generation (free)

**`POST /api/3d/generate`**: turn a text prompt into a GLB model.
**`GET /api/3d/generate?job=<id>`**: poll a queued generation.

The machine-readable contract is the `post` and `get` operations on
`/api/3d/generate` in [`/api/3d/openapi.json`](/api/3d/openapi.json). It lists
every field, error code and header documented here, and a test checks it
against the handler so the two cannot drift.

### Who uses this, and why

An agent building a **game**, a **scene**, an **NFT**, or any visual needs a 3D
model from a text prompt, instantly, with one free API key and no wallet. It
calls `POST /api/3d/generate` with `Authorization: Bearer <key>`, gets back a GLB
(or a job token to poll), drops the model into its world, and keeps going. When it
needs denser geometry, PBR textures, or a rigged, animatable character, it upgrades
to Forge Pro or Rigged Avatars on the same platform.

New models are born **unlisted**: the `viewerUrl` and `glbUrl` work for anyone you
hand them to, but the model stays out of the public showcase, feeds and search until
its signed-in owner publishes it, which runs a content check first.

### Free-tier limits (stated honestly)

The free lane is the **draft tier only**. Be realistic about what it is:

- **Draft fidelity.** Geometry is a fast draft (Microsoft TRELLIS, served by NVIDIA NIM when available and otherwise by our own GPU worker), not a
  production, high-polygon, PBR-textured mesh. Good for prototyping, greyboxing,
  placeholders, and single objects.
- **One subject per prompt.** Describe a single object (`"a small ceramic robot
  figurine"`), not a whole scene. Prompts are 3 to 1000 characters.
- **GLB only.** The response is always a `.glb` model.
- **No rigging.** The mesh has no skeleton or skin weights. Rigging is paid
  (Rigged Avatars).
- **A per-account hourly limit**, protecting a shared GPU allocation. Every
  accepted `POST` reports your budget in `RateLimit-Limit`,
  `RateLimit-Remaining` and `RateLimit-Reset` (seconds). Past it you get `429
  rate_limited` with `Retry-After`; the paid Forge tiers do not draw on it.
- **Polling** is limited to 240 requests a minute per address, far above what
  honoring `retryAfter` needs.

For higher quality: **Forge Pro** (`/api/x402/forge`). For animation-ready
characters: **Rigged Avatars** (`/api/forge?action=rig`).

### Request

```json
POST /api/3d/generate
Content-Type: application/json
Authorization: Bearer <API key>
Idempotency-Key: 7f9c2ba4-e88f-4e0b-9a4e-2f0c9d6b1a10

{
  "prompt": "a small ceramic robot figurine",
  "format": "glb"
}
```

| Field    | Type   | Required | Notes                                          |
|----------|--------|----------|------------------------------------------------|
| `prompt` | string | yes      | One subject, 3 to 1000 characters after trimming. |
| `format` | string | no       | `"glb"` (the only supported value; default).   |

These are the only fields. Any other field (`tier`, `image_url`, `seed`, ...) is
refused with `400 unknown_field` naming it, so an option the free lane does not
take never silently does nothing. The body must be a JSON object sent as
`application/json`, at most 8000 bytes.

| Header            | Required | Notes |
|-------------------|----------|-------|
| `Authorization`   | yes (or a signed-in session cookie on three.ws itself) | `Bearer <API key>`. Make a free key at `/dashboard/api-keys`. |
| `Content-Type`    | yes      | `application/json`. |
| `Idempotency-Key` | no       | Up to 200 characters. Makes a retry safe, see below. |

#### Idempotency-Key: safe retries

Send any unique string (a UUID is ideal) as `Idempotency-Key`. Within 24 hours,
for the same account:

- **Repeat after the first finished:** you get the first answer again, with
  `Idempotent-Replayed: true`. No second generation starts.
- **Repeat while the first is still running** (two simultaneous requests
  included): `409 idempotency_in_progress` with `Retry-After: 2`. Retry and you
  get the first answer.
- **Same key, different body:** `422 idempotency_key_reused`. Use a new key.
- **The first call failed** (any non-2xx): the key is released, so the retry runs.
- **A key over 200 characters:** `400 invalid_idempotency_key`.

Keys are scoped to the account, so two accounts can never collide.

### Response: finished inline

The free draft lane often completes inside the request window. When it does, the
model comes straight back:

```json
{
  "status": "done",
  "state": "done",
  "glbUrl": "https://pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev/forge/40659d6097b0/0a527906-a087-45b7-afd4-8d401495787b.glb",
  "viewerUrl": "https://three.ws/viewer?src=https%3A%2F%2Fpub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev%2Fforge%2F40659d6097b0%2F0a527906-a087-45b7-afd4-8d401495787b.glb",
  "arUrl": "https://three.ws/api/ar?src=https%3A%2F%2Fpub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev%2Fforge%2F40659d6097b0%2F0a527906-a087-45b7-afd4-8d401495787b.glb&title=a%20small%20ceramic%20robot%20figurine",
  "format": "glb",
  "tier": "draft",
  "free": true,
  "upgrade": { "forgePro": "/api/x402/forge", "riggedAvatars": "/api/forge?action=rig", "docs": "/docs/3d-api" }
}
```

**Treat `glbUrl` as opaque.** It is a fully-qualified URL on the object store, not
a path you can build yourself: the host comes from deployment config and the key
is assigned per generation. Follow the URL you were handed and pass it verbatim
into `viewerUrl` / `arUrl` style links rather than reconstructing one.

Server-side and CLI downloads (`curl -O`, a worker fetching bytes) can use
`glbUrl` directly. **Browser code on another origin should not**: the object
store answers without CORS headers and is rate-limited for bursts. Swap the host
for the first-party CDN instead, which serves the identical object with
`Access-Control-Allow-Origin: *` and a long edge cache:

```js
// https://<object-store>/forge/<hash>/<id>.glb → https://three.ws/cdn/forge/<hash>/<id>.glb
const browserUrl = 'https://three.ws/cdn/' + new URL(glbUrl).pathname.replace(/^\//, '');
```

`arUrl` is the place-in-your-room link (`/api/ar`): opened on a phone it
launches AR directly (Scene Viewer on Android, Quick Look on iOS with GLB to USDZ
converted in-page), and on desktop it falls back to the interactive viewer.
The prompt rides along as `title` so the AR page is labeled. Show it to end
users as "place it in your room".

### Response: queued (poll)

Otherwise you get a job token and a poll URL (the prompt is carried as
`title` so the finished AR page stays labeled):

```json
{
  "status": "pending",
  "state": "queued",
  "job": "f1.eyJwIjoibnZpZGlh...",
  "poll": "/api/3d/generate?job=f1.eyJwIjoibnZpZGlh...&title=a%20small%20ceramic%20robot%20figurine",
  "retryAfter": 5,
  "etaSeconds": 20,
  "creationId": "a1b2c3d4-0000-4000-8000-000000000002",
  "format": "glb",
  "tier": "draft",
  "free": true
}
```

`retryAfter` is the recommended number of seconds to wait before the next poll
(also sent as the standard `Retry-After` header); honor it and your poll loop
stays under the rate limit instead of tripping a `429`, and the shared free GPU
lane carries less traffic. `etaSeconds` is the estimated time until the model is
ready when the lane reports one, and `creationId` is a stable handle for
correlating logs and referencing the generation across calls. Every field is
additive: older clients that ignore them keep working unchanged.

`status` is the three-way outcome to branch on (`pending`, `done`, `error`).
`state` gives the finer lifecycle:

- `queued`: accepted, waiting for a GPU worker (possibly while one boots).
- `running`: generating.
- `done`: the GLB is ready (`status: "done"`).
- `failed`: the lane gave up (`status: "error"`). Nothing was charged.

On a poll, these appear when the lane measures them (none is invented):
`elapsedSeconds` (since the job was accepted), `etaRemainingSeconds`, and
`coldStart: true` with `coldStartSeconds` while a worker boots. No lane reports
a percentage, so there is no `progress` field.

Poll the `poll` URL until the status is terminal, waiting `retryAfter` seconds
between polls:

```json
GET /api/3d/generate?job=f1.eyJwIjoibnZpZGlh...&title=a%20small%20ceramic%20robot%20figurine

// waiting for a worker
{ "status": "pending", "state": "queued", "job": "f1...", "poll": "/api/3d/generate?job=f1...&title=...",
  "retryAfter": 10, "elapsedSeconds": 12, "etaRemainingSeconds": 138, "coldStart": true, "coldStartSeconds": 150 }

// generating
{ "status": "pending", "state": "running", "job": "f1...", "poll": "...", "retryAfter": 3, "elapsedSeconds": 40 }

// ready
{ "status": "done", "state": "done", "job": "f1...", "glbUrl": "https://<object-store>/forge/<hash>/<id>.glb",
  "viewerUrl": "https://three.ws/viewer?src=...", "arUrl": "https://three.ws/api/ar?src=...&title=...",
  "format": "glb", "tier": "draft", "free": true }

// upstream failed: free lane, so no charge; just retry
{ "status": "error", "state": "failed", "job": "f1...", "error": "3D generation hit a snag upstream. No charge; try again.", "free": true }
```

Polling needs no key: the job token is the capability. Tokens are signed by
this deployment and last 7 days. A token that was never issued here, has
expired, or does not exist answers `404 job_not_found`, the same answer for
every case, so it reveals nothing about why.

### States & errors

Every failure is JSON with a stable machine code in `error` and one sentence a
person can act on in `message` (its wording may change; branch on `error`).
Validation errors add `field`, naming what to fix. Throttles add `retry_after`,
always equal to the `Retry-After` header. Errors are never cached and never
carry a stack trace, an HTML page, or provider internals.

`POST /api/3d/generate`:

| Status | `error` | When |
|--------|---------|------|
| `200` | (none) | `{ status: "done" }` or `{ status: "pending", job, poll, retryAfter }`. |
| `400` | `bad_request` | The body is not valid JSON. `field: "body"`. |
| `400` | `invalid_body` | The body is JSON but not an object (an array, a string). `field: "body"`. |
| `400` | `unknown_field` | A field other than `prompt` or `format`. `field` names it. |
| `400` | `invalid_prompt` | `prompt` missing, not a string, under 3 or over 1000 characters. `field: "prompt"`. |
| `400` | `unsupported_format` | `format` is anything but `"glb"`. `field: "format"`. |
| `400` | `invalid_idempotency_key` | `Idempotency-Key` over 200 characters. |
| `401` | `sign_in_required` | No API key or session. Carries `WWW-Authenticate`, `sign_in_url` and `api_keys_url`. |
| `409` | `idempotency_in_progress` | The same `Idempotency-Key` is still running. `Retry-After: 2`. |
| `413` | `payload_too_large` | The body is over 8000 bytes. `field: "body"`. |
| `415` | `unsupported_media_type` | The body is not sent as `application/json`. |
| `422` | `idempotency_key_reused` | The `Idempotency-Key` was used with a different body. |
| `429` | `rate_limited` | The account's free generations for this window are used, or the free GPU lane is saturated. `Retry-After` and `retry_after` agree; the quota answer adds `upgrade`. |
| `502` | `generation_failed` | The lane could not start the job. Nothing charged; retry in a minute. |
| `503` | `not_configured` | No free 3D lane is available on this deployment right now. |
| `503` | `lane_timeout` | The lane took too long to accept the job. `Retry-After: 10`. |

`GET /api/3d/generate?job=<id>`:

| Status | `error` | When |
|--------|---------|------|
| `200` | (none) | `status` `pending` (`state` `queued` or `running`), `done`, or `error` (`state` `failed`). |
| `400` | `missing_job` | No `job` parameter. `field: "job"`. |
| `400` | `invalid_job` | The value is not shaped like a job token. `field: "job"`. |
| `404` | `job_not_found` | Never issued here, or expired. |
| `429` | `rate_limited` | Polling too fast. `Retry-After` and `retry_after` agree. |
| `503` | `not_configured` | The lane holding this job is not available on this deployment right now. |

Any other method answers `405` with `error` `method_not_allowed` and an `Allow` header. A
well-formed prompt never returns `500`.

### CORS: calling from a browser

The endpoint is public, so any origin may call it from a browser:
`Access-Control-Allow-Origin: *` on every answer, and preflights (`OPTIONS`)
answer `204` allowing `Authorization`, `Content-Type` and `Idempotency-Key`.
Credentials are never shared with another origin: there is no
`Access-Control-Allow-Credentials`, so a page on another site cannot use a
visitor's three.ws cookie and must send its own API key as a bearer token (keep
that key on your server, or use a key you are comfortable exposing). The
throttle and replay headers (`Retry-After`, `RateLimit-*`,
`Idempotent-Replayed`, `WWW-Authenticate`) are exposed to scripts.

### curl: end to end

```bash
# 1. Submit a prompt (key from https://three.ws/dashboard/api-keys)
curl -s -X POST https://three.ws/api/3d/generate \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $THREE_WS_API_KEY" \
  -d '{"prompt":"a small ceramic robot figurine"}'

# → { "status": "pending", "job": "f1...", "poll": "/api/3d/generate?job=f1..." }
#   (or { "status": "done", "glbUrl": "..." } if it finished inline)

#    Add -H "idempotency-key: $(uuidgen)" to make a retry of this call safe.

# 2. Poll until done, then download the GLB at the glbUrl you were handed
curl -s 'https://three.ws/api/3d/generate?job=f1...'
# → { "status": "done", "glbUrl": "https://<object-store>/forge/<hash>/<id>.glb", ... }

curl -sL -o model.glb '<the glbUrl from step 2>'
```

The `glbUrl` is a real, durable GLB: open `viewerUrl` in a browser to inspect it,
or load `model.glb` in any glTF-capable engine (three.js, Babylon, Unity, Godot,
Blender).

`viewerUrl` (`https://three.ws/viewer?src=<https GLB url>&title=<label>`) is more
than a preview. Its "Do more with this model" panel funnels the model into the
rest of the platform: Pose Studio (`/pose?src=`, shown when the GLB carries a
skeleton), material restyling (`/restyle?url=`), Scene Studio (`/scene?model=`),
Parts Studio (`/compose?glb=`), AR placement (`/ar?src=`), a pump.fun coin
launch pre-filled with a rendered snapshot of the model, and a copyable embed
iframe. The viewer page itself is embeddable on any site: it is served with
`frame-ancestors *`, so an `<iframe src="https://three.ws/viewer?src=...">` works
anywhere.

### Will it simulate? (free)

`inspect` tells you what the mesh contains. It does not tell you whether a
physics engine could use it, which is a different question with different
answers: a mesh can be small, clean, and beautifully textured and still be an
open shell that sinks through a floor.

```bash
curl "https://three.ws/api/sim-readiness?src=https://three.ws/avatars/cesium-man.glb"
```

Returns one of four verdicts (`simulation_ready`, `needs_scale`,
`needs_repair`, `unusable`) with the measurements behind it: watertightness and
winding, real-world extents in meters, exact volume, centroid and inertia tensor
at unit density, and how well a single convex hull approximates the shape. Free,
no account, cached by content hash, and available to agents as the
`grade_sim_readiness` MCP tool. Grading by `?src=` is capped at 30 per five
minutes per address (the `429` carries `Retry-After`); `?hash=` lookups of an
already-graded model are not capped, so grade once and reuse hashes. Full reference: [Simulation
readiness](/docs/sim-readiness).

### Upgrade path

| Need                                   | Endpoint                              |
|----------------------------------------|---------------------------------------|
| Free draft geometry from a prompt      | `POST /api/3d/generate` (this page)   |
| Higher polygon budgets + PBR textures  | Forge Pro: `POST /api/x402/forge`    |
| Animation-ready rigged character       | Rigged Avatars: `POST /api/forge?action=rig` |

---

### Prompt art direction (the `director` pass) and brand marks

Text→3D runs text→image→mesh, so prompt quality decides mesh quality. Two
layers improve it, both shared across every generation surface (the studio MCP
tools, the paid REST twin, and this lane):

**The art director.** On `POST /api/forge`, an IBM Granite "art director"
pass runs **by default** on every text prompt (pass `director: false` to skip
it) and rewrites your rough idea into one information-dense spec before
generation: the single subject and its silhouette, its construction and part
joins, per-part PBR material cues, one held art style, fine surface detail,
and composition constraints tuned for clean image→mesh reconstruction
(centered, isolated, no text, no collage). It is fail-soft: if the director
LLM is unavailable, or its reply fails the safety check (empty, over the
1000-character prompt ceiling, unfinished, carrying a link, or no richer than
what you typed), the raw prompt proceeds untouched and the run receipt names
the reason. The director is asked to stay under 90 words so a spec fits the
ceiling. The prompt specs live in one
module, [api/_lib/forge-director-prompts.js](../api/_lib/forge-director-prompts.js)
(`MESH_DIRECTOR` for objects and props, `AVATAR_DIRECTOR` for rig-ready
humanoids), so the free and paid lanes cannot drift apart.

**The brand-mark lexicon.** Neither the director LLM nor the image model
reliably knows what a niche brand mark looks like, so "pumpfun logo" used to
reconstruct as a generic badge covered in garbled lettering. Prompts that are
essentially "<known brand> logo" (or the bare brand name) now resolve
deterministically
([mcp-server/src/tools/_logo-lexicon.js](../mcp-server/src/tools/_logo-lexicon.js),
`resolveLogoPrompt`): the lexicon returns a concrete geometric description of
the real mark, written so the image model draws shapes and never letterforms
(rendered text reconstructs as noise, so the emitted spec never contains the
brand name itself). Marks with a pre-rendered reference view under
`public/marks/` skip the text→image gamble entirely and submit image→3D
against the reference. Anything more specific than brand-plus-mark words falls
through to the director, whose instructions carry the same brand-mark
directive. The lexicon currently covers pump.fun and the major-chain marks.

Tests: [tests/api/forge-director.test.js](../tests/api/forge-director.test.js),
[tests/api/logo-lexicon.test.js](../tests/api/logo-lexicon.test.js).

---

## Forge Pro — paid quality tiers (`/api/x402/forge`)

**`POST /api/x402/forge`** — the pay-per-call twin of the free draft lane. Same
inputs (a text prompt, or up to six reference photos of one object), but you pick
a **quality tier**, and you pay per generation in USDC over
[x402](https://x402.org) — no API key, no account, no signup. This is the only
real text→3D / image→3D generation on any agent marketplace, so it's built for
autonomous buyers: production **game assets**, **NFT collections**, **3D scenes**,
and **product visualization**.

### Who uses this, and why

An agent that has already proven the concept on the free draft lane, and now needs
a shippable asset. It calls `POST /api/x402/forge`, pays the tier price, and gets
back a job token it polls **for free** — the same poll path the free lane uses. It
picks us because there is no other keyless, pay-per-call 3D generator: no account
to create, no monthly plan, no key to provision — just one USDC payment per model.

### Quality tiers

| Tier       | Price (USDC) | Geometry            | Textures            | Best for                          |
|------------|--------------|---------------------|---------------------|-----------------------------------|
| `draft`    | **$0.05**    | ~12k tris, low-poly | baked, 1K           | Blockout, iteration, previews     |
| `standard` | **$0.15**    | ~30k tris, balanced | baked, 2K           | The default for most assets       |
| `high`     | **$0.50**    | ~200k tris, max     | **PBR + HD**, 4K    | Hero assets, product/NFT renders  |

Every tier ships a textured mesh; the ladder is bake resolution plus, at `high`,
full PBR material channels rather than a single baked colour map.

Prices are the flat per-call retail price and are the single source of truth in
[`api/_lib/forge-tiers.js`](https://github.com/nirholas/three.ws/blob/main/api/_lib/forge-tiers.js);
the `402` challenge quotes the exact price for the tier you request. Ops can tune a
tier at deploy time without touching settlement.

### How to call it

1. **Discover the price (free, no payment).** `GET /api/x402/forge` returns the
   per-tier USDC catalog so an agent can budget before paying:

   ```bash
   curl -s https://three.ws/api/x402/forge
   # → { "route": "/api/x402/forge", "pricing_usdc": [
   #      { "tier": "draft", "price_usdc": "0.05" },
   #      { "tier": "standard", "price_usdc": "0.15" },
   #      { "tier": "high", "price_usdc": "0.50" } ], … }
   ```

2. **Request a generation.** `POST` the prompt (or `image_urls`) and the tier. With
   no `X-PAYMENT` header you get a `402` challenge quoting the Solana USDC price;
   pay it with any x402 client and retry with the payment header.

   ```bash
   # text → 3D
   curl -s -X POST https://three.ws/api/x402/forge \
     -H 'content-type: application/json' \
     -d '{"prompt":"a brass steampunk owl, full body","tier":"standard"}'

   # image → 3D: up to six public https views of ONE object (omit prompt)
   curl -s -X POST https://three.ws/api/x402/forge \
     -H 'content-type: application/json' \
     -d '{"image_urls":["https://example.com/owl-front.png","https://example.com/owl-side.png"],"tier":"high"}'
   ```

3. **Poll for free.** The paid call returns a job token; poll it on the free,
   provider-aware endpoint until the GLB is ready:

   ```json
   { "job_id": "f1.eyJ…", "status": "queued", "poll_url": "/api/forge?job=f1.eyJ…",
     "mode": "text_to_3d", "tier": "standard", "backend": "nvidia",
     "eta_seconds": 22, "price_usdc": "0.15" }
   ```

   ```bash
   curl -s 'https://three.ws/api/forge?job=f1.eyJ…'
   # → { "status": "done", "glb_url": "https://<object-store>/forge/<hash>/<id>.glb", … }
   ```

   A synchronous lane can finish inside the submit call and return `status: "done"`
   with the `glb_url` already set. Jobs on our own GPU worker return a queued handle
   within seconds instead, so always be ready to poll. A cold worker boot can add
   several minutes; honor `retry-after` and the `etaSeconds` hint.

### Payment & fairness

- **Solana mainnet USDC only.** Every quote on this route is a Solana `402`.
- **Submit before settle.** The generation job is submitted after payment is
  *verified* but before it *settles* — so if the generator can't accept the job,
  you are never charged.
- **Idempotent.** Retrying the same payment for the same body returns the same job
  token instead of generating (and charging) twice.

New here? Start on the **free** draft lane at
[`POST /api/3d/generate`](#text--3d-generation-free) — same prompt, zero cost — and
upgrade to a paid tier only when you need standard/high quality or image→3D.

---

## Inspect + validate + optimize (free)

**`GET /api/3d/inspect?url=<glb/gltf url>`** — inspect a model by URL.
**`POST /api/3d/inspect`** — `{ "url": "…" }` as JSON, **or** raw `.glb`/`.gltf`
bytes as the request body.

### Who uses this, and why

An autonomous agent handling a 3D asset — from a marketplace, a generation API,
or a user upload — needs to answer three questions before it commits to using
the file:

1. **Is it valid?** Is this actually a spec-compliant glTF/GLB, or a broken blob?
2. **How heavy is it?** Vertices, triangles, materials, textures, animations,
   extensions — the numbers that decide whether it's web/mobile-shippable.
3. **What should it fix first?** A prioritized, severity-ranked list of the
   fastest ways to make it smaller and faster.

One free call answers all three. It runs the official **Khronos glTF-Validator**
for the compliance verdict plus the same inspection core the platform's paid
pipelines use. Free on purpose: a validation utility drives trust and funnels
callers into the paid Forge Pro / Rigged Avatar / mesh-optimization tiers.

### Request

| Method | Input | Notes |
|--------|-------|-------|
| `GET`  | `?url=<https url>` | Public https URL of a `.glb`/`.gltf` model. |
| `POST` | `{ "url": "<https url>" }` (`application/json`) | Same, as a JSON body. |
| `POST` | raw `.glb`/`.gltf` bytes (`application/octet-stream`) | Upload a local model directly. |

Max size **32 MiB** (free tier) — larger files return `413`. URL fetches are
SSRF-hardened: only public hosts, no private/metadata addresses, redirects
re-validated per hop.

### Response

```json
{
  "url": "https://three.ws/avatars/cesium-man.glb",
  "valid": true,
  "stats": {
    "vertices": 3273,
    "triangles": 4672,
    "materials": 1,
    "textures": 1,
    "animations": 1,
    "extensions": [],
    "meshes": 1,
    "nodes": 22,
    "scenes": 1,
    "skins": 1,
    "joints": 19,
    "indexedPrimitives": 1,
    "nonIndexedPrimitives": 0,
    "extensionsRequired": [],
    "container": "glb",
    "generator": "glTF-Transform v4.4.0"
  },
  "sizeBytes": 438044,
  "recommendations": [
    {
      "severity": "info",
      "issue": "Model looks well-optimized for web delivery — no suggestions flagged.",
      "fix": "No action needed — the model is already well-suited for web delivery."
    }
  ],
  "validation": {
    "valid": true,
    "validatorVersion": "2.0.0-dev.3.10",
    "numErrors": 0,
    "numWarnings": 1,
    "numInfos": 0,
    "numHints": 0,
    "issues": [
      {
        "code": "NODE_SKINNED_MESH_NON_ROOT",
        "message": "Node with a skinned mesh is not root. Parent transforms will not affect a skinned mesh.",
        "severity": "warning",
        "pointer": "/nodes/2"
      }
    ],
    "truncated": false
  },
  "ts": "2026-08-15T06:37:05.768Z"
}
```

That is the verbatim response for the URL in the curl block below, so you can
diff your own call against it.

`recommendations` is ordered **most severe first** (`critical` → `warn` →
`info`); each item is a `{ severity, issue, fix }` triple: the problem and the
concrete action. `valid` reflects the glTF-Validator's error count, so a model
can be `valid: true` and still carry warnings, as this one does. `validation.issues`
carries those individual findings (`truncated` says whether the list was cut).

### curl

```bash
# Inspect a remote model by URL
curl "https://three.ws/api/3d/inspect?url=https://three.ws/avatars/cesium-man.glb"

# Same, via JSON body
curl -X POST https://three.ws/api/3d/inspect \
  -H 'content-type: application/json' \
  -d '{"url":"https://three.ws/avatars/cesium-man.glb"}'

# Upload a local file directly
curl -X POST https://three.ws/api/3d/inspect \
  -H 'content-type: application/octet-stream' \
  --data-binary @my-model.glb
```

### States & errors

Every failure maps to a specific status — never `500` on a well-formed request.

| Situation | Response |
|-----------|----------|
| No `url` and no uploaded body | `400 missing_url` |
| Malformed URL / private/blocked host | `400 invalid_url` |
| Bytes are not a parseable glTF/GLB | `400 invalid_model` |
| Empty `POST` upload | `400 empty_body` |
| Model over the 32 MiB cap | `413 too_large` |
| Per-IP budget exhausted | `429 rate_limited` + `Retry-After` |
| Source URL didn't return the model | `502 fetch_failed` + retry hint |

### Upgrade path

When the report says "optimize," the paid pipelines do the work: **Forge Pro**
(higher-quality generation), **Rigged Avatars** (auto-rigging), and the x402
mesh-optimization routes. See
[`/.well-known/x402.json`](https://three.ws/.well-known/x402.json).

---

## Diff two models (free)

**`GET /api/3d/diff?a=<url>&b=<url>`** or **`POST /api/3d/diff`** with
`{ "a": "<url>", "b": "<url>", "format": "json" }`. Compares a baseline and a
candidate glTF/GLB (public https URLs, 32 MiB each) and reports what changed in
geometry, hierarchy, materials, textures, skeletons and animation clips, with
rename and move detection. The JSON carries a top-level `severity`
(`none`, `cosmetic`, `minor`, `major`, `breaking`) to gate a build on;
`format=markdown` returns a pull-request-ready report and `format=text` a
terminal report. The engine is the `@three-ws/glb-diff` package, the same code
the `/diff` page runs.

```bash
curl "https://three.ws/api/3d/diff?a=https://three.ws/avatars/cesium-man.glb&b=https://three.ws/avatars/cesium-man.glb&format=text"
```

## Printing (free)

Two further catalog entries turn a model into a physical object.
`POST /api/print/quote` returns a printability report (closed solid, wall
thickness, volume, a 0-100 score) and, when you pass a `materialId`, an
itemized quote with a signed token. `POST /api/print/prepare` repairs the mesh
and writes an STL, a 3MF and the repaired GLB. Both are free. The quote needs no
key; preparing writes new files, so it needs an account (`Authorization: Bearer
<key>`). Ordering is paid. See [Materialize](/docs/materialize).

## Acting for X users (service credentials)

A bot that makes models for many people with one three.ws API key (the
"Forge in X Chat" DM bot is the first) can name the X user each request is
for. Every model is then attributed to that person, counted against their own
daily allowance, listable and deletable per person, and handed over to them
when they sign in with X.

### Setup (operator)

| Env var | Meaning |
| --- | --- |
| `FORGE_SERVICE_ACCOUNT_IDS` | Comma-separated three.ws user ids (uuids) allowed to act for X users. Anything that is not a uuid is ignored. Empty means nobody may. |
| `FORGE_X_SUBJECT_DAILY` | Generations per X user per UTC day, on top of the account's own limits. Default `10`. |

Make a dedicated account for the bot, create an API key for it at
`/dashboard/api-keys`, put the account's id in `FORGE_SERVICE_ACCOUNT_IDS`, and
apply the migration `api/_lib/migrations/20261218120000_forge_creations_acting_for.sql`
before setting the env var.

### The header

```
Authorization: Bearer sk_live_...           (the service account's key)
x-three-acting-for: x:44196397              (x: and the numeric X user id, 1 to 20 digits)
```

- Accepted only with an API key or OAuth bearer of an account in
  `FORGE_SERVICE_ACCOUNT_IDS`. From anyone else, a cookie session included:
  `403 acting_for_not_allowed`. The platform secret path (`x-forge-seed`) does
  not use it.
- A malformed value from an allowed caller: `400 invalid_acting_for`.
- Honoured on `POST /api/forge` (generate and `?action=rig`) and
  `POST /api/forge-iterate` (forwarded to the inner generation). Every other
  creation surface that requires an account validates it the same way.
- The creation is owned by the service account, records `acting_for` (for
  example `x:44196397`), and is born `unlisted` whatever `visibility` the body
  asked: viewable at its `/m/<id>` link, never in public lists.
- Cached results, in-flight coalescing, the waiting line and
  `Idempotency-Key` are scoped per X user, so two people behind one key never
  receive each other's model or job.

### Per-X-user daily allowance

Each generation, rig and shape-changing iteration counts one against the X
user's bucket for the current UTC day (`FORGE_X_SUBJECT_DAILY`). Over it:

```
HTTP/1.1 429
Retry-After: 5400
{ "error": "subject_quota_exceeded", "subject": "x:44196397", "limit": 10,
  "retry_after": 5400, "resets_at": "2026-12-19T00:00:00.000Z", "message": "..." }
```

A request that delivers nothing (any 4xx or 5xx), and a job that fails on a
later poll, hands the charge back, exactly like the account's own allowance.
The account's hourly and daily limits still apply to the whole service.

### List one X user's models

`GET /api/forge/acting-for?subject=x:<id>&limit=<1..50>` (service credential
only, default limit 20):

```json
{ "creations": [ { "id": "uuid", "prompt": "a red fox", "status": "done",
  "glb_url": "https://...", "preview_image_url": "https://...",
  "share_url": "https://three.ws/m/uuid", "created_at": "2026-12-18T12:00:00.000Z",
  "backend": "trellis", "tier": "standard" } ] }
```

Newest first; only rows the calling account owns with that exact subject.
Superseded failover attempts are left out. A claimed model leaves this list.
Errors: `401 sign_in_required`, `403 acting_for_not_allowed`,
`400 invalid_acting_for`, `400 invalid_limit`.

### Delete one X user's model

`DELETE /api/forge-creation?id=<uuid>` with the service key and
`x-three-acting-for` deletes the model (files and CDN copies included) only when
the caller owns it and its `acting_for` equals the header. Anything else answers
the same `404 { "deleted": false, "error": "not_found" }` as an id that does
not exist.

### Hand the models over: claim

`GET /api/forge/claim-x` answers `{ "pending": n, "x_linked": bool }`.
`POST /api/forge/claim-x` moves every model a service account made for the X
id linked to the signed-in account into that account, clears `acting_for`, and
answers `{ "claimed": n }`. Repeating it answers `{ "claimed": 0 }`.

- Signed-in browser sessions only, with the CSRF token
  (`GET /api/csrf-token`, sent as `x-csrf-token`). A bearer gets `401`.
- The X id is read only from the account's own X link: Sign in with X
  (`user_identities`) or a live X connection (`social_connections`). A body or
  query naming an X id is ignored.
- No X link: `409 x_not_linked` with `sign_in_url` (Sign in with X, back to the
  claim page) and `connect_url` (link X to the account you are signed in to).

**Claim link for the bot to send:**

```
https://three.ws/api/auth/x/login?next=%2Fx%2Fclaim%3Ffrom%3Dxchat
```

Sign in with X signs the person in to the account that holds their X id (a new
one on first use), then lands on `/x/claim?from=xchat`, which calls
`POST /api/forge/claim-x` on arrival and shows how many models moved. `next` is
kept in the HMAC-signed state cookie and must be a same-origin path, or the
person lands on `/dashboard`.

### Threat model

- The subject is a claim the bot makes, not a proof. Only allowlisted service
  accounts can make it, and only through a bearer credential, so a browser
  cannot be tricked into speaking for anyone (cookie sessions are refused).
- Listing and deleting are scoped to rows the calling service owns with that
  exact subject. A wrong subject, another service's row and a human's row all
  answer like a missing id, so ids and subjects cannot be probed.
- A model leaves the service account only through the claim, which takes the
  X id from the claimer's own OAuth-verified X link. Claiming another person's
  models means completing X OAuth as them.
- The claim moves only rows a service account still owns, in one UPDATE that
  Postgres re-checks per row, so concurrent claims move each model once and a
  human's model is never moved.
- A leaked service key can make models for, list and delete the models of any
  X user that are still unclaimed (never claimed ones), within the per-subject
  and account limits. Rotate it at `/dashboard/api-keys`; removing the account
  from `FORGE_SERVICE_ACCOUNT_IDS` stops all acting-for at once.
- The bot should send a random `x-forge-client` per job (used to poll it) and
  drop it and the returned `manage_token` once the job is done: both stay
  valid owner credentials for that one model after a claim.
- Nothing here logs a token or a header value; the claim writes one audit row
  (`forge:claim_x`) with the count and the subjects.

---

## Related

- [Cookbook](/cookbook) - runnable recipes built on these endpoints: a command-line client,
  a parallel asset-pack builder, an MCP server, and a CI quality gate
- [API Reference](/docs/api-reference) - the full three.ws HTTP API surface
- [3D Studio MCP endpoint](/docs/mcp-studio) - the same free generation lane as MCP tools
- [x402 Paid Endpoints](/docs/x402-endpoints) - the paid catalog Forge Pro belongs to
- [Image to 3D](/docs/image-to-3d) - the photo-input reconstruction pipeline
- [Simulation readiness](/docs/sim-readiness) - the free physics grade: whether a solver can consume the mesh you just made
