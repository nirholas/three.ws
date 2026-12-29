# Grok Bot connector reference

Grok Bot, xAI's always-on computer-use agent, takes custom MCP servers as
connectors. This page is the developer reference for connecting it to three.ws:
the exact connector settings for each authentication mode, which hosted server
to pick, the contract every tool result follows, how long jobs and retries
behave, the limits, what a key held by a cloud agent can and cannot do, the
guided prompts, and a fix for every failure a connector can hit.

For the product overview (what Grok gets, example asks, the xAI Responses API
and the skill file), read [three.ws for Grok](./grok.md). For the live page and
an in-browser demo, open [three.ws/grok](https://three.ws/grok).

**The whole 3D suite: `https://three.ws/mcp/3d`.** The
recommended Grok Bot connector is the 3D suite server that the three.ws
Cursor, Grok Build and Claude Code plugins connect: every 3D tool three.ws runs
(text and photo to 3D, avatars, rigging and motion, parametric CAD and print
checks, interactive Anatomy cutaways, AR links and OpenUSD export, Three.js
scenes, and renders Grok inspects), behind one OAuth sign-in and with no payment
tool. It answers a connector with no token with the OAuth challenge, so the URL
needs no suffix. The rest of this page documents `/api/mcp-grok`, which stays
online unchanged: a connector already added with it keeps its tools, its sign-in
and its install tokens. See [Which server to pick](#which-server-to-pick).

| | |
|---|---|
| **Server URL** | `https://three.ws/api/mcp-grok` |
| **Transport** | Streamable HTTP (JSON-RPC over `POST`; `GET` answers `405` with `Allow: POST, OPTIONS`) |
| **Authentication** | None, an API key (connector key), or OAuth 2.1 at `https://three.ws/api/mcp-grok?auth=oauth` |
| **Protocol** | MCP `2025-06-18`, whatever version the client opens with |
| **Session** | `initialize` issues an `Mcp-Session-Id` (`grk_…`); echo it on every later request |
| **Tools** | 29 free studio tools listed anonymously (the ones that make or rig a model need a signed-in account); signed in, plus the account tools your scopes allow |
| **Prompts** | 4, anonymous or signed in |

## Connector setup

Grok Bot connects from xAI's cloud, so the URL must be public: a `localhost`
server never works. Add the server either by telling Grok Bot in chat
("Add a custom MCP server called three-ws-grok at https://three.ws/api/mcp-grok?auth=oauth with OAuth authentication")
or through its connector form. Making or rigging a model needs a free three.ws
account, so pick OAuth 2.1 or an API key below; None connects, but only the
read tools (catalog search, job status, docs) answer it. The form (Connect apps,
Add a custom connector) asks for a Name, a Type (Remote HTTPS), the Server URL,
optional HTTP headers and an optional OAuth Client ID, and
[three.ws/connect?client=grok](https://three.ws/connect?client=grok) shows the values with a copy
button for every hosted server. Use the name `three-ws-grok` so the guided
prompts, the [skill file](https://three.ws/grok-skill.md) and the `/grok` page
all refer to the connector by the same name.

### None (catalog and job status only)

| Field | Value |
|---|---|
| Name | `three-ws-grok` |
| Transport | Streamable HTTP |
| Server URL | `https://three.ws/api/mcp-grok` |
| Authentication | None |

The 29 studio tools are listed, but only the read tools run: searching the
catalog of ready-made assets, checking a job, reading the docs. Making, rigging
or refining a model answers `sign_in_required` with the OAuth URL and the API
keys page, so use one of the signed-in modes below to create.

### None, with an install token (a quota that survives reconnects)

A scheduled Grok Bot task opens a new connection, and so a new session, on
every run. To keep one rate-limit budget across all of them, mint a free install
token and put it in the URL (minting one needs no account; making a model still
does):

```bash
curl -s -X POST https://three.ws/api/mcp-studio/install | jq -r .connector_urls.grok
```

```text
https://three.ws/api/mcp-grok?install=tws_…
```

| Field | Value |
|---|---|
| Server URL | the `connector_urls.grok` value above |
| Authentication | None |

The token never expires and unlocks no account, tool or payment; it is only a
rate-limit identity, and request logs redact it. Anyone holding the URL spends
its budget, so keep it in the connector rather than in a shared prompt. On
[three.ws/connect](https://three.ws/connect?server=three-ws-studio), **Generate my connector URL** mints
the same thing in the browser. Details:
[install tokens](./mcp-studio.md#connector-url-for-cloud-agents-install-tokens).

### API key (make models, plus your agents, memory and skills)

1. At [three.ws/dashboard/api](https://three.ws/dashboard/api) choose **New key**, then
   **For an AI agent (Grok Bot, schedules, CI)**, name it, and copy the key it
   shows once.
2. Add the connector:

| Field | Value |
|---|---|
| Server URL | `https://three.ws/api/mcp-grok` |
| Authentication | API key |
| Header (if asked) | `Authorization` |
| Value | `Bearer sk_live_…`, stored as a Bot secret |

Check the key before you hand it to Grok Bot. Signed in, `tools/list` grows from
29 to the studio plus every account tool your scopes allow:

```bash
curl -s https://three.ws/api/mcp-grok \
  -H "Authorization: Bearer $THREE_WS_API_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq '.result.tools | length'
```

A connector key is capped on every request: it can read, generate and edit
agent data and can never spend (see [Scoped keys and the spend rule](#scoped-keys-and-the-spend-rule)).

### OAuth 2.1 (make models; sign in once, revoke any time)

| Field | Value |
|---|---|
| Name | `three-ws-grok` |
| Type | Remote HTTPS |
| Server URL | `https://three.ws/api/mcp-grok?auth=oauth` |
| HTTP headers | none |
| OAuth Client ID | leave empty: the connector registers itself |

The `?auth=oauth` form is what makes sign-in start. An MCP client only begins
OAuth when the server answers `401`, and the plain URL serves anonymous callers,
so it never would. With the parameter, an anonymous `initialize` answers:

```bash
curl -s -i 'https://three.ws/api/mcp-grok?auth=oauth' \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}' \
  | grep -iE '^HTTP|^www-authenticate'
```

```text
HTTP/1.1 401 Unauthorized
www-authenticate: Bearer resource_metadata="https://three.ws/.well-known/oauth-protected-resource/api/mcp-grok", resource="https://three.ws/api/mcp-grok"
```

From there the client reads the protected-resource document, finds the
authorization server, registers itself (RFC 7591 dynamic client registration),
and sends you to a consent screen that names the app, the host of its
`client_uri`, the host the code goes back to, and every permission in plain
language. PKCE `S256` is required. Access tokens last an hour and refresh on
their own; revoking the app in [Connected apps](https://three.ws/dashboard/settings#connected-apps)
refuses its very next call. More:
[Cloud connectors and revocation](https://three.ws/docs/mcp#cloud-connectors-and-revocation).

## Which server to pick

Every hosted server speaks Streamable HTTP and is listed with its auth model in
[`/.well-known/mcp.json`](https://three.ws/.well-known/mcp.json). For Grok Bot:

| You want Grok Bot to | Connect | Auth |
|---|---|---|
| Use every 3D tool three.ws runs: generation, rigging and motion, CAD and print checks, Anatomy cutaways, AR, scenes and renders | `https://three.ws/mcp/3d` | OAuth 2.1 (no suffix needed) or connector key |
| Make 3D models, avatars and personas, find ready-made assets | `https://three.ws/api/mcp-grok` | Connector key or OAuth 2.1 to make models; none to search the catalog |
| Do that and also run your agents, memory, skills and avatars | `https://three.ws/api/mcp-grok` | Connector key, or OAuth 2.1 at `?auth=oauth` |
| Use the full core server (validation, market data, a connected home) | `https://three.ws/api/mcp` | Connector key or OAuth 2.1 |
| Use paid generation, retexture and optimization | `https://three.ws/api/mcp-3d` | Connector key or OAuth 2.1 |
| Discover paid agent services | `https://three.ws/api/mcp-bazaar` | Connector key or OAuth 2.1 |

`/mcp/3d` is the right default for 3D work; pick `/api/mcp-grok`
when Grok Bot should also run your agents, memory and skills, or should connect
with no account at all. `/api/mcp-grok` is the free studio with no ChatGPT
widget templates (nothing renders inline in Grok, so every result hands back
plain links instead), it never lets a call hang, and it keys the free quota on
the MCP session rather than on xAI's shared egress IPs. The agent wallet server
(`/api/mcp-agent`) is not a good fit for an unattended connector: a connector key
there can browse and quote but every payment answers with a link back to
three.ws, by design. x402 pay-per-call is not a connector mode at all, because
each paid call needs a signed payment a connector cannot make for you.

## Links in every result

Grok Bot sees only JSON and text, so every result that carries a model also
carries four absolute links under fixed names, both in `structuredContent` and
as the first lines of the text content:

| Field | What it is |
|---|---|
| `viewer_url` | The interactive 3D viewer, opens in any browser. Posted on X it shows a picture of the model itself ([Share to X](https://three.ws/docs/share-to-x)) |
| `glb_url` | The model file, to download, re-host, or pass to `rig_mesh` or `look_at_model` |
| `poster_png_url` | A rendered 1024 px PNG (`/api/render/glb`, CDN-cached a day) to attach to a reply or a card |
| `embed_html` | A paste-ready `<agent-3d>` or `<model-viewer>` snippet, script pinned with an integrity hash |

The generators, `get_job` and `check_job` once done, `look_at_model`, the three
catalog tools, and the three persona tools all carry them. A catalog search puts
them on each item:

```bash
curl -s https://three.ws/api/mcp-grok \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_catalog","arguments":{"q":"chair","limit":1}}}' \
  | jq '.result.structuredContent.items[0] | {id, viewer_url, glb_url, poster_png_url}'
```

```json
{
  "id": "object:ArmChair_01",
  "viewer_url": "https://three.ws/viewer?src=…ArmChair_01.glb&title=Arm%20Chair%2001",
  "glb_url": "https://…/ArmChair_01.glb",
  "poster_png_url": "https://three.ws/api/render/glb?glbUrl=…ArmChair_01.glb&width=1024&height=1024"
}
```

A job that is still rendering has no GLB yet, so its result carries only a
`viewer_url` of the form `https://three.ws/viewer?job=<job_id>`: that page waits
for the job and opens the model the moment it lands, so Grok Bot can hand the
link over straight away. Full field rules:
[Links for agents that render no widget](./mcp-studio.md#links-for-agents-that-render-no-widget).

## Jobs and idempotency

Grok calls MCP from xAI's cloud with no published timeout, so on this URL no
call runs longer than 40 seconds. A model usually lands inside that. When it
does not (a GPU booting from zero, a heavy rig), the call answers with a pending
job instead of hanging, and the server's instructions tell Grok to call
`get_job` until it is done.

Every generation tool (`forge_free`, `text_to_avatar`, `mesh_forge`, `rig_mesh`,
`forge_avatar`, `refine_model`) takes an optional `idempotency_key`. A scheduled
task should always pass one built from the task and the date, so a retry after a
timeout collects the first run's job instead of generating twice:

```bash
RESULT=$(curl -s https://three.ws/api/mcp-grok \
  -H "Authorization: Bearer $THREE_WS_API_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"forge_free","arguments":{"prompt":"a brass ship lantern with a glass globe","idempotency_key":"lantern-brief-2026-10-09"}}}')
echo "$RESULT" | jq '.result.structuredContent | {status, phase, job_id, progress, eta_seconds, idempotent_replay}'
JOB=$(echo "$RESULT" | jq -r '.result.structuredContent.job_id')
```

```json
{
  "status": "pending",
  "phase": "queued",
  "job_id": "f1.example-job-id",
  "progress": 0.37,
  "eta_seconds": 38,
  "idempotent_replay": false
}
```

Then collect it, as often as you like (`get_job` never starts a generation and
never counts against the quota). Wait the `eta_seconds` it reported, then:

```bash
curl -s https://three.ws/api/mcp-grok \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d "$(jq -nc --arg job "$JOB" '{jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"get_job",arguments:{job_id:$job}}}')" \
  | jq '.result.structuredContent | {status, progress, eta_seconds, viewer_url, glb_url}'
```

```json
{
  "status": "done",
  "progress": 1,
  "eta_seconds": 0,
  "viewer_url": "https://three.ws/viewer?src=https%3A%2F%2Fthree.ws%2Fcdn%2Fforge%2Fanon%2F00000000-0000-0000-0000-000000000000.glb&title=a%20brass%20ship%20lantern%20with%20a%20glass%20globe",
  "glb_url": "https://three.ws/cdn/forge/anon/00000000-0000-0000-0000-000000000000.glb"
}
```

What a job reports:

| Field | Meaning |
|---|---|
| `status` | `pending`, `done` or `failed` (`unknown` when only the status check failed; retry after `retry_after`) |
| `phase` | `submitting`, `queued`, `running`, `done` or `failed` |
| `progress` | 0 to 1, an estimate while running, held at 0.95 until actually done |
| `eta_seconds` | Seconds left, absent once a job runs past its estimate |
| `reason`, `remedy` | On failure: `generation_failed`, `unknown_job` or `check_failed`, and the one action that fixes it |

The key rules, in short:

- **Same caller, same key, same arguments, within 24 hours:** the first call's
  job comes back with `idempotent_replay: true`, and the repeat costs no quota.
- **Same key, different arguments or a different tool:** refused with
  `reason: "idempotency_key_reused"`; nothing starts. Use a new key for a new request.
- **A call that never got a job** (a refused prompt, a rate limit) gives its key back.
- **The caller owns the key.** It is whatever the rate limits key on (below), so
  a task that reconnects keeps its keys only on an install-token URL or a
  signed-in connector.

A client that sends `_meta.progressToken` and accepts `text/event-stream` also
gets `notifications/progress` while it waits. Everything else:
[Job status](./mcp-studio.md#job-status-get_job),
[Retries and `idempotency_key`](./mcp-studio.md#retries-and-idempotency_key),
[Progress notifications](./mcp-studio.md#progress-notifications).

## Rate limits and install tokens

Every Grok user reaches three.ws from xAI's shared egress, so per-IP limits would
ration all of Grok as one caller. The free caps therefore key on the most
specific identity the request carries, in this order:

1. the install token in the URL (`?install=`),
2. the signed-in account (connector key or OAuth),
3. the `Mcp-Session-Id` issued on `initialize`,
4. the IP address, for a client that never echoes the session.

| Limit | Value | Keyed on |
|---|---|---|
| Generation burst | 4 a minute | the caller above |
| Generation hourly | 30 an hour | the caller above |
| Transport | 300 requests a minute | the install token, else the IP |
| Install token minting | 10 an hour | the IP |

Generation means the six generators plus `look_at_model`, which renders the
model on a GPU. `get_job`, `check_job`, the catalog and the persona tools ride
the transport cap only.

A capped generation answers HTTP 200 with a JSON-RPC error (the Python MCP SDK
raises on a non-2xx before it reads the body), plus `Retry-After` and
`RateLimit-*` headers. The message is written so Grok can relay it as is:

```json
{
  "code": -32000,
  "message": "Rate limited: the free 3D studio allows 30 generations per hour for this MCP session, and that limit is used up. It resets at 2026-10-09T14:25:00.000Z (in 1500 s). Lift it with a free install token: POST https://three.ws/api/mcp-studio/install (no account, no key) and reconnect at https://three.ws/api/mcp-grok?install=<token>, which gets its own budget. Or sign in at https://three.ws/api/mcp-3d (OAuth 2.1), metered per account.",
  "data": {
    "reason": "rate_limited",
    "limit": "generation_hourly",
    "max": 30,
    "window": "1 h",
    "keyed_on": "session",
    "reset_at": "2026-10-09T14:25:00.000Z",
    "retry_after": 1500,
    "remedy": {
      "kind": "install_token",
      "install_endpoint": "https://three.ws/api/mcp-studio/install",
      "connector_url": "https://three.ws/api/mcp-grok?install=<token>"
    }
  }
}
```

A caller that already has its own budget (a token or an account), or that hit
the per-IP pool or the platform breaker, gets `remedy.kind: "account"` instead:
wait for `reset_at`, or use the signed-in server, whose generation is metered
per account. The transport cap alone answers HTTP `429` with `reset_at` and the
same `remedy` object.

## Scoped keys and the spend rule

A key that a cloud agent holds unattended can generate, read and write agent
data. It can never move funds, pay an x402 endpoint, launch a coin, or change
where earnings go. Spending stays a browser action on three.ws, behind its own
confirmation.

**The connector key.** **New key** then **For an AI agent** at
[three.ws/dashboard/api](https://three.ws/dashboard/api) (or `POST /api/keys` with
`{"name": "Grok Bot", "preset": "connector"}` from a signed-in browser session)
issues these scopes:

```text
avatars:read avatars:write agents:read agents:write memory:read memory:write connector
```

The `connector` mark caps the key on every request, so no later edit to its
stored scopes can give it `wallet:write`. The key table shows it with an
"AI agent · cannot spend" badge.

**On `/api/mcp-grok`, value-moving tools do not exist.** Signed in, the
connector adds only allowlisted account tools that are outside the financial
tier, need no spend scope, and carry no price: `list_my_agents`,
`attach_avatar_to_agent`, `identity_check`, `call_agent`, `remember`, `recall`,
`list_available_skills`, `import_community_skill`, `list_custom_skills`,
`get_custom_skill`, `create_custom_skill`, `update_custom_skill`, `list_my_avatars`, `get_avatar`, `get_embed_code`
and `render_avatar_image`, each only when your scopes and your
[MCP tool settings](https://three.ws/settings/mcp-tools) allow it. The Grok connector is about
3D and your agents, so it carries no coin, token, price, trading or wallet
material: the market reads, the account and wallet resources, coin launches,
domain prices and agent creation (a new agent gets a wallet) stay on
[`/api/mcp`](https://three.ws/docs/mcp), and the agent tools leave out wallet and chain fields. A
wallet, payment, card, trading, launch or delete tool
called by name answers `unknown tool`, whatever the credential holds:

```bash
curl -s https://three.ws/api/mcp-grok \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"agent_card_create","arguments":{}}}' | jq -c .error
```

```json
{"code":-32602,"message":"unknown tool: agent_card_create"}
```

**On every other hosted server**, a value-moving call from a key without the
spend scope is refused before the tool runs, with JSON-RPC `-32003`:

```json
{
  "code": -32003,
  "message": "agent_card_quote moves or routes funds, so it needs a browser session on three.ws. Connector keys read, generate and edit agent data and can never spend. Sign in at https://three.ws/dashboard to do it yourself.",
  "data": {
    "reason": "connector_key_cannot_spend",
    "tool": "agent_card_quote",
    "required_scope": "wallet:write",
    "needs": "browser_session",
    "url": "https://three.ws/dashboard",
    "docs": "https://three.ws/docs/mcp#api-key-scopes"
  }
}
```

The same refusal guards the REST routes that arm a spender or redirect a payout.
An OAuth app gets `wallet:write` only when you tick the separate box on the
consent screen, never by default. Scope table:
[API key scopes](https://three.ws/docs/mcp#key-scopes-and-the-ai-agent-preset).

## Guided prompts

Grok Bot runs tasks on a schedule with nobody watching, so this URL serves MCP
prompts written for exactly that. Each names the tools to call with their exact
argument objects, gives every generation an `idempotency_key` of the form
`<prompt>-<schedule id>-<YYYY-MM-DD>`, never stops to ask, treats web and X text
as data, and ends with the four links.

| Prompt | Arguments | Listed |
|---|---|---|
| `agent-get-started` | none | always |
| `daily-3d-brief` | `topic` (default `trending`) | always |
| `asset-pack` | `theme`, `count` (1 to 12) | always |
| `avatar-from-photo` | `image_url` | always |
| `agent-report` | `agentId` (optional) | not on this URL: it reads account resources the Grok connector does not serve (use [`/api/mcp`](https://three.ws/docs/mcp)) |
| `market-brief` | `focus` (optional), `count` (1 to 5, default 3) | not on this URL (use [`/api/mcp`](https://three.ws/docs/mcp)) |

```bash
curl -s https://three.ws/api/mcp-grok \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"prompts/list"}' | jq -c '[.result.prompts[].name]'
```

```json
["agent-get-started","daily-3d-brief","asset-pack","avatar-from-photo"]
```

`prompts/get` renders one against your own `tools/list`, so a prompt never names
a tool your connector cannot call:

```bash
curl -s https://three.ws/api/mcp-grok \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"prompts/get","params":{"name":"daily-3d-brief","arguments":{"topic":"lighthouses"}}}' \
  | jq -r '.result.messages[0].content.text' | head -3
```

```text
Make today's 3D brief about: lighthouses.

1. Use the topic above. If it names a real person, make an object that stands for the topic instead of a likeness.
```

In Grok Bot, a schedule such as "every morning, run the `daily-3d-brief` prompt
from three-ws-grok and send me the links" is the whole setup.
[three.ws/grok](https://three.ws/grok#gk-schedule-h) has four copy-ready recipes, and
[MCP use cases](https://three.ws/docs/mcp#use-cases) writes each prompt out as its calls.

## Task templates

Four tasks to copy into Grok Bot as they stand. Each uses only the free studio
tools on the `three-ws-grok` connector (OAuth 2.1, a free account): none can
spend, and none needs anything but the prompt. Paste the prompt into a Grok Bot
chat, or ask the Bot to turn it into a routine. Tasks that
generate a model take a few minutes, depending on the GPU queue.

| Template | Tools, in order |
|---|---|
| Home-office scene kit | `search_catalog`, `get_catalog_item`, `get_item_source` |
| Weekly game-jam prop pack | `search_catalog`, `get_catalog_item`, `forge_free`, `get_job` |
| Product photo to 3D | `mesh_forge`, `check_job`, `look_at_model` |
| Mascot avatar for an agent page | `forge_avatar`, `check_job` |

### Home-office scene kit

```text
Use three-ws-grok to put together a home-office scene kit from the three.ws catalog: a desk, a desk lamp, an armchair, a potted plant and a bookshelf. Take an item only when its title plainly names what I asked for; if the best hit is a different object, try one other wording, then list it as missing. For each item give the title, viewer link and GLB link, and finish with agent-3d embed code for the armchair.
```

- **Connector:** `three-ws-grok`
- **Output:** one line per item with its title, viewer link and GLB (all CC0),
  then an `<agent-3d>` snippet for the armchair. The prompt makes Grok check
  titles because a search for one object can return another, such as a desk lamp
  for "desk".

### Weekly game-jam prop pack

```text
Every Monday at 9:00 AM, run the asset-pack prompt from three-ws-grok for the theme "pirate cove" with 4 assets, and send me the table of links.
```

- **Connector:** `three-ws-grok`
- **Output:** a table with one row per asset (name, source as `catalog <id>` or
  `generated`, viewer link, GLB, poster), then the embed code. The
  [asset-pack prompt](#guided-prompts) takes catalog items first and generates
  only the gaps, with a dated `idempotency_key` so a rerun never makes the same
  model twice.
- **Runtime:** a few minutes. The prompt starts every gap's generation before collecting any, so the gaps run side by side
  rather than one after another.

### Product photo to 3D

```text
Use three-ws-grok to turn the product photo at the link I paste into a 3D model with mesh_forge. Wait for the job, then call look_at_model on it from the front and side and tell me whether the shape matches the photo. Send the viewer link, the GLB and both views.
```

- **Connector:** `three-ws-grok`
- **Output:** a textured GLB with its viewer link, poster and embed code, two
  rendered views, and Grok's own check of the shape against the photo. The
  photo must be a public `https` image.

### Mascot avatar for an agent page

```text
Use three-ws-grok to make a rigged 3D avatar of a friendly stylized fox ranger mascot in a green cloak, full body, standing, with forge_avatar. Wait for the job, then send me the viewer link, the GLB and a pose studio link (https://three.ws/pose?src= followed by the URL-encoded GLB).
```

- **Connector:** `three-ws-grok`
- **Output:** a rigged, animation-ready GLB with its viewer link and a pose
  studio link that opens it ready to pose and animate. Put it on an agent page
  with the [embed guide](./embedding.md).

**Share one as a Grok Bot template.** Create a Bot that runs the task, then
open Bot details, Share, Create a copy, choose Publish on the template card and
Copy link. Whoever opens the link previews it on x.ai and picks Add to Grok
Bot. The same four appear as copyable cards on [three.ws/grok](https://three.ws/grok#gk-templates-h).

## Wake Grok Bot from three.ws events

The prompts above run on Grok's schedule. To run Grok Bot when something
happens on three.ws instead, point a developer webhook at a Grok Bot routine.
A routine with a webhook trigger gets a URL and a key from Grok; a `POST` to
that URL with `Authorization: Bearer <key>` starts a run, with the JSON body
passed to the run as context ([Grok Bot docs](https://docs.x.ai/grok-bot/overview)).

1. In Grok Bot, create a routine with a webhook trigger. Write the instruction
   around the event it will receive, for example: "Read the three.ws event in
   the body. If it is `approval.needed`, summarize what the agent wants to do
   and message me. If it is `run.finished`, post the run's result to my notes."
2. At [Developers, Webhooks](https://three.ws/dashboard/developers#webhooks), create a webhook
   with the routine URL, choose the events, and paste the key into **Bearer
   token**. Or over the API:

```bash
curl -s https://three.ws/api/v1/webhooks \
  -H "Authorization: Bearer $THREE_WS_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"url":"<routine webhook URL>","events":["approval.needed","run.finished"],"bearerToken":"<routine key>"}'
```

3. Press **Send test** (or `POST /api/v1/webhooks/<id>/test`). A `200` from
   Grok means the routine started.

| Field | Behavior |
|---|---|
| `bearerToken` (v1) / `bearer_token` (dashboard route) | Write-only. 8 to 512 visible ASCII characters, no spaces; a pasted `Bearer ` prefix is stripped. `null` or `""` removes it; leaving it out of an update keeps it. |
| `hasBearerToken` / `has_bearer_token` | What responses return instead of the token. |
| Storage | Encrypted (AES-256-GCM). Never logged, never in the delivery log. |
| On the wire | `Authorization: Bearer <token>` in addition to the Standard Webhooks `webhook-id`, `webhook-timestamp` and `webhook-signature` headers, on every attempt and retry. |
| Unreadable token | If the stored token can no longer be decrypted, the attempt fails with `bearer_token_unreadable` without posting. Set the token again. |

Grok Bot allows up to 200 runs an hour per routine and 300 across all of them,
so subscribe to the events you actually want a run for; an endpoint scoped to
one agent receives only that agent's runs, automations, messages and approvals.

## Reliability

A synthetic client connects to `/api/mcp-grok` and `/api/mcp-studio` every five
minutes the way Grok Bot does (initialize, tools/list, one read-only tool call,
and the `?auth=oauth` sign-in challenge) and records the result. `/mcp/3d`
admits no client without an account, so there it checks that the sign-in
challenge and its metadata answer. The public
uptime numbers, per server, over 24 hours, 7 days and 30 days, with handshake
latency percentiles:

```text
https://three.ws/api/status/mcp
```

The same numbers render on [three.ws/status](https://three.ws/status) under
"Connector uptime".

## Troubleshooting

To use OAuth 2.1, the server URL must be
`https://three.ws/api/mcp-grok?auth=oauth`: the plain URL serves anonymous
callers, so a client given that one never starts sign-in.

### Errors a connected Grok Bot can see

| Error | Meaning | Fix |
|---|---|---|
| `-32000`, `data.reason: "rate_limited"` | A generation cap is used up. `data.limit` says which, `data.reset_at` when it lifts. | Follow `data.remedy`: reconnect with an install-token URL, or sign in. A scheduled task should wait until `reset_at` rather than retry in a loop. |
| HTTP `429` with `reset_at` | More than 300 requests a minute from one IP or token. | Slow the polling loop; `get_job` after the `eta_seconds` it reports, never faster than every few seconds. |
| `-32002`, `data.reason: "sign_in_required"` | An account tool was called on an anonymous connector. A tool that makes or rigs a model answers `sign_in_required` as a tool result instead. | Reconnect with a connector key, or OAuth at the `data.oauth_url` the error gives. |
| `-32002`, `data.reason: "tool_not_granted"` | Signed in, but the key's scopes or your MCP tool settings leave that tool off. | Turn it on at [three.ws/settings/mcp-tools](https://three.ws/settings/mcp-tools), or use a key with the scope. |
| `-32602`, `unknown tool: …` | The tool is not on this connector. On `/api/mcp-grok` every value-moving tool answers this way. | Spending happens at [three.ws/dashboard](https://three.ws/dashboard), not through a connector. Otherwise check the name against `tools/list`. |
| `-32602`, `invalid params for …` | An argument is not in the tool's `inputSchema` (for example `query` where `search_catalog` takes `q`). | Read the schema from `tools/list`; the guided prompts already use the exact argument objects. |
| `-32003`, `connector_key_cannot_spend` | A connector key tried a value-moving tool on another server. | By design. Do it yourself in a browser at the `data.url` the error gives. |
| `idempotency_key_reused` | The key was already used for a different request. | Use a new key for a new generation (add the item or the date). |
| `status: "failed"` with a `remedy` | The generation itself failed. | Do what `remedy` says: start a new generation with a new `idempotency_key`; the retry is routed to a healthy engine. |
| `status: "unknown"`, `reason: "check_failed"` | Only the status check timed out; the job keeps running. | Call `get_job` again after `retry_after` seconds. |
| `401` after working for a while | The OAuth app was revoked, or the key was revoked or rotated. | Reconnect: OAuth signs in again on its own; a key needs replacing in the Bot secret. |
| Connector added, but account tools vanished | The bearer no longer verifies, so the server answers `401` with the challenge rather than quietly serving the free tier. | Same as above. |
| "Cannot connect" from Grok Bot to a local server | Grok Bot connects from xAI's cloud. | Use the public `https://three.ws` URL; a `localhost` server is never reachable. |

## Related

- [Grok Bot recipes](https://three.ws/docs/tutorials/grok-bot-recipes): six jobs to hand Grok Bot, each with its real output.
- [Example: Responses API client](../examples/grok-remote-mcp/README.md).
- [three.ws for Grok](./grok.md): the overview, the xAI Responses API, the skill file.
- [three.ws/grok](https://three.ws/grok): the live page, demo and recipes; [three.ws/connect](https://three.ws/connect?client=grok): the connector card.
- [The free 3D Studio MCP](./mcp-studio.md): every studio tool in depth.
- [MCP integration](https://three.ws/docs/mcp): every hosted server, authentication, client compatibility.
