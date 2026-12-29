# Agent Identity Studio: a brand brief becomes a 3D identity

The Agent Identity Studio takes an agent's name and a plain-language brand brief and returns a complete visual identity: a rigged, animation-ready GLB avatar, a square profile picture that stays legible at thumbnail size, and a set of posed, studio-lit full-body renders. No manual modelling.

Page: [/agent-identities](https://three.ws/agent-identities) (the showcase) · Endpoint: `https://three.ws/api/okx/3d/identity-studio`

> Price and payment terms are in the free service catalog at [`/api/okx/3d/catalog`](https://three.ws/api/okx/3d/catalog). This page covers what the pipeline does between the brief and the deliverables, what the showcase page shows, and the shape of the job API.

## Why it exists

An agent on a marketplace is a row of text next to an empty avatar slot. Text-to-3D alone does not fix that: a raw generated mesh has no skeleton, so it cannot be posed or animated, and a marketplace avatar slot wants a square crop framed on the face, not a full-body shot shrunk to 128 pixels. The Identity Studio is the whole path in one call: prompt shaping, mesh generation, humanoid auto-rig, pose selection, rendering, cropping, and hosting. What comes back is usable in the avatar slot, in a three.ws scene, in a game engine, in any glTF runtime.

## What gets generated

One completed job produces:

| Deliverable | Detail |
| --- | --- |
| `pfp.url` | Square PNG, 1024 px, head and shoulders, composited on a studio backdrop |
| `pfp.preview_128_url` | The same crop at 128 px, for thumbnail and avatar slots |
| `full_body[]` | Three 1024x1280 (4:5 portrait) renders, one per pose, same backdrop and lighting |
| `rigged_glb_url` | The avatar with a humanoid skeleton and skin weights |
| `mesh_glb_url` | The unrigged generated mesh, kept so a rig hiccup never loses the generation |
| `viewer_url` | Deep link into the three.ws [viewer](./viewer.md) for the rigged GLB |
| `pose_studio_url` | Deep link into the [Animation Studio](./animation-studio.md) for the rigged GLB |

Every render is served from a public URL. Download the files you want to keep.

## The brief-to-identity flow

### 1. Shape the brief into a generation prompt

A brand brief is not a visual subject. "A meticulous on-chain accounting agent that reconciles wallets" describes behaviour; a text-to-3D encoder needs a body, an outfit, materials, and a colour palette. So the brief is first rewritten by an LLM art director, instructed to describe a *single* full-body humanoid character in a standing neutral pose on a plain background, always in English regardless of the brief's language, with no scene, no held props, no text or logos.

The director is fail-soft. If no provider answers, or the completion comes back empty or out of range, the pipeline falls back to a deterministic template that leads with the style hints (the actual visual direction) and reduces the brief to its first sentence, handling both Latin and CJK sentence punctuation. It never fabricates a subject, and it never leaves a dangling comma or a half word at a cut. The response reports which path was taken as `directed: true | false`, and always returns the exact `prompt` that was sent.

Two hard limits, both visible in the response:

- A brief longer than 2000 characters is truncated, and every response carries `brief_truncated: true` plus a note.
- The final generation prompt is clamped to 300 characters at a word boundary. In testing, prompts around 250 characters generated cleanly while prompts around 430 characters failed.

### 2. Generate the mesh

The shaped prompt goes to the generation lane at `/api/forge` with a 3:4 aspect ratio. The resulting models are born unlisted rather than landing in the public showcase. A `reference_image_url`, when supplied, is passed as an image input so the look is guided by the picture. The free lane can complete synchronously and hand back the finished GLB in the submit response, in which case the job jumps straight to rigging; other backends return a job handle to poll.

### 3. Auto-rig to a humanoid skeleton

The generated GLB is submitted to `/api/forge?action=rig`, which adds a humanoid skeleton and skin weights. Unlike the generic avatar service, there is no humanoid gate here: the subject is humanoid by construction, because the prompt shaping forced it. That matters, because an identity brief ("a finance data agent") almost never names a humanoid subject on its own.

### 4. Plan the poses

The render plan is derived deterministically from the job id (a SHA-256 seed), so the same job always renders the same poses, while different jobs vary:

- **The PFP pose is pinned** to `contrapposto`, a neutral standing preset, at a 14 degree camera orbit. The head crop below assumes the top of the model's alpha bounding box is the head, which a raised-arm pose would break.
- **Three full-body poses** are drawn without replacement from a shortlist that reads well as a brand identity: `hands-on-hips`, `relaxed`, `wave`, `salute`, `point`, `fighting-stance`, `walk-step`, `flex`. Their camera orbits are 0, 24, and -18 degrees, so the three shots are visibly different framings rather than the same photo three times.

### 5. Render and composite

Each pose is rendered at 1600x1600 with a transparent background through `/api/render/avatar-clip`, then composited:

1. Trim the render to the model's alpha bounding box. Every crop calculation keys off those real dimensions, not the canvas.
2. **PFP:** take a square from the top of the trimmed body whose side is 36% of the body height (clamped to the body width so a narrow model is never over-cropped), centre it horizontally, and place it on the backdrop with 8% breathing room so the head does not kiss the frame. Output 1024 px, plus a 128 px resize.
3. **Full body:** scale the trimmed model to fit 82% of the frame width and 90% of its height, and centre it in a 1024x1280 portrait frame.

The backdrop is a neutral dark radial gradient.

## The job model

The lifecycle is poll-driven:

- `create_identity` validates the input, submits generation, and returns a signed job token. Validation, including fetching a supplied `reference_image_url`, happens **before** the transport settles the payment.
- Each free `identity_status` poll advances the job by exactly **one bounded step**: a single upstream poll, or one render. Polling is what drives the job forward. Poll roughly every 5 seconds; typical time to `done` is 3 to 6 minutes.
- Stages run in order: `generate`, `rig`, `render`, `done` (or `failed`).

The buyer pays for deliverables, not for a retry:

- A failed `generate` or `rig` stage clears its job handle and **retries free** on the next poll, up to 3 total attempts. A failed render re-runs the same render on the next poll (the cursor does not move).
- Backpressure is not failure. A rate-limited upstream consumes no retry attempt: the job parks until `retry_after` elapses (default 30 seconds, capped at 5 minutes) and a later poll resubmits.
- A `not_configured` error (the lane itself is down) is terminal, and so is an exhausted retry budget. Either way `status` becomes `failed` and `last_error` carries the last actionable message.

## The API

The endpoint is an A2MCP service: MCP Streamable HTTP, JSON-RPC `tools/call` over `POST`, with `GET` serving the discovery challenge and `DELETE` terminating a session. Three tools:

| Tool | Price | What it does |
| --- | --- | --- |
| `getting_started` | free | Server overview: tools, prices, access rules, links |
| `create_identity` | $1.50 | Accepts the job. Arguments: `agent_name` (required, up to 80 chars), `brief` (required), `style_hints`, `reference_image_url` |
| `identity_status` | free | Advances the job one step and reports progress or deliverables |

`create_identity` returns immediately with the job handle:

```json
{
  "ok": true,
  "job_id": "<signed job token>",
  "status": "running",
  "stage": "generate",
  "eta_seconds": 300,
  "poll_tool": "identity_status",
  "brief_truncated": false
}
```

`identity_status` is free, unauthenticated, and needs nothing but the job token (it is the only thing required to read a job, so keep it private). The token carries no
expiry. While running:

```json
{
  "job_id": "<signed job token>",
  "status": "running",
  "stage": "render",
  "progress": { "steps": ["generate", "rig", "render", "done"], "renders_done": 2, "renders_total": 4 },
  "brief_truncated": false,
  "prompt": "<the exact prompt sent to the generator>",
  "directed": true
}
```

When `status` is `"done"`, the same body carries a `deliverables` object with the fields in the table above. When `status` is `"failed"`, it carries `last_error` as `{ stage, code, message, retrying }`.

Two free companion endpoints round out the surface: `GET /api/okx/3d/catalog` is the machine-readable service index, and `GET /api/okx/3d/health` probes every subsystem a paid identity job passes through (generation, renderer, storage, the animation clip lane, and the payment rail) with real requests rather than a static `ok`. Check it before you pay.

### The showcase feed

`GET /api/agent-identities` is a third free, public, unauthenticated endpoint: the finished work, so a buyer can see what $1.50 actually returns before spending it. The price it quotes comes from the live catalog, so it is the price the paid endpoint charges.

```bash
curl -s https://three.ws/api/agent-identities | jq '.service.priceUsd, .count, .identities[0].agentName'
```

```json
{
  "service": {
    "id": "identity-studio",
    "name": "Agent Identity Studio",
    "priceUsd": "1.50",
    "currency": "USDC",
    "endpoint": "https://three.ws/api/okx/3d/identity-studio",
    "tool": "create_identity",
    "docs": "https://three.ws/docs/okx-marketplace",
    "catalog": "https://three.ws/api/okx/3d/catalog"
  },
  "count": 4,
  "ready": 4,
  "identities": [
    {
      "slug": "ledgerlynx",
      "agentName": "LedgerLynx",
      "kind": "finance data agent",
      "brief": "A meticulous on-chain accounting agent…",
      "styleHints": "deep navy and silver palette…",
      "status": "ready",
      "pfp": { "url": "…/pfp-1024.png", "previewUrl": "…/pfp-128.png", "pose": "contrapposto" },
      "fullBody": [{ "url": "…/fullbody-1-walk-step.png", "pose": "walk-step", "width": 1024, "height": 1280 }],
      "riggedGlbUrl": "…glb",
      "viewerUrl": "https://three.ws/viewer?src=…",
      "poseStudioUrl": "https://three.ws/pose?src=…",
      "rigged": true,
      "joints": 52,
      "durationSeconds": 501,
      "completedAt": "2026-07-09T23:45:26.807Z"
    }
  ]
}
```

`status` is `ready` or `pending`: an entry whose pipeline run has not completed carries the brief but no deliverables, and the showcase page renders it as such rather than guessing from a missing field. Responses are cached at the edge for 10 minutes.

## The showcase page

[/agent-identities](https://three.ws/agent-identities) shows demo identities. Every entry is a real run of the same pipeline the endpoint executes, not a mock. The page reads them from `/api/agent-identities` (above).

Before a run is shown, its finished GLB is downloaded and checked for real rigging: at least one skin, at least 10 joints in total, and at least one mesh primitive carrying both `JOINTS_0` and `WEIGHTS_0`.

Each card shows the full-body hero shot with the PFP crop pinned over it, thumbnail buttons to switch poses, a verified-rig line (joint count, pipeline duration, render count), and a "View in 3D" button that swaps the still for the rigged GLB you can orbit. The 3D viewer is only fetched when someone asks for it. A model that errors, or that has not loaded after 30 seconds, becomes an alert with a "Try again" button and a link into the full viewer. A render that cannot be loaded is replaced by a labelled notice.

## Related

- [Forge](https://three.ws/docs/forge): the text and image to GLB generation pipeline this studio calls for the mesh and the auto-rig.
- [Animation Studio](./animation-studio.md): the `/pose` surface the `pose_studio_url` deep link opens.
- [Viewer](./viewer.md): the `/viewer` surface the `viewer_url` deep link opens.
- [MCP servers](https://three.ws/docs/mcp): the wider set of three.ws MCP endpoints this one follows the transport conventions of.
- [Avatar Engines Atlas](./avatar-engines.md): what engine families exist for building human avatars, and which of them are wired into the commercial pipeline.
