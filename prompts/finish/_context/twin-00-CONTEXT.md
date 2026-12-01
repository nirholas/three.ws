# twin: shared context for every `twin-` work order

Not a work order. Never run this file; read it when an order names it.

## What the campaign is

On 2026-12-01 we researched six NVIDIA Inception startups that build on OpenUSD and generative AI (synthetic training data, a cloud USD asset store with lidar twins, a live factory automation twin, factory twins from office files, pre-construction home configurators, and generative product scenes) and worked out how three.ws does everything each one sells, better. The findings, license verdicts and ranking are in [docs/research/openusd-twin-startups-2026-12.md](../../../docs/research/openusd-twin-startups-2026-12.md). The owner's rule: adopt open-source projects where the license allows instead of reinventing them; where it does not, build our own and use the project only as reference.

## What "better" means in every order

1. Runs in a browser tab, phone included. No workstation, no pixel-streaming bill.
2. Missing assets are generated on demand by Forge instead of bought from a store.
3. An agent can drive every step: each feature ships an MCP tool next to its REST route.
4. A published price, payable per job over x402 with Solana as the first rail. Free tiers stay free.
5. glTF and OpenUSD both go in and out. Nothing locks the user to one vendor's stage.

## License rules (apply to every order)

| Verdict | Meaning | Examples |
|---|---|---|
| use | Dependency or worker lane as-is. Keep the notice. | Kubric, Infinigen, Mitsuba 3, FiftyOne, SAM 2, mqtt, node-opcua, BaSyx SDK, cuOpt, OR-Tools, SimPy, PDAL, Open3D, copc, 3d-tiles-renderer, web-ifc (unmodified), That Open components, Yjs, FLUX.1 schnell, MaterialX, `@openusd-wasm/three-loader`, autodesk-forks/USD |
| separate process | Copyleft that is fine only when never linked or shipped. | BlenderProc (GPL-3.0), IfcOpenShell (LGPL-3.0, dynamic link) |
| reference | Build our own; copy no code or assets. | all six commercial vendors, needle-tools/usd-viewer (PolyForm Noncommercial), ComfyUI (GPL-3.0), Eclipse Ditto, OpenTwins, JaamSim, Speckle enterprise directories |
| gated | Usable only after an owner action or with enforcement. | SpatialLM (Llama 3.2 Community License), NVIDIA Open Model License weights (never bundle in a package), Isaac Sim's Kit SDK dependency, FLUX.1 dev (non-commercial, excluded) |

Re-read the upstream LICENSE file on the day you adopt: `gh api repos/<owner>/<name>/license --jq .content | base64 -d | head -30`. `NOASSERTION` from the API means read the file.

## Facts every order relies on

- Commercial vendors are never named in committed files (owner directive); describe them by what they sell. Open-source projects are named and credited.
- Solana first (CLAUDE.md). Any payment, ownership or provenance step is built on Solana first.
- Do not rebuild what exists. Read these before designing: OpenUSD export [workers/usd-export/](../../../workers/usd-export/README.md) and [api/_lib/usd-export.js](../../../api/_lib/usd-export.js); the Kit extension [integrations/nvidia/omniverse-kit-extension/](../../../integrations/nvidia/omniverse-kit-extension/README.md); SimReady assets [docs/simready-assets.md](../../../docs/simready-assets.md); the live home twin and its bridge runtime [docs/home-scene.md](../../../docs/home-scene.md); Cosmos depth and edge conditioning [docs/cosmos.md](../../../docs/cosmos.md); Scene Studio [src/scene-studio/](../../../src/scene-studio); material variants [src/khr-variants.js](../../../src/khr-variants.js); the floor plan vectorizer [src/floorplan/vectorize.js](../../../src/floorplan/vectorize.js); document conversion [workers/markitdown/](../../../workers/markitdown); point clouds [workers/model-video2scene/](../../../workers/model-video2scene/README.md); splats [workers/model-pano2splat/](../../../workers/model-pano2splat); CAD [workers/cad-forge/](../../../workers/cad-forge/README.md); approvals [api/_lib/approvals.js](../../../api/_lib/approvals.js).
- The floor plan vectorizer was committed on 2026-12-01 and a concurrent agent was wiring `api/floorplan.js` and its page. Orders 203 and 205 consume that work; check `git log --oneline -- src/floorplan api/floorplan.js` and build on what landed rather than writing a second one.
- GPU workers deploy from their own `workers/<name>/cloudbuild.yaml` pinned to the `three-ws-build@` service account, prefer GCP (credits are pre-approved, see `docs/ops/gcp-credits-plan.md`), and need a README. Shared worker code is vendored and checked by `npm run check:vendored`. Caller glTF is meshopt-decoded before a worker reads it.
- Forge lanes that are measurably working are protected (CLAUDE.md "Forge" section, `docs/ops/forge-protected-lanes.md`). These orders call Forge; they never retune it.
- No admin pages (owner rule). Operator and builder-side actions are local CLIs with `--prod-env` or a data feed.
- Every new page: `data/pages.json`, the route in `vercel.json` and `vite.config.js`, a STRUCTURE.md row, a doc in `docs/`, and a `data/changelog.json` entry (then `npm run build:pages`). Details: the `changelog-and-docs` skill.

## Order map

| Order | Item | Depends on |
|---|---|---|
| 200 | Synthetic Data Studio (labeled datasets from Forge and catalog assets) | none |
| 201 | OpenUSD in the browser (load, inspect, round-trip) | none |
| 202 | Live industrial twin (MQTT, OPC UA, tag-to-geometry binding) | 201 helps, not required |
| 203 | Office files to factory twin (XLSX, PPTX, PDF; optimize; simulate) | floor plan endpoint, 201 for USD layers |
| 204 | Reality capture to twin (LAS, LAZ, E57, COPC streaming, IFC) | none |
| 205 | Home configurator (plan to house, options and rules, share, AR) | floor plan endpoint |
| 206 | Product Shots (hero-locked generative imagery and clips) | none |
| 207 | Real-time co-editing in Scene Studio (Yjs) | none |
| 208 | Team asset store with references | 207 helps, not required |

Run 200 and 206 first (highest revenue, most reuse). 201 before the USD-layer parts of 203 and 205.

## Progress log

Append dated entries to [twin-PROGRESS.md](twin-PROGRESS.md) with commit SHAs as orders finish.
