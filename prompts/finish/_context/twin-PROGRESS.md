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
