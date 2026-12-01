# Six OpenUSD and generative-AI startups, December 2026: what they sell, and how three.ws does all of it better

Research date: 2026-12-01. Source of the list: an NVIDIA Omniverse blog post of 2024-05-01 that profiled six NVIDIA Inception startups from a GTC session on OpenUSD and generative AI. Each company's current product was then read from its own site, its SDK on PyPI, NVIDIA's developer and corporate blogs, and trade press, all on the research date. Every open-source license below was read from the project's LICENSE file (GitHub API `repos/<owner>/<name>/license`) or its registry entry (npm, PyPI) the same day; star counts and last-push dates come from the GitHub API. Our side of every comparison was checked against this repository the same day, with the file that proves it.

Commercial vendors are named by what they sell (owner directive: commercial vendors are never named in committed files). Open-source projects are named because we would depend on them and credit them.

Companions: [3d-landscape-2026-10.md](3d-landscape-2026-10.md) (the October 3D sweep and its license rules), [docs/openusd-export.md](../openusd-export.md), [docs/omniverse-extension.md](../omniverse-extension.md), [docs/simready-assets.md](../simready-assets.md), [docs/home-scene.md](../home-scene.md), [docs/cosmos.md](../cosmos.md).

**Status (2026-12-01):** every build below is a work order in `prompts/finish/` (200 to 208). Start from [the campaign context](../../prompts/finish/_context/twin-00-CONTEXT.md).

## Bottom line

1. **All six sell the same shape of thing: a workstation-class 3D pipeline, quote-only, delivered as services.** None publishes a price. Five of the six are built on a desktop RTX application platform and its proprietary collaboration server; their customers need a GPU workstation or a pixel-streaming bill to see the result. three.ws already runs the hard parts in a browser tab and on our own GPU fleet: generation (Forge), OpenUSD export with physics ([workers/usd-export/](../../workers/usd-export/README.md)), a Kit extension that pulls our models into their stages ([integrations/nvidia/omniverse-kit-extension/](../../integrations/nvidia/omniverse-kit-extension/README.md)), a live device-driven twin ([docs/home-scene.md](../home-scene.md)), scene capture to point clouds and splats, CAD, AR, and scene-conditioned world video ([docs/cosmos.md](../cosmos.md)).
2. **The gap is eight features, not a platform.** Synthetic training data, OpenUSD *loading* in the browser (we only export), industrial protocols (MQTT, OPC UA), office-file-to-twin, lidar ingest, a home configurator with a rules engine, brand-locked product shots, and real-time co-editing. Every one of them has a permissive open-source core we can adopt (license table below).
3. **"Better" is concrete in five ways, and they apply to every item:** it runs in a browser with no workstation; missing assets are generated on demand instead of bought from a store; an agent can drive every step through MCP tools; prices are published and payable per job (x402, Solana first); and both glTF and OpenUSD go in and out, so nobody is locked into one vendor's stage.
4. **One vendor just left the SME market.** The automation vendor's live-twin platform was acquired by a large French PLM company on 2025-07-11 and is being folded into its enterprise suite. Small and mid-size factories that wanted a live twin without an enterprise PLM contract now have no startup option. Order 202 is aimed at that gap.
5. **Two licensing traps to avoid.** The best-known browser USD viewer (needle-tools/usd-viewer) is PolyForm Noncommercial, so it is reference-only; Autodesk's WASM fork of OpenUSD (autodesk-forks/USD) is under the same TOST-1.0 license as OpenUSD itself and is usable. The strongest point-cloud-to-floorplan model (manycore-research/SpatialLM) ships under the Llama 3.2 Community License, so it is gated; Open3D (MIT) plane fitting plus our own deterministic floor plan vectorizer covers the same ground.

## What each one sells, and how we beat it

### 1. The synthetic-data vendor (physically based synthetic computer-vision data)

**What they sell.** Synthetic image datasets for training vision models in remote sensing, defense, healthcare and manufacturing: a hosted platform with drag-and-drop scenario graphs, 3D model, scene and sensor asset management, containerized "channels" (a packaged simulation that defines what gets labeled), auto-labeling of real data, model-performance analysis, a web UI, a Python SDK (on PyPI, version 6.1.2 on the research date) and, since 2025, an MCP server so agents can run jobs. It integrates the desktop platform's synthetic-data replicator. Pricing: quote only, by sensor modality and image count; also sold as a private marketplace offer.

**What we already have.** Thousands of labeled assets ([public/objects/simready/catalog.json](../../public/objects/simready/catalog.json), CC BY 4.0, plus the CC0 object library), on-demand asset generation (Forge), semantic class labels and physics on every USD export ([api/_lib/usd-export.js](../../api/_lib/usd-export.js)), scene-conditioned photoreal video from depth and edge passes ([workers/model-cosmos/](../../workers/model-cosmos)), MCP servers, and x402 pay-per-call on Solana.

**What we lack.** A dataset generator: randomized scenes, exact per-pixel labels, and standard export formats.

**How we beat it (order 200).** A Synthetic Data Studio: pick classes (from the catalog, or type a word and Forge generates the missing asset), pick a scene recipe and a sensor, preview labeled frames instantly in the browser, then run the batch on our GPU fleet. Outputs RGB, depth, normals, instance and semantic masks, 2D and 3D boxes and keypoints as COCO, YOLO and KITTI, with a FiftyOne-loadable manifest. An optional Cosmos pass turns rendered frames photoreal while keeping the labels pixel-exact (the label comes from geometry, never from the generated pixels). Published per-image price, payable per job over x402. Exposed as an MCP tool, so an agent can request "5,000 labeled images of forklifts in a warehouse at dusk" and get a dataset URL back.

Open-source core: google-research/kubric (Apache-2.0, Blender plus PyBullet scene randomization and ground-truth passes; its PyPI build is from 2023, the repo was last pushed 2026-05-21), princeton-vl/infinigen (BSD-3-Clause, procedural indoor and nature scenes, pushed 2026-11-11), mitsuba-renderer/mitsuba3 (BSD-3-Clause, spectral sensor simulation where physical accuracy matters), voxel51/fiftyone (Apache-2.0, dataset introspection), cvat-ai/cvat (MIT, human review of real-data auto-labels), facebookresearch/sam2 (Apache-2.0, auto-labeling real images). BlenderProc is GPL-3.0: usable only as a separate process we never link or ship, so Kubric is preferred.

### 2. The asset-store vendor (cloud USD asset store, lidar-based factory twins, services)

**What they sell.** Services-led digital twins for manufacturing, construction and retail: a cloud asset store built on USD and the desktop platform's collaboration server, connectors and extensions for client tools, and large-scale factory twins assembled from lidar point clouds and other data sources (an EU consortium is the cited customer). The founder also runs a residential outdoor-living 3D business.

**What we already have.** A public asset catalog with an API ([api/catalog.js](../../api/catalog.js), `/api/catalog`), remix lineage and content credentials, video to dense point cloud ([workers/model-video2scene/](../../workers/model-video2scene/README.md), LingBot-Map, Apache-2.0), 360 capture to Gaussian splat ([workers/model-pano2splat/](../../workers/model-pano2splat)), a splat viewer (Spark), and OpenUSD export.

**What we lack.** Ingest of real lidar formats (LAS, LAZ, E57), streaming of billion-point clouds in the browser, BIM (IFC) in and out, and a team asset store with references that update in place.

**How we beat it (orders 204 and 208).** Drop a LAS, LAZ, E57 or PLY file (or film the room) and get a streamable cloud in seconds, a measured floor plan, and a USD or IFC twin. PDAL converts and tiles to COPC on a worker; the browser streams it with level of detail. Walls, floors and ceilings come from RANSAC plane fitting, then our deterministic floor plan vectorizer turns the floor slice into walls, doors and rooms with measured positions. IFC loads and saves through web-ifc. A team workspace holds versioned assets that scenes reference by id, so updating one asset updates every scene that uses it, the same model as USD references.

Open-source core: PDAL/PDAL (BSD), isl-org/Open3D (MIT), `copc` npm (MIT), `3d-tiles-renderer` npm (Apache-2.0), potree/potree (BSD-2-Clause), CesiumGS/3d-tiles-tools (Apache-2.0), ThatOpen/engine_web-ifc (MPL-2.0, file-level copyleft: use unmodified as a dependency), ThatOpen/engine_components (MIT). IfcOpenShell (LGPL-3.0) is fine server side as a dynamically linked library.

### 3. The automation vendor (live-synced factory twin, software-defined automation)

**What they sell.** An edge-to-cloud platform to plan, monitor, control and optimize factory automation: a live-synced digital shadow fed by production data streams, low-code changes, simulation and forecasting, manufacturer-independent machine interoperability, and an explicit goal of replacing conventional PLCs with software-defined automation. A German premium-carmaker innovation hub is the reference install. Acquired 2025-07-11 and folded into a large PLM vendor's enterprise suite.

**What we already have.** The pattern, proven on homes: a multi-tenant bridge runtime that holds live connections, an SSE stream into a 3D scene, objects colored by live state, a ghost for unreachable devices, a stale versus disconnected distinction, guarded writes that answer 409 and ask a human, standing allowances, and agent tools ([docs/home-scene.md](../home-scene.md), measured at 86 ms from a real service call to the SSE frame). Plus an approvals inbox ([api/_lib/approvals.js](../../api/_lib/approvals.js)).

**What we lack.** Industrial protocols and a tag-to-geometry binding.

**How we beat it (order 202).** Generalize the home bridge into a twin bridge with protocol adapters: MQTT (including Sparkplug B), OPC UA, and Home Assistant as the third adapter. In the browser, click any part of the scene and bind a tag to it: color by value, rotate or translate by value, a floating readout, an alarm threshold. History lands in Postgres for trend lines. The agent answers "why is line 2 slow" from live tags plus history, and any write to a setpoint goes through the existing confirmation protocol. We do not try to replace PLCs: we read and supervise them, which is what an SME can adopt this week. Asset Administration Shell import through Eclipse BaSyx gives the twin standard semantics.

Open-source core: `mqtt` npm (MIT), `node-opcua` npm (MIT), open62541/open62541 (MPL-2.0, for an on-premise gateway build), eclipse-basyx/basyx-java-server-sdk (MIT), eclipse-mosquitto/mosquitto (EPL-2.0 or BSD-3-Clause) for the broker in tests, node-red/node-red (Apache-2.0) as an optional on-premise flow front end. ertis-research/opentwins (Apache-2.0) is the closest open reference architecture (Eclipse Ditto plus 3D plus ML); Ditto itself is EPL-2.0 and heavier than we need.

### 4. The SME-twin vendor (factory twins from Excel, PowerPoint and PDF)

**What they sell.** A desktop-platform app that builds a factory or warehouse twin from the files small manufacturers already have: a floor plan pasted on a PowerPoint slide is bitmapped into the twin, Excel rows place machines and fill warehouse racks with real inventory, PDFs are read for layouts. The twin is organized with USD layers, references and variant sets and carries semantic metadata. They are adding text-prompt edits and use NVIDIA cuOpt for layout and intralogistics optimization.

**What we already have.** A deterministic floor plan vectorizer committed today ([src/floorplan/vectorize.js](../../src/floorplan/vectorize.js): Otsu ink mask, stroke-thickness wall filter, skeleton, segments, door and window gaps, room tracing; a concurrent agent is wiring its endpoint and page), a document converter that reads PPTX, XLSX and PDF ([workers/markitdown/](../../workers/markitdown)), `exceljs` already in `package.json`, Scene Studio with a prompt-driven agent tab ([src/scene-studio/](../../src/scene-studio)), the catalog and SimReady assets, and USD export.

**What we lack.** The file-to-layout pipeline, rack and inventory filling, layout optimization and flow simulation.

**How we beat it (order 203).** Drop the spreadsheet, the slide and the PDF together, in a browser. The floor plan becomes measured walls; each spreadsheet row becomes a placed asset (matched to the catalog by name, or generated by Forge when nothing matches); rack rows fill with inventory boxes sized from the sheet. Change the sheet and re-upload: the twin diffs and updates in place. Then two things the vendor sells as consulting: "optimize this layout" (cuOpt or OR-Tools over aisle distances and pick frequencies) and "simulate a shift" (a discrete-event run with throughput and bottleneck heat drawn on the floor). Export as USD with one layer per source file and variant sets per layout option, or as glTF.

Open-source core: NVIDIA/cuopt (Apache-2.0, GPU), google/or-tools (Apache-2.0, CPU fallback so it always runs), SimPy (MIT, PyPI 4.1.2) for discrete-event flow, jaamsim/jaamsim (Apache-2.0) as a reference, `exceljs` (already a dependency), microsoft/markitdown (MIT, already our worker).

### 5. The pre-construction vendor (configure and walk a home before it is built)

**What they sell.** Interactive, immersive pre-construction sales experiences for home builders and communities: home plans turned into virtual model homes, buyers configure finishes and options and explore amenities, and the options shown are wired to the builder's ERP so only buildable options appear. Delivered through the desktop platform with real-time collaboration. Competitors in the same category run on game engines with pixel streaming and a "smart rules engine" so only compatible combinations can be chosen.

**What we already have.** The floor plan vectorizer, material variants ([src/khr-variants.js](../../src/khr-variants.js), wired into `<agent-3d>` in [src/element.js](../../src/element.js)), AR "view in your space" ([api/ar.js](../../api/ar.js)), walk-mode worlds, splat capture of real show homes, an agent with a voice that can act as the sales host, and Forge for furniture.

**What we lack.** A plan-to-house builder (walls extruded to a full house with openings, floors and a roof), an options catalog with compatibility rules and prices, and a builder-side admin of those options without an admin page.

**How we beat it (order 205).** Upload a PDF plan, get a walkable, furnished 3D home in under a minute, in a browser tab on a phone, with no pixel-streaming bill. The builder defines option groups (flooring, cabinets, elevation, upgrades) as a versioned options file or a CSV export from their ERP, with rules (requires, excludes, only-with-plan) evaluated by one pure module that the client and the server both run, so a price a buyer sees is a price the server will honor. The buyer gets a shareable configuration link, an itemized price, AR placement of the house on the lot, and an agent host who answers questions about the plan. Builder-side edits run through a local CLI or the ERP feed, consistent with the no-admin-pages rule.

Open-source core: `exceljs` and the floor plan vectorizer (ours), three.js `ExtrudeGeometry` and three-bvh-csg (MIT) for openings, gltf-transform (MIT) with `KHR_materials_variants`, google/model-viewer (Apache-2.0) attribute patterns already referenced by our AR page.

### 6. The configurator vendor (generative product scenes around a fixed hero asset)

**What they sell.** AI image-generation apps integrated with the desktop platform: drag and drop a product into a scene and generate personalized marketing imagery without a traditional render, with the platform's collaboration server for data management. The category pattern (NVIDIA's "3D conditioning for precise visual generative AI" blueprint) is: an untextured 3D layout plus an on-brand hero asset, rendered to depth and edge maps, then image-to-image generation that must not alter the product.

**What we already have.** The exact conditioning mechanism, in production: `/cosmos` renders a three.js depth pass and an edge pass of the stage and conditions a world model on them ([docs/cosmos.md](../cosmos.md)). Plus Scene Studio for drag-and-drop composition, an SDXL texture worker ([workers/texture/](../../workers/texture)), Forge for props, and the "Use it anywhere" studio for MP4, GIF, stickers and slides (commit c62486c73).

**What we lack.** A still-image lane that keeps the hero product pixel-exact, and batch personalization.

**How we beat it (order 206).** Product Shots: open a product GLB (yours, or a Forge model), drop it into a layout in Scene Studio, describe the setting, and get images and short clips where the product pixels are composited back from the real render, so logos, colors and geometry are never hallucinated. Lighting and shadow from the generated background are matched onto the product with a relight pass so it does not look pasted. Batch mode takes a CSV of audiences or seasons and returns one set per row. Every image carries content credentials naming the source asset.

Open-source core: black-forest-labs/flux code (Apache-2.0) with FLUX.1 [schnell] weights (Apache-2.0); FLUX.1 [dev] weights are non-commercial and excluded. Stability's SDXL plus depth and canny ControlNets (CreativeML Open RAIL++-M, commercial use allowed with use restrictions) is the fallback we already run. The Cosmos lane stays for video. Comfy-Org/ComfyUI (GPL-3.0) is reference only: we orchestrate in our own worker rather than ship a GPL server.

## Cross-cutting: OpenUSD in, real-time collaboration out

Two features every one of the six relies on, and we only have half of:

- **OpenUSD loading in the browser (order 201).** We write USD with physics and pass the validators; we cannot open a `.usd`, `.usda`, `.usdc` or `.usdz` a customer hands us. `@openusd-wasm/three-loader` (npm, MIT, 0.0.17, still early) loads all four into three.js and keeps USD metadata in `userData`. Behind it, autodesk-forks/USD (TOST-1.0, same as Pixar's OpenUSD) is the WASM build to own if the npm package stalls. Load must keep layers, references and variant sets visible in Scene Studio's outliner, and round-trip back through the existing export worker. needle-tools/usd-viewer (PolyForm Noncommercial) is reference-only. The WASM build needs cross-origin isolation headers (`COOP`/`COEP`) for threads, scoped to the pages that use it.
- **Real-time co-editing (order 207).** Every vendor leans on the desktop platform's collaboration server for "live collaboration". Yjs (MIT) with `y-websocket` (MIT) gives Scene Studio a shared document of the scene graph: presence, live cursors and selection, comments pinned to a point in 3D, and per-user undo, with the server persisting snapshots into the same scene versions the agent tab already writes.

## License table (read 2026-12-01)

| Project | License (from the LICENSE file or registry) | Stars, last push | Verdict |
|---|---|---|---|
| PixarAnimationStudios/OpenUSD, `usd-core` 26.11 | TOST-1.0 (Apache-2.0 with a different trademark section) | 7,687, 2026-11-25 | use (already used by the export worker) |
| autodesk-forks/USD (WASM) | TOST-1.0 | 168, 2026-11-25 | use |
| `@openusd-wasm/three-loader` 0.0.17 | MIT | npm | use, pin the version |
| needle-tools/usd-viewer | PolyForm Noncommercial 1.0.0 | 173, 2026-12-01 | reference only |
| google-research/kubric | Apache-2.0 | 2,866, 2026-05-21 | use |
| princeton-vl/infinigen | BSD-3-Clause | 7,502, 2026-11-11 | use |
| mitsuba-renderer/mitsuba3 | BSD-3-Clause | 3,005, 2026-11-28 | use |
| DLR-RM/BlenderProc | GPL-3.0 | 3,826, 2026-01-20 | separate process only; prefer Kubric |
| isaac-sim/IsaacSim | Apache-2.0 for the repo; Kit SDK and assets under NVIDIA terms | 4,571, 2026-11-16 | gated (Kit dependency) |
| isaac-sim/IsaacLab | BSD-3-Clause | 8,768, 2026-12-01 | use where a robot-learning export is requested |
| nvidia-cosmos/cosmos-transfer2.5 | Apache-2.0 code; weights under the NVIDIA Open Model License | 767, 2026-06-30 | use (already a worker); never bundle weights in a package |
| voxel51/fiftyone | Apache-2.0 | 11,360, 2026-12-01 | use |
| cvat-ai/cvat | MIT | 17,239, 2026-12-01 | use |
| facebookresearch/sam2 | Apache-2.0 | 20,269, 2026-05-30 | use |
| `mqtt` 5.17.0 | MIT | npm | use |
| `node-opcua` 2.189.0 | MIT | npm, pushed 2026-12-01 | use |
| open62541/open62541 | MPL-2.0 | 3,293, 2026-12-01 | use unmodified (gateway build) |
| eclipse-basyx/basyx-java-server-sdk | MIT | 84, 2026-11-30 | use |
| eclipse-ditto/ditto | EPL-2.0 | 958, 2026-12-01 | reference (heavier than needed) |
| ertis-research/opentwins | Apache-2.0 | 284, 2026-11-17 | reference architecture |
| eclipse-mosquitto/mosquitto | EPL-2.0 or BSD-3-Clause | 11,519, 2026-11-19 | use (test broker) |
| node-red/node-red | Apache-2.0 | 23,907, 2026-11-24 | optional on-premise front end |
| NVIDIA/cuopt | Apache-2.0 | 1,139, 2026-12-01 | use |
| google/or-tools | Apache-2.0 | 14,482, 2026-12-01 | use (CPU fallback) |
| SimPy 4.1.2 | MIT | PyPI | use |
| jaamsim/jaamsim | Apache-2.0 | 246, 2026-11-24 | reference |
| PDAL/PDAL | BSD | 1,444, 2026-12-01 | use |
| isl-org/Open3D | MIT | 14,271, 2026-11-14 | use |
| potree/potree | BSD-2-Clause | 5,689, 2026-11-20 | use or reference |
| `copc` 0.0.9 | MIT | npm | use |
| `3d-tiles-renderer` 0.5.4 | Apache-2.0 | npm | use |
| CesiumGS/3d-tiles-tools | Apache-2.0 | 549, 2026-12-01 | use |
| manycore-research/SpatialLM | Llama 3.2 Community License | 5,181, 2026-06-26 | gated; Open3D plus our vectorizer instead |
| ThatOpen/engine_web-ifc | MPL-2.0 | 1,110, 2026-12-01 | use unmodified |
| ThatOpen/engine_components | MIT | 770, 2026-11-23 | use |
| IfcOpenShell/IfcOpenShell | LGPL-3.0 | 3,014, 2026-12-01 | server side, dynamically linked |
| yjs/yjs, `y-websocket` 3.1.0 | MIT | 23,129, 2026-11-23 | use |
| specklesystems/speckle-server | Apache-2.0 except the enterprise directories | 865, 2026-11-25 | reference |
| black-forest-labs/flux (FLUX.1 schnell) | Apache-2.0 | 26,089, 2025-07-31 | use; FLUX.1 dev weights excluded |
| Comfy-Org/ComfyUI | GPL-3.0 | 149,509, 2026-12-01 | reference |
| AcademySoftwareFoundation/MaterialX | Apache-2.0 | 2,319, 2026-11-28 | use (USD material round trip) |
| rerun-io/rerun | Apache-2.0 | 11,899, 2026-12-01 | optional sensor-log viewer for the twin bridge |

Avoided outright: AGPL viewers and dashboards (we would have to publish our server source), noncommercial floor plan datasets, and any business-source-licensed MQTT broker.

## Ranked plan

Ranked by (revenue or reach) times (how much of it already exists here), divided by build cost.

1. **200 Synthetic Data Studio.** Highest willingness to pay of the six, and the most of it already exists (catalog, Forge, labels on export, Cosmos, x402). Paid per image on Solana.
2. **206 Product Shots.** Reuses the Cosmos conditioning path; sells to every brand, not only to factories.
3. **201 OpenUSD in the browser.** Unblocks 202 to 205 and makes us the place where a USD file from any of these vendors can be opened without a workstation.
4. **205 Home configurator.** Builds directly on the floor plan vectorizer landing today.
5. **203 Office files to factory twin.** Same vectorizer, plus the markitdown worker we already run.
6. **202 Live industrial twin.** Largest code delta, but the bridge pattern is proven and the SME market just lost its startup option.
7. **204 Reality capture to twin.** Lidar and IFC; extends the capture lanes.
8. **207 Real-time co-editing** and **208 team asset store with references.** Multiply the value of every item above.

## How we would know it worked

Each order defines its own Definition of done. Campaign-level measures, read from production after each ships: datasets generated and paid for per week (200), product-shot jobs and repeat users (206), USD files opened per week and the share that round-trip without validator errors (201), configurations shared per builder (205), twins created from office files (203), live tags bound and agent questions answered against them (202), cloud points ingested (204), and sessions with more than one editor (207).
