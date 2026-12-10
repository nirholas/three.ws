# Grok 3D starter

Grok 3D starter is a small Node.js web app, aimed at developers, that lets you chat with Grok and get a textured 3D model back on the page by having Grok call the three.ws MCP server.

Chat with Grok and a real, textured 3D model appears on the page. Ask for "a small brass desk
lamp" and Grok calls the [three.ws](https://three.ws) MCP server, a GLB renders on the GPU, and
it lands on a lit stage you can orbit. Say "make it chrome" and Grok refines the same model.

It is one small Node server and one page: no framework, no build step, one dependency
(`three`). Fork it and make it yours.

- **Grok** runs the conversation through the [xAI Responses API](https://docs.x.ai/developers/rest-api-reference/inference/responses)
  and decides which tool to call, using xAI's [remote MCP tools](https://docs.x.ai/developers/tools/remote-mcp).
- **three.ws** does the 3D work through its MCP server at `https://three.ws/api/mcp-grok`:
  catalog search, free text-to-3D generation, refinement, and render status.
- **Your server** holds both keys. The browser never sees them.

New here? [LEARN.md](./LEARN.md) is the ten-minute path from clone to a model on the stage.

## Quick start

You need Node `^22.20.0 || >=24.5.0` (the `engines` field in `package.json`) and two keys:

| Key | Where to create it | Why |
| --- | --- | --- |
| `XAI_API_KEY` | [console.x.ai](https://console.x.ai) | Grok runs the chat. |
| `THREE_WS_API_KEY` | [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) | Making a model needs a three.ws account. A free account is enough. |

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/nirholas/three.ws.git
cd three.ws && git sparse-checkout set satellites/grok-3d-starter
cd satellites/grok-3d-starter
npm ci
cp .env.example .env      # then paste both keys into .env
npm start
```

The sparse checkout downloads only this folder (about 7 MB) from the [three.ws repository](https://github.com/nirholas/three.ws/tree/main/satellites/grok-3d-starter). Copy it anywhere and it runs on its own.

Open <http://localhost:8080>. If a key is missing or wrong, the page says which one, where to
create it, and the exact `.env` line to add, instead of showing the chat.

Push the folder to a repository of your own and it works in GitHub Codespaces too: add both keys as
Codespaces secrets (the dev container asks for them) and the server starts on port 8080 by itself.

## What happens when you send a message

```
browser ── POST /api/chat ──▶ server.mjs ── POST /v1/responses (stream) ──▶ xAI
   ▲                              │                                          │
   │   server-sent events:        │                                          ▼ Grok calls tools
   │   text, tool calls, results, │                              three.ws MCP (mcp-grok)
   └── render progress, model ◀───┘ ◀── get_job polling until the GLB is ready ┘
```

1. The page posts your message, the previous response id, and the model on the stage.
2. The server calls xAI with `stream: true` and one MCP tool. Its `authorization` is your three.ws
   key and its `allowed_tools` is limited to `search_catalog`, `forge_free`, `refine_model`,
   `check_job` and `get_job`, so Grok cannot reach anything else on the server.
3. Every stream event is passed on as it arrives: Grok's text, each tool call with its name and
   arguments, and each tool result.
4. Generation takes a few minutes, longer than one model turn. When a tool answers "still
   rendering", the server follows the job with `get_job` (sending live progress to the page),
   then starts a new round with `previous_response_id` so Grok hears that the model is ready.
5. The last response id goes back to the page, so "make it chrome" continues the same
   conversation and refines the same model.

Nothing on the page waits on a timer: every loading state, progress bar and tool row is drawn
from a real stream event.

## Files

| Path | What it does |
| --- | --- |
| `server.mjs` | HTTP server: static files, `/api/status`, `POST /api/chat` (server-sent events), CSP. |
| `lib/xai.mjs` | Builds the Responses API request and turns xAI stream events into page events. |
| `lib/chat.mjs` | One chat turn: rounds, job following, continuation with `previous_response_id`. |
| `lib/continuation.mjs` | Decides whether a turn is done or needs another round. |
| `lib/mcp.mjs` | Direct JSON-RPC calls to the three.ws MCP server (`get_job` polling, key check). |
| `lib/tool-results.mjs` | Reads three.ws tool results: pending job, model, catalog, sign-in, failure. |
| `lib/errors.mjs` | One clear message per failure (xAI 401/400/403/429/5xx, three.ws key, render). |
| `lib/validate.mjs` | Input validation, body size cap, per-address rate limit. |
| `lib/status.mjs` | Checks both keys once with their cheapest call, for the setup panel. |
| `public/` | The page: chat column, tool timeline, version strip, setup panel, 3D stage. |
| `shared/sse.js` | The server-sent events parser, used by the server and the page. |
| `test/` | `node:test` suites, with real captured fixtures. |
| `scripts/` | Live checks and the repository check. |

## Settings

Everything is read from the environment or `.env`. Only the two keys are required.

| Variable | Default | Meaning |
| --- | --- | --- |
| `XAI_API_KEY` | | xAI key. |
| `THREE_WS_API_KEY` | | three.ws key. |
| `XAI_MODEL` | `grok-4.7` | Any model at [docs.x.ai/developers/models](https://docs.x.ai/developers/models). |
| `XAI_REASONING_EFFORT` | `low` | `low`, `medium`, `high` or `xhigh`. |
| `PORT` | `8080` | Port to listen on. |
| `HOST` | `0.0.0.0` | Address to bind. |
| `THREE_WS_MCP_URL` | `https://three.ws/api/mcp-grok` | The three.ws MCP server Grok is given. |
| `XAI_RESPONSES_URL` | `https://api.x.ai/v1/responses` | The Responses API endpoint the server posts to. |
| `RATE_LIMIT_PER_MINUTE` | `8` | Chat messages per minute per address. |
| `MAX_RENDER_WAIT_SECONDS` | `900` | How long one turn follows a render before giving the viewer link. |
| `TRUST_PROXY` | off | Set to `1` behind a proxy that appends `X-Forwarded-For`. |

## When something goes wrong

Each failure has its own card with what happened and how to fix it:

- **Missing key:** the setup panel replaces the chat and names the key.
- **xAI did not accept the API key** (401 or 400): replace `XAI_API_KEY`.
- **xAI rate limit** (429): wait the number of seconds shown, then retry.
- **three.ws sign-in required:** the three.ws key is missing on the request; create one.
- **three.ws did not accept the key:** create a new key and replace `THREE_WS_API_KEY`.
- **Render failed:** the three.ws message, a retry button, and the viewer link when there is one.

## Tests and live checks

```bash
npm test                  # node:test suites, no network
npm run check             # structure, no secrets in the tree, every link reachable
npm run live:three-ws     # the three.ws half: the same MCP calls, a real GLB (THREE_WS_API_KEY)
npm run live:xai-401      # the xAI half without a key: xAI's 401 and the page's error card
npm run live:xai          # the full run: Grok makes a model, then refines it (both keys)
```

Fixtures under `test/fixtures/` say where they came from. A file marked `captured` is a real
answer recorded from the live service. The one xAI stream marked `documented` is assembled from
xAI's published event shapes (its header lists the doc pages), with real three.ws tool results
inside; `npm run live:xai -- --capture DIR` records a real one to replace it.

## Deploy

Anywhere Node runs:

```bash
npm ci --omit=dev
XAI_API_KEY=... THREE_WS_API_KEY=... npm start
```

On Google Cloud Run, straight from the source (the included `Dockerfile` is used):

```bash
gcloud run deploy grok-3d-starter --source . --region us-central1 --allow-unauthenticated \
  --set-env-vars XAI_API_KEY=xai-...,THREE_WS_API_KEY=sk_live_...
```

For anything public, keep the keys in Secret Manager and pass them with `--set-secrets` instead.
The rate limit is per instance and in memory; put a shared limit in front of it if you expect
heavy traffic.

## FAQ

### What do I need to run it?

Node `^22.20.0 || >=24.5.0` and both keys, `XAI_API_KEY` and `THREE_WS_API_KEY`, in `.env`. If either is missing or malformed, the page shows a setup panel that names the key, where to create it and the exact `.env` line to add, instead of the chat. The one runtime dependency is `three`.

### Do my keys reach the browser?

No. The server holds both keys and makes every call to xAI and to three.ws itself. The browser only talks to `/api/chat` and `/api/status` on your own server, and the server sends a content security policy with the page.

### Which three.ws tools can Grok call?

Five: `search_catalog`, `forge_free`, `refine_model`, `check_job` and `get_job`. The request to xAI lists them in `allowed_tools`, so Grok cannot call anything else on the three.ws MCP server. For common objects it is told to search the catalog first, and otherwise to call `forge_free` with the `draft` tier.

### Why does a model take minutes, and what if it takes too long?

Text-to-3D generation takes longer than one model turn. When a tool reports that the job is still rendering, the server follows it with `get_job`, streams the progress to the page, and then starts another round with `previous_response_id` so Grok learns the model is ready. After `MAX_RENDER_WAIT_SECONDS` (default 900) it stops waiting and gives the viewer link.

### How do I change the Grok model or its reasoning effort?

Set `XAI_MODEL` (default `grok-4.7`) and `XAI_REASONING_EFFORT` (`low`, `medium`, `high` or `xhigh`, default `low`) in `.env` or the environment. An unrecognized effort value falls back to `low`.

### How does "make it chrome" refine the same model?

The page sends the previous response id and the model currently on the stage with each message, and the server continues that conversation with `previous_response_id`. Grok then calls `refine_model` on the existing model instead of generating a new one.

### Can I run the tests without keys?

Yes. `npm test` runs the `node:test` suites with no network, and `npm run check` verifies the repository structure, that no secrets are in the tree, and that every link resolves. The `live:*` scripts call the real services and need the keys they name.

### How do I deploy it?

Anywhere Node runs with `npm ci --omit=dev` and `npm start`, or on Cloud Run from source using the included `Dockerfile`. Behind a proxy that appends `X-Forwarded-For`, set `TRUST_PROXY=1` so the per-address rate limit sees real client addresses. The rate limit is per instance and kept in memory.

## About

three.ws is a member of xAI's Grok for Startups program. This starter uses only public APIs:
the xAI Responses API and the three.ws MCP server.

## License

Apache-2.0
