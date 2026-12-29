# Live industrial twin

A 3D scene of a plant or building whose parts move, change colour, show readouts and light up alarm outlines from live MQTT and OPC UA tags, in a browser tab. Open it at `https://three.ws/twin/<id>`; start one at [three.ws/twin/new](https://three.ws/twin/new).

## What it does

- **Connect a source.** MQTT (JSON payloads and Sparkplug B, TLS, username or password, or client certificate), OPC UA (security modes, browse, monitored items with server-side deadband), or Home Assistant. Credentials are encrypted at rest with the platform secret store and never returned by any read.
- **Bind a tag to a mesh.** Click a part in the editor, pick a tag from the browse list, then choose any mix of: colour ramp, rotation, translation, readout, and an amber or red alarm outline. The same pure module validates a binding in the browser and on the server and evaluates it for every frame, so the two cannot drift.
- **Never empty.** A tag that goes quiet is ghosted (stale), a lost link greys every bound part but keeps the last value (disconnected), and an OPC UA bad status is shown as bad. The scene does not clear.
- **History.** Per-minute aggregates (average, min, max, last, count) are kept. Hover or tap a bound part for a last-hour sparkline. `GET /api/twin/:id/history?tag=...&format=csv` downloads the series.
- **Asset names.** `POST /api/twin/:id/aas` imports an Asset Administration Shell (version 3 JSON, following the BaSyx metamodel field names) and names and groups tags from it.
- **Scene.** A glTF/GLB or OpenUSD URL (`.usd`, `.usda`, `.usdc`, `.usdz`), saved on the twin.

## Writes are never automatic

`POST /api/twin/:id/write` and the MCP tool `twin_propose_setpoint` only create an approval and answer `409 approval_required`. Nothing is sent to the plant. The write runs when a person approves it in the approvals inbox. The executor re-checks the tag against the twin's `writeTopics` allowlist, so an approved write to a tag outside it still fails. Every attempt is logged.

## Safety

- **Dial guard.** Hosts are resolved, private and link-local addresses are refused, the resolved address is pinned and the original name is used as the TLS server name.
- **Ownership** is checked on every query.
- **Tag text is plant-controlled.** It is rendered with `textContent`, quoted in CSV with a formula-prefix guard, and never treated as an instruction by the agent tools.

## Runtime shape

The bridge to your source is held only while someone is watching: it closes after five minutes without a subscriber and reopens from the stored config on demand. History is recorded only while a bridge is held, so a twin nobody is watching has gaps.

## API

- `GET/POST /api/twin`, `GET/PATCH/DELETE /api/twin/:id` (PATCH takes `bindings`, `label`, `scene`).
- `GET /api/twin/:id/stream` (SSE: `snapshot`, `sample`, `status`, `heartbeat`).
- `GET /api/twin/:id/browse`, `GET /api/twin/:id/history`, `POST /api/twin/:id/write`, `POST /api/twin/:id/aas`.
- MCP tools: `twin_list`, `twin_list_tags`, `twin_read_values`, `twin_tag_history`, `twin_explain_alarm`, `twin_propose_setpoint`. `twin_explain_alarm` states the threshold crossed, how far over, when, and the recent trend from live value plus history; it does not guess a cause the data cannot show.
