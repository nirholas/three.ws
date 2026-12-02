# twin campaign progress

Dated entries, newest last, with commit SHAs as `twin-` orders finish. Context: [twin-00-CONTEXT.md](twin-00-CONTEXT.md).

## 2026-12-01

Campaign opened. Research in [docs/research/openusd-twin-startups-2026-12.md](../../../docs/research/openusd-twin-startups-2026-12.md); orders 200 to 208 written.

## 2026-12-02 (order 203)

Office files to factory twin shipped at /twin/new. Commits: e84e5ba5e (core: mapper, ingest, placement, diff, layout, optimizer, simulation, USD export, worker), d80cae7d5 (/api/twin-factory proxy), 01ea6e441 (page, 3D view, catalog match, samples, doc, browser check; swept into a concurrent commit), 3e811145b (docs page index entry). Verified: `scripts/twin-new-browser-check.mjs` 22/22 pass, optimizer -37.3% weighted travel on the fixture (4,642 to 2,911), paint booth bottleneck at 39.4 parts/h against a 40/h ceiling, USD zip with one layer per source file and a `layout` variant set.

Remaining:
- cuOpt GPU lane needs a GPU host; the OR-Tools CPU lane is the default.
- Optimizer worker deploy (owner): `gcloud builds submit --config workers/twin-optimizer/cloudbuild.yaml`, then set `GCP_TWIN_OPTIMIZER_URL` on the API with `--update-env-vars`.
- Room names through `/api/floorplan?action=analyze` are not requested; the simulation runs in the browser only.
- Order 201 loader integration: the USD export is hand-written .usda, openable in the /usd viewer; no loader code is used by the twin page.

## 2026-12-02 order 202 live industrial twin (agent run)

Commits: cb4adf397 (deps), 45ca1217f (bridge, MQTT, Sparkplug B, OPC UA, Home Assistant adapters, shared bindings), 4d335749a (store, migration, pooled runtime, guarded writes, REST, MCP tools), 01ea6e441 (page, committed by order 203's sweep), 5047f0fa3 (page fixes, docs, changelog).
Verified: tests/twin-industrial.test.js and tests/twin-server.test.js against real Mosquitto, a node-opcua server, PGlite with the production schema and the real approvals library; scripts/twin-browser-check.mjs on desktop and phone (no console problems, live values change, setpoint answers approval_required, about 0.7 to 1.1 s from save to first live readout).
Remaining:
- OPC UA dial-out relay for plants that cannot accept inbound connections: not written (agent: next twin run).
- Migration 20261201130000_twin_industrial.sql: apply to production with `npm run db:status` then `npm run db:migrate` (owner gate).
- Home Assistant twin adapter wraps the home bridge unchanged; the home test suite was not re-run for latency after the change.
