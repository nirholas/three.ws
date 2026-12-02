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
- `GET/POST /api/twin/:id/relay` (relayed OPC UA twins: relay status, and mint the plant agent token, shown once), and the agent socket `GET /api/twin-relay/:id` (WebSocket upgrade, `Authorization: Bearer <token>`).
- MCP tools: `twin_list`, `twin_list_tags`, `twin_read_values`, `twin_tag_history`, `twin_explain_alarm`, `twin_propose_setpoint`. `twin_explain_alarm` states the threshold crossed, how far over, when, and the recent trend from live value plus history; it does not guess a cause the data cannot show.

## Verify it

- `npx vitest run tests/twin-industrial.test.js tests/twin-server.test.js tests/twin-relay.test.js`: real Mosquitto in Docker, a real node-opcua server, the production schema on PGlite and the real approvals library.
- `HOME_LIVE=1 HOME_ALLOW_LOCAL_INSTANCE=1 npx vitest run tests/twin-homeassistant-live.test.js tests/home-runtime-live.test.js`: a real Home Assistant container. The adapter carries a real service call to a good twin sample (median 127 ms, worst 167 ms of six, including the REST round trip) and the home bridge's own view stays correct.
- `node scripts/twin-browser-check.mjs [--phone]`: the real page in headless Chromium against the real handlers, a real broker and a plant simulator ([scripts/twin-dev-server.mjs](../scripts/twin-dev-server.mjs)). It binds the tank level in the editor, watches live values change, proposes a setpoint and reads the hover card. It also measures publish to colour: it pauses the simulator, publishes a known level from the harness at a recorded time, and times when the bound mesh's material colour changes in the page (`window.__twinScene` probe), over 12 alternating samples. Measured 2026-12-02 with host load 55 to 70: median 20 ms, worst 43 ms (budget 250 ms; the check fails above it). Publish to painted frame is also reported, but headless Chromium rasterizes in software, so under that load a frame took 120 ms to 2.3 s or did not land within 3 s; the data path is not what bounds it.

## Plants behind a firewall: the dial-out relay

A plant network that cannot accept inbound connections runs one small agent, [scripts/twin-relay-agent.mjs](../scripts/twin-relay-agent.mjs), on a machine that can reach the OPC UA server. The agent only dials out: one WebSocket to three.ws and TCP to the single `--target host:port` you give it.

1. Create an OPC UA twin with `relay: true` in its connection settings. No address is probed and the endpoint host is never resolved by three.ws.
2. `POST /api/twin/:id/relay` returns the token once (only its sha256 is stored) and the exact command. Minting again rotates the token and disconnects the old agent.
3. Run `node scripts/twin-relay-agent.mjs --url wss://three.ws/api/twin-relay/<id> --token twr_... --target 192.168.10.20:4840` on the plant network. It reconnects with backoff.

three.ws opens a loopback listener per connected twin and the OPC UA adapter dials that. Bytes are carried as opaque TCP frames ([relay-protocol.js](../api/_lib/twin/relay-protocol.js)), so a Sign or SignAndEncrypt secure channel stays end to end between three.ws and the plant server. The agent, not three.ws, chooses what is dialled, so a stolen token cannot be used to scan the plant network, and the SSRF guard is not relaxed for anything else. Writes still go through the approvals inbox exactly as for a direct twin.

The relay session lives on the server instance that accepted the agent's WebSocket, so the API service runs with session affinity on (enabled in production, revision 00566 onward).

## Not built yet

Nothing from the original order. The migration `20261201130000_twin_industrial.sql` is applied in production.
