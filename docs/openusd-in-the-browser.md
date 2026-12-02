# OpenUSD in the browser

Open, inspect, edit and re-export OpenUSD stages (`.usd`, `.usda`, `.usdc`, `.usdz`, or a folder of layers) at `/usd`, with no install.

## What it does

- Opens a single file, a dropped folder, a `?model=<url>` link, or a worker output. Scale (`metersPerUnit`) and up axis come from the stage, and the viewer corrects for both.
- Lists the layer stack, references and payloads, and every variant set. Switching a variant re-composes the stage and the scene changes.
- Measures in meters and feet, and shows prim metadata.
- Downloads the edited stage as USDA, USDZ or GLB.
- Validates the stage with the server-side usdchecker step (Validate panel).

## Engine and isolation

The full engine is the OpenUSD WebAssembly build from `@openusd-wasm/three-loader` (MIT). It is a pthreads build and needs cross-origin isolation, so only `/usd` and the engine assets are served with COOP, COEP and CORP headers (see `vercel.json`). Every other page stays embeddable and never downloads the engine: it is imported only when a stage is opened.

When a page is not isolated (for example `<agent-3d src="x.usdz">` inside a third-party site), the loader falls back to the basic reader built on three's USD loader. The loader import path is `src/usd/usd-loader.js`.

## Validation and inspection service

usdchecker has no WebAssembly build, so validation runs in the standalone `workers/usd-check` service (FastAPI, `usd-core` UsdValidation plus the NVIDIA asset validator).

- `POST /api/usd/validate`: body is the stage bytes. `passed` is true when usdchecker reports 0 errors. The asset validator report is returned separately.
- `POST /api/usd/inspect` (worker route `/inspect`): units, axis, variants, composition arcs and bounds read with the reference OpenUSD.
- MCP tool `inspect_openusd` (free, read-only): takes a public `url`.
- Environment: `GCP_USD_CHECK_URL` and `GCP_RECONSTRUCTION_KEY` on the API service. Without them the endpoints answer 503 `not_configured`.

Deploy: `gcloud builds submit --config workers/usd-check/cloudbuild.yaml .` (service `usd-check-service`, min instances 0).

## Tests

- `tests/e2e/usd-viewer.spec.js` opens five usd-export outputs, the Apple sample USDZ files and NVIDIA SimReady assets, and asserts scale and up axis against bounds computed with pxr (`tests/fixtures/usd/reference-bounds.json`). Fetch the published assets with `scripts/usd-fetch-reference-assets.mjs`.
- `tests/usd-loader.test.js`, `tests/usd-validate-api.test.js`, `tests/mcp-export-openusd.test.js`, `workers/usd-check/test_check.py`.

## Licenses

The OpenUSD engine is distributed under the Tomorrow Open Source Technology License 1.0 (TOST-1.0), and the three.js loader wrapper under MIT. Both notices ship with the package.

## Known limits

- A dropped folder has no server behind it. The engine requests sibling textures and external material files over the network, so they come back 404 and the stage opens without them (geometry, layers, payloads and variants are all intact). Pack the folder into a `.usdz`, or open it from a hosted `?model=<url>`, to get its textures.
- Skinned assets are shown in the pose their skeleton gives at time zero. The unit scale is folded into the skeleton's bind data so a rigged asset opens at its real size.

