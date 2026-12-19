# Full 3D studio roadmap

The goal: anything a person or an AI agent can do in a mature 3D toolchain (generate, edit, render, animate, simulate, build interactive worlds, publish) they can do on three.ws, in the browser or over MCP, without installing anything.

This page maps that goal against what three.ws ships today and turns every gap into a to-do. It covers capability only; the platform phases live in [WHATS-NEXT.md](../WHATS-NEXT.md).

**Status:** **Have** = live or in-repo and usable. **Partial** = the core exists, a named piece is missing. **Gap** = not built.
**Size:** **S** = days, **M** = one to three weeks, **L** = a month or more.
**Phase:** **Now**, **Next**, **Later**. Order is by value to agents and users, not by date.

---

## 1. AI generation

| ID | Capability | Status | Today | To do | Size | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| G1 | Text to 3D | Have | Forge, `/api/forge`, MCP `text_to_3d` | | | |
| G2 | Image to 3D, one to six views | Have | Forge image mode, MCP `image_to_3d` | | | |
| G3 | Sketch to 3D | Have | Forge sketch mode | | | |
| G4 | Full PBR output (base color, metallic, roughness, normal) on every quality tier | Partial | PBR on the `high` tier | Report which maps each lane returns in the job result; show a per-map viewer on `/m/:id`; add PBR to `standard` where a lane supports it | M | Now |
| G5 | Instant draft preview: a rough mesh in seconds while the full job runs | Gap | Jobs take about 30 to 90 s | Add a fast feed-forward preview lane on our own GPU; stream the preview into the Forge stage, then swap in the final model | M | Now |
| G6 | Texture any existing mesh (upload a GLB, describe the look, get it painted) | Partial | `retexture_model`, `workers/texture` (text-guided texturing, region retexture) | Forge entry point "Texture my model" for uploaded meshes; multi-view-consistent texturing so seams do not show; image-reference texturing | M | Now |
| G7 | Edit part of a generated model (regenerate one region, keep the rest) | Partial | Region retexture; restyle variants in `/restyle` | Geometry region edit: select a region, describe the change, regenerate only that region; keep lineage as a new version | L | Next |
| G8 | Variants from one generation (same subject, different seeds or styles) | Partial | Restyle variants | "More like this" on every Forge result: N variants as one batch, compare in a grid | S | Now |
| G9 | One generation, several outputs: mesh, Gaussian splat and radiance field | Partial | Mesh from Forge; splat from a photo via `/api/forge-splat` | Let any Forge job also return a splat; show mesh and splat side by side | M | Next |
| G10 | Click an object in a busy photo and get just that object in 3D, at the right pose and scale | Partial | Diorama photo mode boxes objects and forges each crop | Point or mask prompt on the photo; keep each object's pose, scale and placement; rebuild the whole photographed scene from the parts | M | Next |
| G11 | Full human body from one photo (body shape and pose, not only the face) | Partial | Selfie to avatar | Body-shape and pose reconstruction from one full-body photo, fitted to our rig | L | Later |
| G12 | Run on a smaller GPU (low-memory profiles for self-hosters and node operators) | Partial | Your GPU lane, open node-operator client | Documented low-memory profiles per engine; auto-pick a profile from the detected GPU | S | Next |

## 2. Generative pipelines and node graphs

| ID | Capability | Status | Today | To do | Size | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | Visual node graph that chains generation and mesh steps | Have | `/forge/workflows` (typed ports, step cache, re-run from a failed node, batches), `/workbench` | | | |
| P2 | Run a saved workflow headless by id, from the API and MCP | Gap | Workflows run in the browser | `POST /api/workflows/:id/run` plus an MCP tool `run_workflow`; the same runner on the server | M | Now |
| P3 | The workflow travels with its output (open a GLB or PNG and get the graph that made it back) | Gap | JSON import and export only | Embed the graph in GLB `extras` and PNG metadata; drop a file on `/forge/workflows` to restore it | S | Now |
| P4 | Community node packs (anyone publishes nodes, others install them) | Gap | Fixed node registry | Node pack manifest, sandboxed execution, install from a registry page, versioning | L | Next |
| P5 | Public workflow gallery (share, fork, rate) | Gap | Browser autosave | Publish a workflow to a gallery with a preview render; one-click fork | M | Next |
| P6 | 2D image steps inside the graph (text to image, inpaint, upscale, guided generation) | Have | `/forge/workflows` Image group: Text to image, Edit image, Inpaint (mask painter), Upscale, Guided image, feeding Generate 3D; also in headless runs ([docs](./forge-workflows.md#image-steps)) | Upscale is a labelled Lanczos resize: an AI upscaler waits for a GPU host (measured too slow for the shared CPU) | M | Next |
| P7 | Multi-view image step (one image in, consistent turnaround views out) | Gap | | Node and MCP tool; feeds G2 for better backs of objects | M | Next |
| P8 | Model manager (which engines and weights are installed on a self-hosted node, update or remove them) | Gap | | Page and API for node operators | M | Later |
| P9 | Video generation steps (turntable or short clip of a model) | Have | `/forge/workflows` Video node: turntable, orbit and rise, push in or reveal as an MP4 rendered on the device, or a Grok cinematic clip that falls back to the device render; headless runs use Grok; MCP `render_model_video` ([docs](./forge-workflows.md#video)) | | S | Next |

## 3. Mesh processing

| ID | Capability | Status | Today | To do | Size | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| M1 | Repair, smooth, decimate, remesh | Have | `src/mesh-ops`, Forge Optimize, remesh endpoint | | | |
| M2 | Auto-rig, rig check | Have | Auto-rig, Rig Doctor | | | |
| M3 | Segment a model into parts | Have | MCP `segment_model`, workflow node | | | |
| M4 | UV unwrap | Gap | | Server step (and node) that unwraps any mesh with low stretch | M | Now |
| M5 | Texture baking: high-poly detail to a low-poly normal map, vertex color to texture, AO bake | Gap | | Bake step after decimate so game-ready models keep their detail | M | Now |
| M6 | Splat to mesh and mesh to splat | Gap | | Conversion steps both ways, as nodes and MCP tools | M | Next |
| M7 | Booleans and CSG on any mesh (union, cut, intersect) | Partial | One-off use on a single page | General step and editor tool | S | Next |
| M8 | Format coverage: USD (USDA/USDC) import and export, VRM export, DAE import | Partial | glTF, FBX, OBJ, STL, PLY, USDZ, 3MF; OpenUSD export work in `docs/openusd-export` | Finish USD both ways; add VRM export for rigged avatars | M | Next |

## 4. Gaussian splats and captured scenes

| ID | Capability | Status | Today | To do | Size | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| S1 | View splats in the browser (PLY, SPZ, SPLAT, KSPLAT, SOG) | Have | `/splat` | | | |
| S2 | Train a splat from captured footage | Partial | 360 footage to splat (pano2splat: structure from motion, training, quality gate) | Accept an ordinary phone video or a photo set, not only 360 footage; product page with upload, progress and result | M | Now |
| S3 | Splat editor: brush, box and sphere select, delete, crop, transform, color adjust, undo | Gap | | Editor mode on `/splat` | L | Now |
| S4 | Merge several splats and meshes into one scene | Gap | | Multi-asset scenes in the splat editor and in Scene Studio | M | Next |
| S5 | Compress and publish a splat (small file, share link, embed snippet) | Partial | Loads compressed formats | Compress on save, host on our storage, share page and `<agent-3d>` support for splats | M | Next |
| S6 | Camera flythrough: keyframe a camera path, export a video | Partial | Saved hotspots | Path editor between hotspots, smooth playback, MP4 export | M | Next |

## 5. Real-time rendering

| ID | Capability | Status | Today | To do | Size | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | HDRI lighting, tone mapping, soft shadows, quality tiers | Have | `src/shared/cinematic-render.js` on every viewer | | | |
| R2 | WebGPU renderer with WebGL fallback across all viewers | Partial | Used in Restyle | Move the shared stage to the WebGPU renderer with automatic fallback | L | Next |
| R3 | Post-processing presets (bloom, ambient occlusion, depth of field, color grading, antialiasing) | Gap | | Presets in the shared render module, toggles in Scene Studio and the embed | M | Now |
| R4 | Visual shader and material node canvas | Have | Scene Studio Nodes tab: node canvas with typed wires, List view, presets, per-account material library, materials by prompt (works with Grok), Agent tab and `build_material_graph` MCP tool ([docs](./scene-studio.md#nodes-tab-tsl-material-graph)) | Library needs migration `20261219152245_material_graphs.sql` applied in production | M | Next |
| R5 | Progressive path-traced stills ("final render" button) | Gap | | Path-traced still render in Scene Studio and Forge, PNG export | M | Later |
| R6 | Performance inspector overlay on any scene (scene graph, draw calls, frame time, memory) | Gap | | Keyboard shortcut overlay in the shared stage | S | Now |
| R7 | Instancing and automatic LOD for large scenes | Partial | LODs in Asset Studio | Shared helper used by worlds and Scene Studio | M | Later |

## 6. Interactive worlds and game building

| ID | Capability | Status | Today | To do | Size | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| W1 | Text or photo to an interactive, playable scene | Have | Scene Forge, Diorama | | | |
| W2 | Physics in any scene (rigid bodies, colliders, joints, character controller) | Partial | Physics world in `/play` | Physics in Scene Studio and Scene Forge scenes; auto-colliders from the simulation readiness grade | M | Now |
| W3 | Navigation mesh and pathfinding so agents walk around obstacles to a goal | Have | Recast bake from any scene (`src/shared/navmesh/`), Scene Studio Navigation tab with click-to-walk in Play and Agent tab `bake_navmesh` / `walk_to`, planned walks on `/walk`, MCP `walk_session_open` / `walk_to` / `walk_state`, voice walks with Grok ([docs](./navmesh.md)) | `nav_state` needs migration `20261219120000_walk_control_nav_state.sql` applied in production | M | Now |
| W4 | Animation state machines and blend trees (idle, walk, run, blend by speed) | Partial | Clips plus runtime IK layers | Graph of states and transitions per avatar; editor and runtime | M | Next |
| W5 | Behaviors attached to objects (scripts per object, events, triggers) | Partial | Scene Forge writes whole-scene code | Per-object behavior components, editable in Scene Studio and writable by the agent | M | Next |
| W6 | Spatial audio (sounds placed in the scene, falloff, ambience) | Gap | | Audio components in the shared stage and Scene Studio | S | Next |
| W7 | In-world UI (3D buttons, panels and HUD that also work in VR) | Gap | | UI component set for scenes | M | Later |
| W8 | Particle systems authored in the editor | Partial | GPU particle effects on specific pages | Particle component and editor panel | M | Later |
| W9 | Export a built scene or game as a standalone web build (zip, PWA) and hosted link | Partial | Scene Forge hosts scenes at `/scene-forge/:id` | Download a standalone build; installable PWA; desktop and mobile wrappers later | M | Next |
| W10 | Multiplayer for creator-made scenes (shared state, presence) | Partial | Multiplayer in `/play`, co-editing in Scene Studio | Creator SDK to make any published scene multiplayer | L | Later |

## 7. Editors and authoring

| ID | Capability | Status | Today | To do | Size | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| E1 | Scene editor with real-time co-editing and an agent that edits by prompt | Have | `/scene` (Collab tab, Agent tab) | | | |
| E2 | Ready-made asset browser (CC0 models, HDRIs, materials) | Have | Asset catalog, CC0 libraries | Drag from the catalog straight into Scene Studio | S | Now |
| E3 | Keyframe animation editor (keys on any property, curve editor, clip mixing) | Partial | Timeline playback in Scene Studio | Keying, curve editing, clip layering | L | Next |
| E4 | Weight painting and rig fix-up | Gap | Auto-rig and Rig Doctor diagnose | Paint weights on a rigged mesh; fix what Rig Doctor flags | M | Next |
| E5 | Poly modeling tools (extrude, bevel, loop cut, merge) | Gap | | Edit mode in Scene Studio | L | Later |
| E6 | Sculpting brushes on any mesh | Partial | Sculpt tools inside Asset Studio workspaces | General sculpt mode in Scene Studio | L | Later |
| E7 | Procedural modeling as a node graph | Partial | Procedural generators in Asset Studio (plants, buildings) | Geometry node graph that reuses the Forge Workflows editor | L | Later |
| E8 | Cloth, soft body and fluid simulation with bake to animation | Gap | | Cloth first (wardrobe drape), then soft body | L | Later |
| E9 | Script console and add-on API in the editor | Partial | The Agent tab runs editor commands | User script console; add-ons as installable packages | M | Next |
| E10 | Live code playground with shareable links and a runnable examples gallery | Partial | Model playground; demos hub | Code-and-preview sandbox; every example a link that opens in it | M | Next |
| E11 | 3D drawing strokes in space (annotate or sketch inside a scene) | Gap | | Stroke tool in Scene Studio and AR | M | Later |

## 8. Developer building blocks

| ID | Capability | Status | Today | To do | Size | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | One-tag embed of an agent or model | Have | `<agent-3d>` | | | |
| D2 | Whole scenes in HTML markup (entities with components, VR-ready) | Partial | Single-element embeds | `<three-scene>` plus component attributes (model, light, physics, sound, behavior), built on the shared stage | M | Next |
| D3 | Declarative React components and hooks | Partial | The asset catalog emits React source | Published `@three-ws/react` package | M | Next |
| D4 | Helper set: orbit and fly controls, environment presets, contact shadows, 3D text, HTML overlays pinned to objects, fit-to-bounds camera, staging presets | Partial | Pieces inside our own viewers | Export them as one documented helper package usable by D2 and D3 | M | Next |
| D5 | Live inspector on any embedded scene (toggle with a shortcut, edit and copy changes) | Gap | | Built on R6 | S | Next |

## 9. VR and AR

| ID | Capability | Status | Today | To do | Size | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| X1 | AR: place models in your room on phones | Have | `/ar`, `/ar/studio`, "View in your space" | | | |
| X2 | VR mode on every scene and embed (headset, controllers, teleport) | Partial | `/xr` and a few surfaces | One "Enter VR" in the shared stage | M | Next |
| X3 | Hand tracking and grab in VR | Gap | | Hand input, grab and throw on physics objects | M | Later |

## 10. Agents driving 3D tools

| ID | Capability | Status | Today | To do | Size | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | Agent generates, rigs, animates and checks its own model | Have | 3D Studio MCP, 3D Vision (`look_at_model`) | | | |
| A2 | Agent edits a live three.ws scene open in the user's browser, from any MCP client | Partial | The Agent tab inside `/scene` | MCP tools (`scene_get`, `scene_add`, `scene_set`, `scene_screenshot`) that reach the user's open Scene Studio session through the collab channel | M | Now |
| A3 | Agent drives the user's open desktop 3D suite: read the scene, add and change objects and materials, run code, screenshot the viewport, import library assets | Partial | Headless local MCP and Forge import plugins ([integrations](../integrations/README.md)) | Live add-on that connects the user's running app to the MCP server; viewport screenshots back to the agent | M | Now |
| A4 | Agent drives a game engine editor: scenes, objects, scripts (create and edit), console logs, play mode, tests | Partial | Engine bridges import Forge models ([engine bridges](engine-bridges.md)) | Editor-control MCP for each supported engine, on the same bridge contract | L | Next |
| A5 | Agent runs whole pipelines, not single calls | Partial | Single tools | Ships with P2 | | Now |

---

## Roadmap

### Now

- [ ] G5 Instant draft preview lane
- [ ] G6 Texture any uploaded mesh
- [ ] G4 Report and show PBR maps per lane
- [ ] G8 "More like this" variants
- [ ] P2 Run saved workflows by API and MCP (covers A5)
- [ ] P3 Embed the workflow in its outputs
- [ ] M4 UV unwrap step
- [ ] M5 Texture baking step
- [ ] S2 Phone video or photo set to splat
- [ ] S3 Splat editor
- [ ] R3 Post-processing presets
- [ ] R6 Performance inspector overlay
- [ ] W2 Physics in Scene Studio and Scene Forge
- [x] W3 Navmesh and `walk_to` for agents (bbb2a5c648, 3bf30a9d94, 24dff36a0b, c3d3ddedd4, 7d25d4840b, f206630059, 8beac37156, 8b0eb9d627)
- [ ] E2 Drag from the catalog into Scene Studio
- [ ] A2 MCP control of a live Scene Studio session
- [ ] A3 Live desktop 3D suite add-on

### Next

- [ ] G7 Regenerate one region of a model
- [ ] G9 Mesh plus splat from one job
- [ ] G10 Click-to-3D from a busy photo, with layout
- [ ] G12 Low-memory GPU profiles
- [ ] P4 Community node packs
- [ ] P5 Workflow gallery
- [x] P6 2D image nodes (10852ec9fc, 188ca4c7ac, d52a219c29)
- [ ] P7 Multi-view image node
- [x] P9 Turntable and camera-move video node (e499e32346, 89f757d61d, 65a50bf824)
- [ ] M6 Splat to mesh and back
- [ ] M7 Booleans as a general tool
- [ ] M8 USD both ways, VRM export
- [ ] S4 Mixed splat and mesh scenes
- [ ] S5 Compress, host and embed splats
- [ ] S6 Camera flythrough to video
- [ ] R2 WebGPU across the shared stage
- [x] R4 Material node canvas (26f022923a, c6e38edfb8, 8a9b96ad6c, ac5166ca6f, f7e297e6ba, 4b37697996)
- [ ] W4 Animation state machines
- [ ] W5 Per-object behaviors
- [ ] W6 Spatial audio
- [ ] W9 Standalone web build export
- [ ] E3 Keyframe animation editor
- [ ] E4 Weight painting
- [ ] E9 Script console and add-ons
- [ ] E10 Code playground and examples gallery
- [ ] D2 `<three-scene>` markup
- [ ] D3 React package
- [ ] D4 Helper package
- [ ] D5 Live inspector on embeds
- [ ] X2 VR mode everywhere
- [ ] A4 Game engine editor control

### Later

- [ ] G11 Full body from one photo
- [ ] P8 Model manager for node operators
- [ ] R5 Path-traced stills
- [ ] R7 Shared instancing and LOD
- [ ] W7 In-world UI
- [ ] W8 Particle editor
- [ ] W10 Multiplayer SDK for creator scenes
- [ ] E5 Poly modeling
- [ ] E6 Sculpt mode
- [ ] E7 Procedural geometry nodes
- [ ] E8 Cloth and soft body simulation
- [ ] E11 3D drawing strokes
- [ ] X3 Hand tracking

### How to work an item

1. Claim it: open an issue titled with the ID and name (for example `W3 Navmesh and walk_to for agents`) and link this page.
2. Build it to the definition of done in [CLAUDE.md](../CLAUDE.md), including the MCP tool where the row names one, so agents get every feature people get.
3. Tick the box here and change the row's status in the same commit.

---

## Grok build queue (2026-12-18)

Items Grok can power now. Done so far: `editXaiImage` in `api/_lib/xai-image.js` (6de32f7) and Grok-painted turnaround views in `api/_mcp3d/text-to-image.js` (c593d3b), both live in production since the 2026-12-18 build and verified on a full install on 2026-12-19.

- [x] P7 Turnaround views: Grok image edit paints side and back views before multi-view reconstruction (c593d3b). Since 2026-12-19 Grok paints them only for an account with an xAI key: its own key saved under Provider keys at `/dashboard/account`, or the three.ws key for internal accounts (`xaiKeyFor`). Other jobs use Vertex when it is configured, or keep the single view.
- [ ] Deploy c593d3b and 6de32f7 (owner OK), then run one real one-image Forge job on the self-host lane and confirm the response reports the added views
- [x] Run `tests/forge-multi-view-fail-open.test.js` and the `tests/api/forge-*` suites on a host with a full `npm ci` (2026-12-19, Node 24.24.0, commit 62f7595fd: multi-view 57/57, `tests/api/forge-*` 107 files 3,235/3,235, nothing failed)
- [ ] G8 "More like this": Grok image edit makes N variant reference images from a result, each forged as a batch, compared in a grid (Small)
- [x] P6 2D image nodes in `/forge/workflows`: Grok generate and edit as nodes feeding image to 3D (741373548f, 10852ec9fc, 188ca4c7ac)
- [x] P9 Turntable video node: Grok cinematic clip from a model render through `POST /api/v1/models/hero-clip` (e499e32346, 89f757d61d)
- [x] Exact lip sync: Grok text to speech with per-character timestamps drives avatar visemes (3c813c8, 97843ec, 66abfe0, 998667c, b145f8d)
- [ ] A2 Agent edits a live Scene Studio session: Grok 4.7 tool calling plus remote MCP tools `scene_get`, `scene_add`, `scene_set`, `scene_screenshot` over the collab channel (Medium)
- [ ] P2 Run saved workflows by API and MCP (`run_workflow`), so Grok can run whole pipelines over remote MCP (Medium)
- [ ] G6 Texture an uploaded model: render views, Grok edit restyles each, project back onto the mesh (Medium)
- [x] R4 Materials by prompt: Grok structured output builds the TSL material graph (8a9b96ad6c, f7e297e6ba, 4b37697996)
- [x] W3 Voice "walk to" for agents: navmesh is ours, Grok realtime voice function tools issue the command (Medium) (7d25d4840b, 0df6ae471a)
- [x] Quality critique loop: Grok vision reviews the six-angle render from `/api/3d/look` and proposes targeted fixes (Medium). Shipped 2026-12-19 as `POST /api/3d/critique`, MCP `critique_model` and the model page's Review panel ([3d-critique.md](./3d-critique.md))
- [ ] Open a GitHub issue per Now item in this page (owner asked to consider)
- [ ] Open PRs to awesome-mcp-servers, awesome-claude-code, awesome-ai-agents, awesome-threejs (needs owner OK)
- [ ] Free a few MB on /home so the session memory note can be written
