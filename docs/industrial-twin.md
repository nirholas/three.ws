# Live industrial twin

A 3D scene of a plant or building whose parts move, change colour, show readouts and light up alarm outlines from live MQTT and OPC UA tags, in a browser tab. Open it at `/twin/<id>`.

## What it does

- **Connect a source.** MQTT (JSON payloads and Sparkplug B, TLS, username or password, or client certificate), OPC UA (security modes, browse, monitored items with server-side deadband), or Home Assistant. Credentials are encrypted at rest with the platform secret store and never returned by any read.
- **Bind a tag to a mesh.** Click a part in the editor, pick a tag from the browse list, then choose any mix of: colour ramp, rotation, translation, readout, and an amber or red alarm outline. The same pure module ([src/twin/bindings.js](../src/twin/bindings.js)) validates a binding in the browser and on the server and evaluates it for every frame, so the two cannot drift.
- **Never empty.** A tag that goes quiet is ghosted (stale), a lost link greys every bound part but keeps the last value (disconnected), and an OPC UA bad status is shown as bad. The scene does not clear.
- **History.** Per-minute aggregates (average, min, max, last, count) are kept in Postgres. Hover or tap a bound part for a last-hour sparkline. `GET /api/twin/:id/history?tag=...&format=csv` downloads the series.
- **Asset names.** `POST /api/twin/:id/aas` imports an Asset Administration Shell (version 3 JSON, following the BaSyx metamodel field names) and names and groups tags from it.
- **Scene.** A glTF/GLB or OpenUSD URL (`.usd`, `.usda`, `.usdc`, `.usdz`, loaded through [src/usd/usd-loader.js](../src/usd/usd-loader.js)), saved on the twin.

## Writes are never automatic

`POST /api/twin/:id/write` and the MCP tool `twin_propose_setpoint` only create an approval and answer `409 approval_required`. Nothing is sent to the plant. The write runs when a person approves it in the [approvals inbox](../api/_lib/approvals.js) (executor `twin_write`, venue is `auto: false`). The executor re-checks the tag against the twin's `writeTopics` allowlist, so an approved write to a tag outside it still fails. Every attempt is logged in `twin_write_log`.

## Safety

- **Dial guard.** Hosts are resolved, private and link-local addresses are refused, the resolved address is pinned and the original name is used as the TLS server name. `TWIN_ALLOW_LOCAL=1` is a development seam, ignored on Cloud Run and in production.
- **Ownership** is a `where user_id` predicate on every query.
- **Tag text is plant-controlled.** It is rendered with `textContent`, quoted in CSV with a formula-prefix guard, and never treated as an instruction by the agent tools.

## Runtime shape

Cloud Run has several instances and no session affinity, so a held bridge is a cache: a pooled bridge per twin, closed after five minutes without a subscriber, reopened from the stored config on demand. History is recorded only while a bridge is held, so a twin nobody is watching has gaps. Samples are flushed to Postgres every 30 seconds and on close.

## API

- `GET/POST /api/twin`, `GET/PATCH/DELETE /api/twin/:id` (PATCH takes `bindings`, `label`, `scene`).
- `GET /api/twin/:id/stream` (SSE: `snapshot`, `sample`, `status`, `heartbeat`).
- `GET /api/twin/:id/browse`, `GET /api/twin/:id/history`, `POST /api/twin/:id/write`, `POST /api/twin/:id/aas`.
- MCP tools: `twin_list`, `twin_list_tags`, `twin_read_values`, `twin_tag_history`, `twin_explain_alarm`, `twin_propose_setpoint`. `twin_explain_alarm` states the threshold crossed, how far over, when, and the recent trend from live value plus history; it does not guess a cause the data cannot show.

## Verify it

- `npx vitest run tests/twin-industrial.test.js tests/twin-server.test.js`: real Mosquitto in Docker, a real node-opcua server, the production schema on PGlite and the real approvals library.
- `node scripts/twin-browser-check.mjs [--phone]`: the real page in headless Chromium against the real handlers, a real broker and a plant simulator ([scripts/twin-dev-server.mjs](../scripts/twin-dev-server.mjs)). It binds the tank level in the editor, watches live values change, proposes a setpoint and reads the hover card.

## Not built yet

- The OPC UA dial-out relay for plants that cannot accept inbound connections. The adapter connects out to the endpoint; a plant-side agent that dials in is not written.
- The migration `20261201130000_twin_industrial.sql` is written and verified on the isolated database but has not been applied to production.
