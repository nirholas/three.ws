# three.ws 3D Studio — free MCP endpoint

A free, non-crypto MCP server that turns a text prompt or an image into an
interactive, downloadable 3D model (GLB). It exposes **only** 3D-generation
tools: no payment, no wallet, no token. Making, rigging, refining or rendering a
model needs a free three.ws account (OAuth sign-in or an API key); job status,
the asset catalog and docs search stay open. New models are saved to that account
unlisted until you publish them. Built for the OpenAI ChatGPT App Directory and
any MCP client.

> The paid, crypto-enabled studio (per-call USDC via x402) is a separate server
> at `/api/mcp-3d`. This endpoint shares none of that surface.

## Connect

| | |
|---|---|
| **URL** | `https://three.ws/api/mcp-studio` |
| **Transport** | Streamable HTTP (JSON-RPC over `POST`) |
| **Auth** | Free three.ws account for the tools that make, rig, refine or render a model, or save a persona: OAuth 2.1 at `https://three.ws/api/mcp-studio?auth=oauth`, or `Authorization: Bearer <API key>` with a key from [/dashboard/api-keys](https://three.ws/dashboard/api-keys). Every other tool is open. |
| **Sign-in page** | [`https://three.ws/api/mcp-studio?connect`](https://three.ws/api/mcp-studio?connect) (and `/api/mcp-grok?connect`, `/api/mcp-chatgpt?connect`): the steps for Claude Code, Claude Desktop, Cursor, Grok and any other client. It is what a signed-out tool result sends a person to (`sign_in_url`, with the `?auth=oauth` URL as `server_url`), and what a browser gets on any of these URLs instead of the MCP endpoint's 405 |
| **Protocol** | MCP `2025-06-18` |
| **Manifest** | [`server-studio.json`](../server-studio.json) |

`GET` is intentionally not offered (no server-initiated stream); the server
answers every request synchronously over `POST`. `OPTIONS` is handled for CORS.

### ChatGPT (Apps SDK)

To add the studio to your own ChatGPT, follow [three.ws/chatgpt](https://three.ws/chatgpt): turn on developer mode (Settings, Apps, Advanced settings), create an app with the URL `https://three.ws/api/mcp-chatgpt?auth=oauth` and **OAuth** authentication, sign in to your free three.ws account when ChatGPT asks, then pick it from the **+** menu in a chat.

Three front doors serve the same tools over one handler
([`api/_mcp-studio/handler.js`](../api/_mcp-studio/handler.js)) and share one
generation quota:

| URL | Serves | Use it for |
|---|---|---|
| `https://three.ws/api/mcp-studio` | all twenty-nine tools (the 3D tools, the asset catalog, docs search, the anatomy tools, the persona tools, the 360-degree capture tools, saved workflows), both widgets | any MCP host, including a ChatGPT developer-mode connector |
| `https://three.ws/api/mcp-chatgpt` | the eight 3D tools and the model viewer | adding three.ws to your own ChatGPT (step-by-step at [three.ws/chatgpt](https://three.ws/chatgpt)), and the ChatGPT plugin directory listing |
| `https://three.ws/api/mcp-grok` | all twenty-nine tools, every call answered within 40 s, quota per MCP session; signed in, also the account's agent tools | Grok Bot, Grok connectors and the xAI Responses API ([guide](./grok.md)) |

The ChatGPT surface leaves out the three catalog tools and `search_docs`, which keeps that listing's reviewed tool set unchanged, and the three persona tools, because their widget
frames the hosted embodiment page, which needs `frameDomains`. OpenAI's app
guidelines reserve frame domains for embedding an essential third-party
experience and say those apps "are often not approved for broad distribution";
framing our own page is not that case. `SURFACES` in
[`api/_mcp-studio/dispatch.js`](../api/_mcp-studio/dispatch.js) is the single
definition of what each door advertises.

Add either connector with **OAuth** authentication on the `?auth=oauth` form of
its URL (for example `https://three.ws/api/mcp-chatgpt?auth=oauth`), so the host
signs you in before the first call. A connector added with **No authentication**
still lists every tool, but a tool that makes a model answers with a sign-in
result: its `structuredContent` carries `reason: "sign_in_required"`,
`sign_in_url` and `api_keys_url`, and `_meta["mcp/www_authenticate"]` holds the
challenge ChatGPT turns into a "Connect your account" prompt. Each tool declares
this up front in `securitySchemes`: `oauth2` (scope `avatars:write`) on the tools
that make, rig, refine or render a model and on `create_agent_persona`, `noauth`
on the rest. Each generation tool renders its
result inline in an interactive 3D viewer widget
(`ui://widget/three-studio-model.html`); on `/api/mcp-studio` the persona tools
also render a living agent body in their own widget
(`ui://widget/three-studio-persona.html`). The model viewer's `openai/widgetCSP`
allowlists exactly two origins, `https://three.ws` and the model-viewer CDN,
because the widget re-serves every off-origin GLB through `/api/glb` and every
poster through `/api/img`. ChatGPT enforces that CSP, and its review flags
wildcard or unused domains.

**Read-only grants.** The three.ws consent screen lets a user untick "Create
and update avatars", which grants the connector `avatars:read` and `profile`
without `avatars:write`. That choice is enforced: an OAuth token without
`avatars:write` can still call every read tool (catalog search, docs, job and
persona lookups, `look_at_model`, the pano status and list tools), but a tool
that creates or saves anything answers with `structuredContent.reason:
"insufficient_scope"`, `required_scope: "avatars:write"`, and a
`_meta["mcp/www_authenticate"]` challenge carrying `error="insufficient_scope"`
so the host can ask for the wider grant. Nothing is generated or billed on that
path. API keys keep their own key scopes and are not affected. Muse's guideline
3.1 asks for exactly this read-only option; see
[muse-connector.md](muse-connector.md).

### Any MCP client

```bash
curl -s https://three.ws/api/mcp-studio \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Listing tools needs no key. To call a tool that makes a model, add
`-H "authorization: Bearer $THREE_WS_API_KEY"` with a key from
[/dashboard/api-keys](https://three.ws/dashboard/api-keys).

### Connector URL for cloud agents (install tokens)

Grok Bot, the xAI Responses API and other hosted agents call MCP from their
vendor's cloud, so every user of one agent reaches three.ws from the same few
IPs. Keyed per IP, they would all share one free quota. An **install token**
gives one installation its own request quota, free and anonymous: no account,
no key. A token is not a sign-in: the tools that make a model still need the
connector signed in to an account (OAuth or an API key), and their generation
caps then key on that account.

1. Mint a token (or click **Generate my connector URL** on
   [/connect](/connect?server=three-ws-studio) with the free studio selected):

   ```bash
   curl -s -X POST https://three.ws/api/mcp-studio/install
   ```

   ```json
   {
     "token": "tws_tmlst1_a2b4b...",
     "created_at": "2026-10-08T19:29:13.000Z",
     "connector_url": "https://three.ws/api/mcp-studio?install=tws_tmlst1_a2b4b...",
     "connector_urls": {
       "studio": "https://three.ws/api/mcp-studio?install=tws_tmlst1_a2b4b...",
       "grok": "https://three.ws/api/mcp-grok?install=tws_tmlst1_a2b4b...",
       "chatgpt": "https://three.ws/api/mcp-chatgpt?install=tws_tmlst1_a2b4b..."
     },
     "limits": { "generations_per_minute": 4, "generations_per_hour": 30, "requests_per_minute": 300 },
     "note": "Keep this URL private: anyone holding the token spends its budget. It never expires and unlocks no account or payment."
   }
   ```

2. Add the connector with that URL, signed in with OAuth or an API key so its
   generation tools work. The same token works on every studio door; Grok Bot
   users want the `grok` URL.

How it behaves:

- The transport cap keys on the token instead of the IP. Two tokens from one
  IP have independent request budgets. The generation caps key on the signed-in
  account, never on a token.
- A missing, malformed or forged token is ignored and the request keys exactly
  as it would without one (per IP, or per ChatGPT user / MCP session on those
  doors).
- Minting is limited to 10 tokens an hour per IP, and every token-keyed caller
  still shares the per-IP pool (300 generations an hour) and the platform-wide
  breaker, so tokens add per-caller fairness, never extra total GPU budget.
- A token is self-authenticating (an HMAC over its mint time and a random
  nonce, keyed by `MCP_INSTALL_SECRET`, else `JWT_SECRET`), so nothing is stored
  and verifying one costs no database round trip. It unlocks no tool, account
  or payment; it is only a rate-limit identity, and request logs redact it.

`node scripts/probe-mcp-install-tokens.mjs --base <origin>` mints two tokens,
spends the first token's per-minute burst with concurrent renders and shows the second still admitted, end to end.

### ChatGPT custom GPT (Actions)

The same free lane also ships as a REST Actions surface for the **"three.ws 3D
Studio"** custom GPT: `POST /api/3d/studio` submits a prompt and
`GET /api/3d/studio?job=<id>` polls it, with an age-13+ safety gate and
store-clean responses (model URLs and job state only). The machine-readable
contract is the OpenAPI schema the platform serves at
[`https://three.ws/.well-known/3d-studio-openapi.yaml`](../public/.well-known/3d-studio-openapi.yaml),
which is what the custom GPT imports; the same endpoint is written up in prose in
the [API reference](./api-reference.md). Use the MCP connector above when you
want inline 3D widgets; the custom GPT covers plans without connector support.

How AR rides both ChatGPT surfaces (the `arUrl` contract, the device-aware
launcher, living avatars, link unfurls) is documented end to end in
[AR in ChatGPT](./chatgpt-ar.md).

## Tools

`tools/list` on the studio door returns **twenty-nine** tools on the full surface (eight on the ChatGPT surface), and they split eleven ways:

- **Six generation tools** (`forge_free`, `text_to_avatar`, `mesh_forge`,
  `rig_mesh`, `forge_avatar`, `refine_model`), in the table below. Each takes an
  optional [`idempotency_key`](#retries-and-idempotency_key).
- **One job status tool**, [`get_job`](#job-status-get_job), for agents.
- **One collector**, `check_job`, also in the table below.
- **One inspector**, `look_at_model`, also in the table below.
- **One reviewer**, `critique_model`, also in the table below ([3D critique](./3d-critique.md)). Full and Grok surfaces only.
- **Three asset catalog reads** (`search_catalog`, `get_catalog_item`,
  `get_item_source`), in **Ready-made assets** below.
- **One documentation search** (`search_docs`), in **Documentation search** below.
- **Four anatomy tools** (`anatomy_spec_guide`, `anatomy_publish`, `anatomy_get`,
  `anatomy_search`) write, publish and read an interactive machine cutaway
  ([Anatomy](./anatomy.md)). Full and Grok surfaces only.
- **Three persona/embodiment tools** (`create_agent_persona`,
  `get_agent_persona`, `persona_say`), in the **Embodiment** section further down.
- **Five 360 capture tools** (`pano_capture_start`, `pano_capture_status`,
  `pano_capture_list`, `pano_scene_create`, `pano_scene_status`), in
  [360 capture](#360-capture) below. Full and Grok surfaces only, signed-in callers only.
- **Three saved-workflow tools** (`list_workflows`, `run_workflow`,
  `workflow_run_status`) run a workflow saved at /forge/workflows headless, in
  one call ([Run from MCP](./forge-workflows.md#run-from-mcp)). Full and Grok
  surfaces only, signed-in callers only.

All twenty-nine are free of charge (a workflow run's steps count against the
account's own allowance, as on the page). The six generation tools, `look_at_model`,
`critique_model`, `create_agent_persona` and the workflow tools need a signed-in account (see **Auth** above); the rest
need no key. `/api/mcp-chatgpt` lists eight of them: the
six generation tools, `check_job` and `look_at_model`, without `get_job`, the
catalog reads, `search_docs`, `critique_model`, the persona tools or the workflow tools.

The six generation tools run operator-funded on the platform's own generation
pipeline. Annotations: `readOnlyHint:false`, `destructiveHint:false`,
`idempotentHint:false`, `openWorldHint:true` (work runs against external model
APIs; nothing is ever modified or deleted). `check_job` reads like a status probe
but is not one, and its annotations say so (`readOnlyHint:false`,
`idempotentHint:false`): the FIRST check that finds a job finished materializes
the creation, copying the model into our storage, recording the row and running
the quality gate, and it can route failed work to another provider. Later checks
of the same job are served from the done-frame cache, which is exactly why it is
not idempotent either. It still never counts against the generation quota.
`get_job` carries the same annotations, because its first look at a finished job
saves the model in the same way.
`look_at_model` is genuinely read-only and idempotent,
but it renders frames server-side, so it rides the same per-IP generation
quota as the six generators.
`critique_model` reviews with a read grant, but with `apply` or `fix` it makes
new model versions (never changing the one it was given), so its annotations are
`readOnlyHint:false`, `destructiveHint:false`, and running a fix on an OAuth
grant needs `avatars:write`. Reviews and fix runs have their own daily caps.

| Tool | Title | Input | Returns |
|---|---|---|---|
| `forge_free` | Generate a 3D model from text | `prompt`, `tier?`, `idempotency_key?` | GLB model |
| `text_to_avatar` | Generate a 3D avatar | `prompt?` / `image_url?`, `idempotency_key?` | GLB avatar |
| `mesh_forge` | Generate a 3D mesh (art-directed) | `prompt?` / `image_url?`, `idempotency_key?` | GLB mesh |
| `rig_mesh` | Rig a 3D model for animation | `glb_url`, `idempotency_key?` | rigged GLB |
| `forge_avatar` | Generate a rigged, animation-ready avatar | `prompt?` / `image_url?`, `allow_non_humanoid?`, `idempotency_key?` | rigged GLB avatar |
| `refine_model` | Refine a 3D model by describing a change | `glb_url`, `instruction`, `parent_prompt?`, `parent_lineage?`, `parent_index?`, `idempotency_key?` | refined GLB + version lineage |
| `get_job` | Get a 3D generation job | `job_id`, `refine?` | `status`, `progress`, `eta_seconds`; the model and its links when done; reason and remedy when failed |
| `check_job` | Check a pending 3D generation and collect it | `job_id`, `refine?` | GLB model, or an updated pending state |
| `look_at_model` | Look at a 3D model | `glb_url`, `views?` (up to 6 of `front`, `three-quarter`, `side`, `back`, `top`, `bottom`; default three-quarter, front, side, back), `size?` (128 to 1024 px, default 512) | rendered frames as images, plus geometry stats (triangles, materials, textures) and a plain reading of them |
| `critique_model` | Review a 3D model and fix what is wrong | `glb_url`, `prompt?`, `views?`, `apply?` (`false` or `"safe"`), `max_rounds?` (1 to 3), `fix?` (`{ tool, args }` from an issue) | the review (verdict, issues each with view, region, severity, evidence and the tool call that fixes it), then the frames as images labelled with their issues; with `apply` the rounds and the best version ([3D critique](./3d-critique.md)) |

### Ready-made assets (`search_catalog`, `get_catalog_item`, `get_item_source`)

Before generating anything, check whether three.ws already publishes it. These
three read-only tools search the same catalog as the main server's tools of the
same names ([`api/_mcp/tools/library.js`](../api/_mcp/tools/library.js), served
here by [`api/_mcp-studio/catalog-tools.js`](../api/_mcp-studio/catalog-tools.js)):
the CC0 prop library, the ready-made rigged characters and the motion-clip library.
`search_catalog` takes `q`, `kind`, `category`, `tag`, `limit` and `offset`;
`get_catalog_item` and `get_item_source` take the `id` it returns, and
`get_item_source` hands back paste-ready code (the `<agent-3d>` tag pinned to a
release and its integrity hash, `<model-viewer>`, three.js or React). Schemas and
example responses are in [docs/mcp.md](./mcp.md#search_catalog).

They are here because this server serves its reads with no account.
The main server at `https://three.ws/api/mcp` lists the same three tools, but a
protocol client that connects there is sent through three.ws sign-in first,
because most of that server's tools act on an account. The catalog tools never
count against the generation quota.

### Documentation search (`search_docs`)

`search_docs` takes a plain-words `query` (and an optional `limit` of 1 to 10) and
returns the documentation sections that answer it: a `title`, a `url` that opens the
docs reader at that heading, and a `snippet` from the start of the section. It is
the same tool and index as on the main server, documented in
[docs/mcp.md](./mcp.md#search_docs). It never counts against the generation quota.

### Quality tiers

`forge_free` takes an optional `tier` of `draft`, `standard`, or `high`.
**`standard` is the default**, and it is what you get when you omit the
argument. It is the balanced free lane: reliably textured, and served by
whichever free engine the router picks for the prompt (typically the
self-hosted TRELLIS worker).

`high` is a real option, not a placeholder. Ask for it by name and the
generation runs on our own self-hosted Hunyuan3D GPU worker for denser geometry.
It stays opt-in rather than becoming the default for two reasons. That worker is
scale-to-zero, so a cold container pays a spin-up on top of the generation. And
the high lane is platform-funded behind an internal access gate: if the gate
refuses (402) or the submit times out, the call degrades to standard rather than
failing the conversation, so a default of `high` would sometimes mean serving
standard while the docs promised more.

Nothing here is ever billed to you. The high tier is platform-funded, so the
free account is all a caller needs at every tier. A generation can outlive one
tool call at any tier; see [Pending generations](#pending-generations-check_job)
for how it is collected rather than lost.

One naming collision worth knowing: the npm package `@three-ws/mcp-server`
([docs](./mcp.md)) also ships a tool called `forge_free`. That is a different
server with its own default (`draft`, stated in its own tool schema). The
default described here is the one for `https://three.ws/api/mcp-studio`.

### Response shape

Each successful call returns `structuredContent` carrying only what a client
needs to display the model — no internal identifiers:

```json
{
  "kind": "model",
  "glbUrl": "https://three.ws/cdn/creations/…/model.glb",
  "viewerUrl": "https://three.ws/viewer?src=…",
  "arUrl": "https://three.ws/api/ar?src=…&title=…",
  "format": "glb",
  "size_bytes": 6806448,
  "engine": "TRELLIS (self-host)",
  "prompt": "a friendly round robot mascot, glossy white plastic",
  "referenceImageUrl": "https://three.ws/cdn/creations/…/model-ref.png"
}
```

`size_bytes` and `engine` tell an agent how big the file is before it downloads
it and which engine made it, so it can report both without a second request.
They come from the job's own status frame; a frame that lacks a size falls back
to one bounded `HEAD` on the file. `engine` is the engine's public catalog name
(the `label` in `api/_lib/forge-tiers.js`), never an internal lane id, and is
left out when the catalog does not name the engine. The text block ends with the
same facts in one line, for example
`File: glb, 6.8 MB (6806448 bytes), made by TRELLIS (self-host).`

`referenceImageUrl` is the concept image the generator paints first and then
sculpts into 3D (the forge's image-generation step). The inline widget uses it
as the model-viewer poster so the painted view shows while the GLB streams in,
and the result narration links it for non-widget clients.

`arUrl` is the one-tap place-in-your-room link (see [AR in ChatGPT](./chatgpt-ar.md)).
Rigged avatars additionally carry `irlUrl`, the living-agent handoff into
[IRL](./irl.md), and the inline widget's AR button becomes **Bring it to life**.
Every result also includes a `spatial` field, the open Spatial MCP artifact
(`specs/SPATIAL_MCP.md`) so any Spatial-MCP renderer can display the model.

### Errors

Every failed call, from any studio tool, has the same machine-readable shape in
`structuredContent`, so an agent with no person watching can decide from the
result alone whether to wait, change the call, or send a person somewhere:

```json
{
  "error": true,
  "code": "busy",
  "message": "The 3D generator is busy right now and started nothing. Tell the user the generator is busy, then call this tool again in about 30s with the same arguments.",
  "retryable": true,
  "retry_after": 30,
  "help_url": "https://three.ws/status"
}
```

- `code` is a stable snake_case id (the list below, or a capture worker's own
  reason when it has a more specific one).
- `message` is the plain sentence the tool wrote.
- `retryable` is always a boolean: `true` only when the same call, unchanged,
  can succeed later.
- `retry_after` is the number of seconds to wait, present whenever `retryable`
  is true (a throttle states its own window). A job check on a generation that
  never started also carries it, to say when to start a new one.
- `help_url` is the page a person should open: the API key page for a missing
  account, connected-apps settings for a missing scope, the status page for a
  busy or broken engine, and this section otherwise.

Fields a tool already set (`failure_code`, `reason`, `reset_at`, `queued`,
`sign_in_url`, `api_keys_url`, `remedy`, `job_id`) are kept beside these. The
text block gains one closing line with the same rule, for example
`Retry: the same call can succeed in about 30 s. Help: https://three.ws/status`.

The codes, whether they are retryable, and the default wait:

- `sign_in_required`: no account on the call. Not retryable. `help_url` is the
  API key page; the result also carries `sign_in_url` (OAuth) and
  `api_keys_url`.
- `insufficient_scope`, `tool_not_granted`: the token lacks the scope or tool.
  Not retryable; reconnect the app.
- `busy` (30 s), `rate_limited` (60 s), `daily_limit` (3600 s, or until
  `reset_at`): throttles. Retryable after `retry_after` seconds.
- `timeout` (15 s), `provider_error` (30 s), `tier_unavailable` (60 s),
  `check_failed` (10 s), `service_unavailable` (5 s), `internal_error` (30 s):
  transient faults. Retryable.
- `lane_offline`, `not_configured`: the engine asked for is down or not set up.
  Not retryable as is; `retry_backends`, when present, names engines to ask
  instead.
- `unknown_job`, `generation_failed`: the job id is wrong or expired, or the job
  failed. Not retryable; start a new generation.
- `invalid_input`, `safety_blocked`, `idempotency_key_reused`,
  `invalid_idempotency_key`: change the call. Not retryable.
- `tool_error`: anything else. Not retryable.

`api/_mcp-studio/agent-failure.js` holds the table, and
`tests/mcp-studio-agent-answers.test.js` pins one case per class.

Each generation tool's description also ends with what a call costs, what it
needs, and how long it takes: free with a free three.ws account (OAuth sign-in
or an API key), 4 generations a minute and 30 an hour per account, an answer
within 40 seconds (the finished model, or `status: "pending"` and a `job_id` for
`check_job`), and the usual time until the model is ready.

### Run receipts

Every generation, rig and refinement also carries a **run receipt**, the
pipeline's own signed record of what each stage was expected to do, what it
actually did, and the verdict (`met`, `recovered`, `missed`, `skipped`,
`pending`), with the cause whenever a stage fell short:

```json
"receipt": {
  "id": "rr_81qbfUbiZNqSTD6rVmjCoA",
  "outcome": "delivered",
  "summary": "Delivered as expected. 1 carried by a fallback (Brief).",
  "issues": [{ "stage": "brief", "verdict": "recovered", "expected": "…", "observed": "The fixed full-body brief was appended to the prompt as written.", "cause": "The director reply stopped mid-sentence, so it was treated as clipped and set aside. The fixed brief keeps the framing." }],
  "url": "https://three.ws/runs/rr_81qbfUbiZNqSTD6rVmjCoA"
}
```

The result text ends with the same link, so an agent that reads only text can
still tell its user what fell back and why. A receipt that was still running
when the tool answered is completed by `check_job`. Refusals are receipted too
(outcome `refused`, prompt not stored). The rig stage is verified by reading
the delivered file back, not by trusting the rigger. Full reference:
[Run receipts](./run-receipts.md).

### Links for agents that render no widget

ChatGPT and Claude draw the viewer widget from the camelCase fields above. An
agent with a browser and a file system instead (Grok Bot, the xAI Responses API,
a scripted MCP client) sees only the JSON and the text, so every result that
carries a model also carries four plain, absolute links under fixed snake_case
names:

| Field | What it is | Use it to |
|---|---|---|
| `viewer_url` | `https://three.ws/viewer?src=<glb>&title=<title>`, the interactive viewer | open the model in any browser, or hand the user a link |
| `glb_url` | the model file itself | download it, re-host it, feed it to `rig_mesh` or `look_at_model` |
| `poster_png_url` | `https://three.ws/api/render/glb?glbUrl=<glb>&width=1024&height=1024`, a rendered 1024 px PNG (CDN-cached for a day) | attach a picture to a reply, a card or a markdown image |
| `embed_html` | the paste-ready snippet from the [embedding guide](./embedding.md): `<agent-3d>` for an avatar, rigged model or persona, `<model-viewer>` for a prop, each with its script tag pinned to a version and integrity hash | put the model on a web page |

The same four lines open the text content, so a client that ignores
`structuredContent` reads them first:

```text
Generated a 3D model (GLB).
Viewer: https://three.ws/viewer?src=https%3A%2F%2Fthree.ws%2Fcdn%2Fcreations%2F…%2Fmodel.glb&title=a%20red%20ceramic%20teapot
GLB: https://three.ws/cdn/creations/…/model.glb
Poster PNG: https://three.ws/api/render/glb?glbUrl=https%3A%2F%2Fthree.ws%2Fcdn%2Fcreations%2F…%2Fmodel.glb&width=1024&height=1024
Embed HTML: <script type="module" src="https://cdn.jsdelivr.net/npm/@google/model-viewer@4.4.0/dist/model-viewer.min.js" integrity="sha384-…" crossorigin="anonymous" ></script> <model-viewer src="https://three.ws/cdn/creations/…/model.glb" alt="a red ceramic teapot" camera-controls auto-rotate ar shadow-intensity="1" style="width:100%;height:420px" ></model-viewer>
Place it in your room (AR, open on a phone): https://three.ws/api/ar?src=…
```

Which tools carry them:

- **Generation**: `forge_free`, `text_to_avatar`, `mesh_forge`, `rig_mesh`,
  `forge_avatar`, `refine_model`, and `check_job` once the job is done.
- **Inspection**: `look_at_model`, for the model it rendered.
- **Catalog**: `search_catalog` puts the four on every prop and character in
  `items` (and under each item's line in the text); `get_catalog_item` and
  `get_item_source` put them at the top level of `structuredContent`. Motion clips
  are JSON animation data, not models, so they carry none.
- **Personas**: `create_agent_persona`, `get_agent_persona` and `persona_say`,
  for the persona's body (alongside its `embed_url`, the living-body embed).

A catalog character larger than the renderer's 25 MB ceiling gets its published
PNG thumbnail as `poster_png_url`, so the link always answers with an image. The
links are built by [`api/_mcp-studio/asset-links.js`](../api/_mcp-studio/asset-links.js),
and the embed markup is the same code `get_item_source` emits
([`api/_lib/asset-snippets.js`](../api/_lib/asset-snippets.js)).

A job that is still rendering has no GLB yet, so a pending result carries no
`glb_url`, `poster_png_url` or `embed_html`. It carries a `viewer_url` of the form
`https://three.ws/viewer?job=<jobId>` instead: that page polls the job itself,
shows how long is left, and opens the model the moment it lands (the address bar
then holds the ordinary `?src=` link). An agent can hand that link to its user
straight away rather than waiting.

### Pending generations (`check_job`)

A detailed model can take longer than a single tool call should block for. When
that happens the generating tool does **not** fail: it returns a success result
carrying a pollable handle, and the job keeps running server-side.

How long a call blocks depends on whether the client asked for progress. A
`tools/call` that sends `_meta.progressToken` (and accepts `text/event-stream`)
gets one `notifications/progress` frame per job stage and may wait the whole
render. A plain JSON call sees nothing until the result, and the MCP TypeScript
SDK most hosts build on drops a request at 60 s by default, so on
`/api/mcp-studio` it answers within 40 s (`STUDIO_UNSTREAMED_CALL_BUDGET_MS` in
[`api/_mcp-studio/dispatch.js`](../api/_mcp-studio/dispatch.js)) with either the
model or the pending handle below. `/api/mcp-chatgpt` and `/api/mcp-grok` bound
every call that way, streamed or not.

```json
{
  "status": "pending",
  "jobId": "f1.eyJwIjoiZ2NwIiw…",
  "pollUrl": "https://three.ws/api/gpt-forge?job=f1.eyJwIjoiZ2NwIiw…",
  "viewer_url": "https://three.ws/viewer?job=f1.eyJwIjoiZ2NwIiw…",
  "stage": "mesh",
  "etaRemainingSeconds": 42,
  "prompt": "a friendly round robot mascot, glossy white plastic"
}
```

`stage` names which half of the pipeline is still running, `mesh` or `rig`, so a
client that collects the job knows whether the GLB it gets back is a bare mesh
still to be rigged or the finished rig. It carries no identifier, so it costs the
data-minimization rule nothing.

`etaRemainingSeconds` is the live estimate for the lane actually running the job
(its typical duration minus time already elapsed), so the assistant knows how
long to wait rather than retrying blind. Call `check_job` with that `jobId` to
collect the result:

- **done**: returns the ordinary success envelope (`glbUrl`, `viewerUrl`,
  `arUrl`, the four [agent links](#links-for-agents-that-render-no-widget), …)
  and the model renders inline in the widget, exactly as if the original call had
  finished in time.
- **still rendering**: returns a fresh `pending` envelope with updated
  `etaRemainingSeconds`. Call again after the suggested wait.
- **failed**: returns a clean, actionable error.

A check that fails while the job itself is fine (the status check timed out, or
its rate bucket is busy) comes back with `retryable: true`. The first check of a
finished job saves the model and scores it, which can take 20 to 30 seconds, so
checking again usually returns the model at once. Only an unrecognized `job_id`
is final.

A pending `refine_model` result also carries a `refine` object: the version
history the new model joins. Pass it back to `check_job` unchanged
(`{"job_id": "…", "refine": {…}}`) and the finished model comes back as a
refinement with its `lineage`, exactly as if `refine_model` had finished inline,
so the version strip survives the wait. A pending `forge_avatar` mesh carries
`"next": "rig"`: once it lands, run `rig_mesh` on it to finish the avatar.

`check_job` never modifies an existing model, but its first check of a finished
job writes one (it saves the GLB and records the creation), so it is annotated
`readOnlyHint: false`. It does not consume generation quota, so collecting a
model can never be rate-limited by the generation that created it.

**The inline widget collects pending jobs itself.** When the host exposes
`window.openai.callTool` (ChatGPT does), the model viewer polls `check_job`,
shows a live elapsed timer, runs `rig_mesh` when the envelope says
`"next": "rig"`, passes `refine` back so the version strip survives, and saves
the finished model to widget state so reopening the conversation shows it
instead of waiting again. A host without widget tool calls gets a designed
"still rendering" panel instead.

#### The ChatGPT call budget

ChatGPT ends any tool call still open at 60 seconds, and that limit is not
configurable. A generation takes one to four minutes, so on
`/api/mcp-chatgpt` every call runs under `CHATGPT_CALL_BUDGET_MS` (40 seconds,
[`api/_mcp-studio/dispatch.js`](../api/_mcp-studio/dispatch.js)): the prompt
director, the submit and the inline wait all shrink to fit it, and a model
still rendering at the deadline comes back as the pending envelope above for
the widget to finish. A submit always gets an 8-second floor, since there is
nothing to hand back without an accepted job, and the budget leaves room for it
under the host's limit. `/api/mcp-studio` keeps the long inline wait (up to
three minutes), because other MCP hosts wait for it.

Any HTTP client can poll `pollUrl` directly instead; it is the same public,
auth-free job handle the [3D API](/docs/3d-api) hands back. Polling needs no key.

### Job status (`get_job`)

`get_job(job_id)` is the job status tool for agents that run unattended: Grok
Bot, a scheduled task, a CI step. It answers from the same code as `check_job`,
so the two always agree; `check_job` stays for the ChatGPT inline viewer, which
calls it by name. Call `get_job` as often as you like. It never starts or
repeats a generation, and it never counts against the generation quota.

Every job result, from `get_job`, `check_job` or a generating tool that returned
a pending job, carries the same fields:

| Field | Meaning |
|---|---|
| `job_id` | The handle to pass back (`jobId` is the same value, kept for older clients). |
| `status` | `pending`, `done` or `failed`. `unknown` means only the check failed (see below). |
| `phase` | Finer detail: `submitting` (the request is still being accepted), `queued` (waiting for a GPU worker, often a container boot), `running`, `done` or `failed`. |
| `progress` | 0 to 1. While a job runs it is an estimate, its elapsed time over its lane's typical duration, held at 0.95 until the job is actually done; `null` when the server reports neither number. `1` when done. |
| `eta_seconds` | Seconds the server expects are left. Absent once a job runs past its estimate, rather than a countdown stuck at a few seconds. `0` when done. |
| `elapsed_seconds` | Seconds since the job was submitted. |

What each status adds:

- **`pending`**: a `viewer_url` that opens the model by itself the moment it is
  ready, and the sentence telling the agent when to call again.
- **`done`**: the whole model result, including the four
  [agent links](#links-for-agents-that-render-no-widget) (`viewer_url`,
  `glb_url`, `poster_png_url`, `embed_html`), `progress: 1` and `eta_seconds: 0`.
- **`failed`**: `isError: true` with `reason`, a plain `message` and a `remedy`
  naming the one action that fixes it:

```json
{
  "status": "failed",
  "job_id": "f1.eyJwIjoiZ2NwIiw…",
  "reason": "generation_failed",
  "message": "Generation failed: The mesh came back empty for this prompt.",
  "remedy": "Start a new generation (with a new idempotency_key if you used one); a retry is routed to a healthy engine."
}
```

`reason` is `generation_failed` (the job failed; start a new one),
`unknown_job` (the id is mistyped or expired; start a new one) or
`check_failed` with `status: "unknown"`, `retryable: true` and `retry_after`
(the status check itself timed out or was rate-limited; the job keeps running,
so call again after `retry_after` seconds). A failed job always carries
`retryable: false`, so a client that loops on `retryable` never polls a dead
job. Every failure also carries the shared fields described in
[Errors](#errors).

### Retries and `idempotency_key`

An agent that retries a timed-out call would otherwise start a second
generation, spend a second slot of the shared free quota, and end up with two
models and no way to tell which one was meant. Every generation tool takes an
optional `idempotency_key`: any string up to 200 characters that names one
generation (a task id, a schedule run id). The first call with a key runs; any
later call **from the same caller with the same key within 24 hours** gets that
first call's job back instead of starting another:

- while the job is still running, its current state (one status probe, the
  pending fields above),
- once it is done, the finished result, served from the record without asking
  the pipeline again,
- if it failed, the same failure, so the agent knows to start over with a new key.

A repeat carries `idempotent_replay: true` and opens its text with "this is that
call's job, and nothing new was started"; the first call carries
`idempotent_replay: false`. Both carry the `idempotency_key` they were sent and
the same `job_id`. A repeat is not charged to the generation quota, so retrying
cannot rate-limit a task.

```json
{
  "jsonrpc": "2.0", "id": 7, "method": "tools/call",
  "params": {
    "name": "forge_free",
    "arguments": { "prompt": "a brass desk lamp", "idempotency_key": "grok-task-2026-10-08-lamp" }
  }
}
```

The rules:

- **The caller owns the key.** It is the identity the
  [rate limits](#funding--limits) charge, which for every generation call is the
  signed-in three.ws account. A different caller using the same key gets its own
  job, and an agent that reconnects keeps its keys as long as it signs in to the
  same account.
- **A key names one request.** The same key with different arguments, or on a
  different tool, is refused with `reason: "idempotency_key_reused"` and starts
  nothing.
- **A call that never got a job gives its key back.** A refused prompt or a busy
  generator leaves no job behind, so retrying with the same key runs normally.
  An expired job frees its key the same way.
- **The handle exists before the job does.** The first call records a submit
  ticket's handle before it submits, so a repeat that lands while the first
  submit is still in flight follows that handle (`phase: "submitting"`) rather
  than racing it.

The record lives in the same store as the HTTP `Idempotency-Key` header on the
[agents API](./api-reference.md#idempotency):
[`api/_lib/idempotency.js`](../api/_lib/idempotency.js), with the MCP side in
[`api/_mcp-studio/jobs.js`](../api/_mcp-studio/jobs.js).

### Progress notifications

A client that sends `_meta.progressToken` on a `tools/call`, and accepts
`text/event-stream` (the Streamable HTTP transport requires clients to accept
it), gets the call answered as a server-sent event stream: one
`notifications/progress` message when the call starts, one for each status the
job reports while the tool waits, then the JSON-RPC result as the last event.

```
event: message
data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progressToken":"p1","progress":42.3,"total":132.3,"message":"Rendering the model (25%), about 90s left."}}

event: message
data: {"jsonrpc":"2.0","id":7,"result":{…}}
```

`progress` is the seconds the call has been running, so it only ever increases,
even when a rigged avatar moves from its mesh job to its rig job. `total` is
that plus the server's remaining estimate, present only while there is one.
Without a `progressToken`, or from a client that does not accept an event
stream, the call answers plain JSON exactly as before. A batch is always
answered as one JSON array.

### Conversational refinement (`refine_model`)

Iterate on a model by describing the change in words — *"make it metallic"*,
*"bigger helmet"*, *"add wings"*. It's a REAL anchored re-generation, never a fake
diff: the prior prompt is carried forward and folded with your change
(`composeRefinement`), and an optional `reference_image_url` of the current model
anchors the regeneration as image→3D. Text-guided refinement needs only
`glb_url` + `instruction`; passing `parent_prompt` lets the change build on the
original spec instead of starting over.

Every refinement is appended to an immutable **version lineage** returned in
`structuredContent.lineage`. The client passes that array back as `parent_lineage`
on the next call to extend the same thread, or targets an earlier version with
`parent_index` to **branch**. Reverting is a pointer move over the array — no
mutation. The inline viewer renders the lineage as a version strip you can click
to cross-fade between versions.

```json
{
  "kind": "refined model",
  "glbUrl": "https://three.ws/cdn/creations/…/v1.glb",
  "viewerUrl": "https://three.ws/viewer?src=…",
  "format": "glb",
  "prompt": "a friendly round robot mascot, glossy white plastic, metallic and gold",
  "instruction": "make it metallic and gold",
  "activeIndex": 1,
  "lineage": [
    { "index": 0, "parentIndex": null, "glbUrl": "…/origin.glb", "label": "Original", "active": false },
    { "index": 1, "parentIndex": 0, "glbUrl": "…/v1.glb", "label": "make it metallic and gold", "instruction": "make it metallic and gold", "active": true }
  ]
}
```

The same `refine_model` capability is available on the paid stdio MCP server
(`3d-agent-local`, $0.25 USDC per call) via the shared lineage core, so iteration
behaves identically on both tracks.

## 360 capture

Turn 360 footage or one 360 photo into a 3D scene from any MCP client. The tools are
thin clients of the same REST lanes the `/capture` and `/pano-scene` pages use
(`/api/pano-capture`, `/api/pano-scene`), called on the same origin as the caller's
account, so a job started here shows up in the browser and the other way round. They
need a free three.ws account (OAuth or an API key); an anonymous call answers
`sign_in_required`. Results are files the account owns: a PLY and an SPZ splat, a
preview video and a poster for footage, a GLB and a PLY for a photo, plus a viewer link.

| Tool | Input | Returns |
|---|---|---|
| `pano_capture_start` | `source_url` or `source_urls` (public https), `source_kind` (`equirect_video`, `equirect_images`, `insv`, `insp`), `trim?` (`start_s`, `end_s`), `quality?` (`preview`, `standard`, `high`) | `job_id` and `status` |
| `pano_capture_status` | `job_id` | `status`, `stage`, `progress`; PLY, SPZ, preview, poster and `viewer_url` when done; the reason when failed |
| `pano_capture_list` | `limit?` (default 20, max 100) | the caller's captures, newest first |
| `pano_scene_create` | `image_url` (public https), `source_kind` (`equirect_image`, `insp`) | `job_id` and `status` |
| `pano_scene_status` | `job_id` | `status`, `stage`, `progress`; GLB, PLY and `viewer_url` when done |

MCP clients cannot stream multi-gigabyte files, so the start tools take a public URL.
For a file on disk use the CLI, which uploads it in resumable parts and then starts the
same job: `npx @three-ws/cli capture 360 <file>`. A footage job takes minutes, not seconds
(roughly 10 to 25 for `preview`, 25 to 60 for `standard`, 60 to 120 for `high`, plus a
few minutes of GPU start-up), so poll `pano_capture_status` about once a minute. When the
capture service is not configured on a deployment the lane answers `unconfigured` and
the tool relays that sentence unchanged.

## Guided prompts for agents

The server also answers `prompts/list` and `prompts/get` with four prompts written
for an agent that runs unattended (Grok Bot, a cron, a script): `agent-get-started`,
`daily-3d-brief` (a topic or the day's trending one, to a model and a poster),
`asset-pack` (catalog first, generate only the gaps) and `avatar-from-photo` (a rigged
avatar and a pose studio link). Each names the exact argument objects to send and
keys every generation with an `idempotency_key`. The ChatGPT listing serves none.
See [Prompts for an agent that runs on its own](./mcp.md#prompts-for-an-agent-that-runs-on-its-own).

## Embodiment — a living agent body

Three additional free tools turn a generated avatar into a **persistent, living
agent body** that renders inline in the chat: it lip-syncs each reply, shows the
matching expression and gesture, idles between turns, and returns as the same body
across sessions. A persona is a name and a 3D body — nothing about tokens, wallets,
or payments.

| Tool | Title | Input | Returns |
|---|---|---|---|
| `create_agent_persona` | Save a rigged model as a living, persistent agent body | `glb_url`, `name`, `voice?`, `source_prompt?` | `persona_id` + inline living body (idle) |
| `get_agent_persona` | Reload a persona by id (continuity across sessions) | `persona_id` | the same body + turn count |
| `persona_say` | Speak a reply through a persona: lip-sync + emotion + gesture | `persona_id`, `text`, `emotion?` | the body performing the reply |

Annotations: `create_agent_persona` and `persona_say` are writes
(`readOnlyHint:false`); `get_agent_persona` is a pure read (`readOnlyHint:true`,
`idempotentHint:true`). `create_agent_persona` carries `openWorldHint:true`
because it fetches the GLB you hand it from wherever it lives before taking a
durable copy; `get_agent_persona` and `persona_say` touch only three.ws's own
store, so both are `openWorldHint:false`.

**How it renders.** In ChatGPT (Apps SDK), each persona tool points its tool-level
`_meta["openai/outputTemplate"]` at the registered
`ui://widget/three-studio-persona.html` widget, which reads the tool's
`structuredContent` and mounts the hosted embodiment page (a result-level template
on an inline artifact is ignored by the Apps SDK, so the tool-level link is what
makes the body appear). In every other MCP host the tool result carries an inline
`text/html` resource that frames the same hosted page,
`https://three.ws/embodiment/embed`, with the
persona id and the turn's speak/emotion payload as query params. That page mounts
`EmbodimentStage` (Three.js), which rides the platform's universal
canonicalize/retarget pipeline so the baked idle + gesture clip library drives any
humanoid rig. Emotion is detected from the reply text (or set explicitly via
`emotion`) and blended onto the face **and** an upper-body gesture; lip-sync is
best-first — an Audio2Face viseme track synced to TTS audio when present, else a
deterministic text-timed mouth envelope.

**Graceful states, never a frozen pose.** A rig with no facial morphs still
animates its mouth from the jaw (or head) bone. A model that can't be
skeleton-driven — no skin, or a non-humanoid prop — is detected up front
(`decideRigMode` / `AnimationManager.supportsCanonicalClips()`) and falls back to a
gentle alive-idle with a designed note, never a bind-pose T-pose.

**Continuity.** The persona is persisted (durable GLB copy + a small identity
record) and addressed by an unguessable `persona_id` — that id is the whole
capability, so a fresh session reloads the exact same body with no sign-in. When
the embed is opened with only an id (no inline `glb`), it resolves the durable body
via `GET /api/mcp3d/persona?id=persona_…`, which returns the public projection
(name, GLB, turn count) — never storage keys or owner ids.

```json
{
  "persona_id": "persona_9f3aK2…",
  "name": "Nova",
  "glb_url": "https://three.ws/…/nova.glb",
  "emotion": "joy",
  "intensity": 0.7,
  "gesture": "av-celebrating",
  "turn_count": 3,
  "status": "spoken"
}
```

The same three tools ship on the paid stdio MCP server (`3d-agent-local`) so
embodiment behaves identically on both tracks; both drive the one hosted embed.

## Funding & limits

Generation is **operator-funded**: the platform's server-side keys cover provider
cost, so the ChatGPT user pays nothing, at any tier. Routing is **free-first**: no
backend is pinned, and the health-aware router in `api/gpt-forge.js` prefers the
free lanes (self-hosted TRELLIS, NVIDIA NIM text→3D, Hugging Face Spaces
image→3D), so in the normal case the platform's marginal cost per generation is
zero. The platform-keyed Replicate lane stays in the chain as a failover rung
rather than being excluded, so a free-lane outage degrades to a slower or
costlier engine instead of failing the user's request. Either way the cost lands
on the platform and never on the caller: a free account, no payment surface.

The endpoint still enforces real per-caller abuse protection
(`api/_lib/rate-limit.js`, numbers in its `STUDIO_LIMITS`). The caller is the
signed-in account when there is one, else a verified
[install token](#connector-url-for-cloud-agents-install-tokens) when the
connector URL carries one, else the door's own per-user identity, else the IP.
Every generation call has an account (an anonymous one is refused before it
reaches the quota), so the generation caps below are per account, and minting
install tokens never multiplies one account's budget:

- **Burst:** 4 generations / minute / caller
- **Hourly:** 30 generations / hour / caller. Holding $THREE multiplies it by the
  holder tier (2x at Bronze, 3x Silver, 5x Gold, 10x Genesis). The
  burst limit still applies, so 240 an hour is the most anyone reaches. The tier is read
  from the wallet linked to the signed-in account, so there is nothing to set up
  in the MCP client (`api/_mcp-studio/holder-quota.js`).
- **Install tokens:** on any door, `?install=<token>` keys the transport cap on
  the token instead of the IP. Minting is capped at 10 / hour / IP.
- **Shared egress:** every ChatGPT user reaches `/api/mcp-chatgpt` from OpenAI's
  shared egress IPs, and Grok users reach `/api/mcp-grok` from xAI's. Generation
  caps key on the signed-in account, so that sharing costs no one their quota;
  one IP is still held to 300 generations / hour in total across every account
  on it.
- **Persona writes:** 20 / minute / IP (`create_agent_persona`, `persona_say`;
  `get_agent_persona` is a read and rides the transport cap)
- **Transport:** 300 requests / minute / IP (discovery, never throttled by the
  generation quota)
- **Platform-wide breaker:** a global cap across every free-studio caller,
  backstopping the shared GPU budget when many distinct IPs, each individually
  under the hourly cap, would collectively drain it

The generation quota is charged only when a request actually calls a generation
tool, so `initialize`, `tools/list`, `resources/list`, `get_job` and `check_job`
are never throttled by it, and neither is a repeat of an `idempotency_key` the
caller already used.

A capped generation answers HTTP 200 with a JSON-RPC error, because MCP clients
pass that message to the model while many drop a 429 body. `Retry-After` and the
`RateLimit-*` headers are still set. The message names the limit, when it resets
and how to lift it:

```json
{
  "jsonrpc": "2.0",
  "id": 5,
  "error": {
    "code": -32000,
    "message": "Rate limited: the free 3D studio allows 4 generations per minute for this three.ws account, and that limit is used up. It resets at 2026-10-08T19:30:38.140Z (in 55 s). Wait for the reset, or sign in at https://three.ws/api/mcp-3d (OAuth 2.1), which meters generation on a separate per-account budget.",
    "data": {
      "reason": "rate_limited",
      "limit": "generation_burst",
      "max": 4,
      "window": "1 m",
      "keyed_on": "account",
      "reset_at": "2026-10-08T19:30:38.140Z",
      "retry_after": 55,
      "remedy": {
        "kind": "account",
        "oauth_server": "https://three.ws/api/mcp-3d"
      }
    }
  }
}
```

`data.limit` is one of `generation_burst`, `generation_hourly`,
`generation_ip_pool` and `generation_global`; `data.keyed_on` is `account` for
the burst and hourly caps (every generation call is signed in), `ip` for the
per-IP pool and `platform` for the breaker. The remedy is always
`remedy.kind: "account"` with `oauth_server`: an install token never lifts a
generation cap. The `install_token` remedy (an `install_endpoint` and a
`connector_url`) appears only on the per-IP transport cap of a caller with no
token. The transport cap (300 requests a minute) still answers HTTP 429 with
the same `reset_at` and `remedy` fields.

Because the lanes are zero-cost, the **per-IP** caps **fail open** if the
rate-limiter backend has an outage: a Redis blip must never dead-end a free
feature (the same posture as the paid server's own free lane). The platform-wide
breaker is the deliberate exception and **fails closed** in production, since a
limiter outage is exactly when an unbounded global spend would do real damage.
Any accidental paid-lane spend is still fail-closed one layer further down in
`/api/gpt-forge` (the ChatGPT-dedicated clone of `/api/forge`; see the note under
Environment).

## Safety

Generation prompts are screened for age-13+ appropriateness before any provider
work (`api/_mcp-studio/safety.js`): sexual/adult, child-sexual, graphically
violent, hateful/extremist, and real-weapon/drug prompts are refused with a
clear message. Stylized fantasy props (a sword, a wand) are allowed.

## Environment

All optional — sensible production defaults:

| Var | Default | Purpose |
|---|---|---|
| `STUDIO_API_BASE` | request origin → `PUBLIC_APP_ORIGIN` → `https://three.ws` | Origin to call `/api/gpt-forge` on |
| `STUDIO_FORGE_TIMEOUT_MS` | `180000` | Generation poll budget |
| `STUDIO_RIG_TIMEOUT_MS` | `180000` | Rig poll budget |
| `STUDIO_REFINE_TIMEOUT_MS` | `180000` | `refine_model` poll budget |
| `STUDIO_POLL_MS` | `3000` | Starting poll interval |
| `STUDIO_POLL_MAX_MS` | `10000` | Ceiling the poll interval backs off to |

Generation runs on `/api/gpt-forge` (`api/gpt-forge.js`), the ChatGPT-dedicated
exact clone of `/api/forge`: same lanes, tiers, job tokens, and `forge_creations`
rows, cloned so the ChatGPT pipeline can be tuned without touching the forge or
any surface that rides it. The agent-facing REST endpoints (`/api/3d/generate`,
`/api/v1/ai/text-to-3d`) stay on `/api/forge`.
Fixes made to `/api/forge` are ported to the clone, and
`tests/api/gpt-forge-parity.test.js` fails when the two handlers drift apart in
the error codes, body fields, query parameters or request headers they use,
outside a listed set of intentional differences (the website's progress crumbs,
world and gallery destinations, and region report on one side; ticket handles
and the ChatGPT waiting-line link on the other).

The inline widget loads Google's `<model-viewer>` from one pinned URL in
[`api/_lib/model-viewer-cdn.js`](../api/_lib/model-viewer-cdn.js), which is also
the origin the widget's `openai/widgetCSP` allowlists, so the script tag and its
CSP entry cannot drift apart. That module pins the one build every three.ws
surface loads, so a host page that already has a three.ws embed reuses the same
module instead of registering a second, conflicting custom element. The
standalone [`/viewer`](../public/viewer.html) page and the Vite-bundled
first-party pages ship the same version and differ only in how they fetch it:
a top-level document can carry an SRI hash, a template-interpolated embed and a
runtime CDN failover chain cannot. The header comment in
`api/_lib/model-viewer-cdn.js` names all three delivery rungs, and
`npm run check:model-viewer` fails the build if one of them drifts off the
shared version. The `/api/ar` launcher no longer inlines a
`<model-viewer>` of its own: Android gets a Scene Viewer intent, and every other
device (and every live avatar) is sent on to `/ar/view`, a Vite-bundled page
that generates a real USDZ from the GLB on the device so iPhone gets genuine
Quick Look rather than a camera overlay (`api/_lib/ar-launch.js`).

## Related

- [MCP overview](/docs/mcp) - every three.ws MCP surface, paid and free
- [AR in ChatGPT](/docs/chatgpt-ar) - how `arUrl` and the AR launcher work on ChatGPT surfaces
- [3D API](/docs/3d-api) - the free REST lane the studio tools run on
- [API Reference](/docs/api-reference) - the `/api/3d/studio` custom GPT Actions contract
- [Prompt library](/docs/prompts) - ready-made prompts that drive these tools, at [three.ws/prompts](https://three.ws/prompts)
