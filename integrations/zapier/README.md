# three.ws for Zapier

A [Zapier Platform CLI](https://docs.zapier.com/platform/build-cli/overview) app that brings three.ws 3D generation, the 3D model library and three.ws agents into Zapier. It is built on the public three.ws REST API and connects with a three.ws API key. User docs: [docs/zapier.md](../../docs/zapier.md), served at https://three.ws/docs/zapier. Submission steps: [SUBMITTING.md](SUBMITTING.md).

## What it does

| Kind | Key | Label | Endpoint |
|---|---|---|---|
| Trigger | `new_generation` | New 3D Model Generated | `GET /api/forge/mine` |
| Trigger | `generation_failed` | 3D Model Generation Failed | `GET /api/forge/mine?include=unfinished` |
| Trigger | `new_model` | New 3D Model in Library | `GET /api/avatars` |
| Trigger | `new_agent` | New Agent | `GET /api/v1/agents` |
| Trigger | `new_agent_message` | New Agent Message | `GET /api/v1/agents/:id/messages` |
| Trigger | `agent_run_finished` | Agent Run Finished | `GET /api/v1/agents/:id/runs` |
| Action | `generate_model` | Generate 3D Model | `POST /api/forge`, then `GET /api/forge?job=` |
| Action | `save_model` | Save 3D Model to Library | `POST /api/avatars/from-forge` |
| Action | `update_model` | Update 3D Model | `PATCH /api/avatars/:id` |
| Action | `create_agent` | Create Agent | `POST /api/v1/agents` |
| Action | `update_agent` | Update Agent | `PATCH /api/v1/agents/:id` |
| Action | `delete_agent` | Delete Agent | `DELETE /api/v1/agents/:id` |
| Action | `send_message` | Send Message to Agent | `POST /api/v1/agents/:id/messages` |
| Action | `start_run` | Start Agent Run | `POST /api/v1/agents/:id/runs` |
| Search | `find_generation` | Find 3D Model Generation | `GET /api/forge?job=` |
| Search | `find_model` | Find 3D Model in Library | `GET /api/avatars/:id`, or the library by name |
| Search | `find_agent` | Find Agent (with Find or Create Agent) | `GET /api/v1/agents/:id`, or the agent list by name |

Four hidden triggers fill the dropdowns: agents and 3D models (paged through Zapier's cursor store), the language models that can use tools and are up now (`GET /api/v1/models`), and the strategy presets (`GET /api/v1/strategies`).

## Design notes

- **Every trigger polls.** three.ws webhooks exist (`/api/v1/webhooks`), but the free developer plan allows two, and a Zapier REST hook would use one slot per Zap. Polling works on every plan and uses no slots. Zapier deduplicates by `id`, so every trigger returns records newest first with a stable `id`.
- **Generate 3D Model stays inside Zapier's 30 second limit.** It polls the job at most six times, three seconds apart, and stops early if 24 seconds have passed. A draft that is cached or quick comes back with its GLB. A job still running returns its job ID; Find 3D Model Generation or the New 3D Model Generated trigger picks it up.
- **Start Agent Run waits for short runs.** With Wait for Result on (the default), the action follows the run's event stream (`GET /api/v1/runs/:id/events`) for up to 20 seconds, so a short goal comes back with its result inside the step. A longer run returns its current status; Agent Run Finished picks up the end.
- **The key goes to three.ws only.** `beforeRequest` attaches `Authorization: Bearer <key>` and `x-forge-client: zapier` only when the host is `three.ws`, so a GLB URL on another host never sees the key.
- **Errors say what to do.** 401 raises `ExpiredAuthError`, so Zapier asks the user to reconnect. 429 raises `ThrottledError` with the server's `Retry-After`. Everything else carries the API's message, code and HTTP status. Searches turn a 404 into "nothing found" so search-or-create works.
- **Connector keys cannot spend.** The connection asks for a key with the Connector preset (`read generate agents:write`). Nothing in the app can move funds.

## Develop

```bash
cd integrations/zapier
npm install
npm test                 # definition, plumbing and replay suites, offline
npm run validate         # zapier-platform validate (Zapier's own schema check)
```

The offline suites:

- `test/definition.test.js` runs the definition through `zapier-platform-schema` and checks the review rules that can be checked mechanically (Title Case labels, "Triggers when" descriptions, help text on every input, a sample that covers every output field).
- `test/plumbing.test.js` covers the key scoping, the 429 and error mapping, and dropdown paging across pages.
- `test/replay.test.js` replays `test/fixtures/live-run.json`, a recorded run of every step against production. Every request the app makes must match the recorded method, URL, query and body, in order.

The live run is opt-in, because it creates and deletes a real agent, starts a two-step run, submits a draft generation, and saves one private model:

```bash
ZAPIER_LIVE=1 THREE_WS_API_KEY=<Connector key> npm test
ZAPIER_LIVE=1 ZAPIER_RECORD=1 THREE_WS_API_KEY=<Connector key> npm test   # and re-record the fixture
```

It runs inside `zapier-platform-core`'s app tester, the same runtime Zapier uses. The recording never contains request headers, and it is refused if the key appears anywhere in it. `test/minimize.js` trims each response before it is written: it drops Forge's `manage_token` and the key's id, and keeps only the parts of the model and strategy lists the dropdowns read.

`npm run check:integrations -- zapier` from the repo root runs the offline suites and the validator.

## Files

| Path | Purpose |
|---|---|
| `index.js` | The app: auth, middleware, triggers, creates, searches, search-or-create |
| `authentication.js` | API key field, connection test (`GET /api/v1/me`), connection label |
| `lib/api.js` | Origin, auth middleware, error mapping, paging helpers |
| `lib/fields.js` | Shared input and output fields |
| `lib/samples.js` | Samples taken from the recorded production run |
| `triggers/`, `creates/`, `searches/` | One module per operation (the agent actions share `creates/agents.js`) |
| `test/scenario.js` | The one scenario the live and replay suites both run |
| `test/minimize.js` | What the live run keeps of each response in the recording |
| `test/fixtures/` | The recorded production run, and a recorded Forge cache hit |
