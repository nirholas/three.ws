# Scene Studio: the full three.js editor, in your browser

Scene Studio is the complete [mrdoob/three.js](https://github.com/mrdoob/three.js) editor (release r184, MIT-licensed), vendored into three.ws and wrapped in the site chrome. It is the heavyweight scene tool: import GLBs and other assets, move and rotate and scale them with transform gizmos, edit materials and lights and cameras through a full property sidebar, script objects with live JavaScript, play the scene, and export it. Where [Scene Composer](./compose.md) is a focused avatar-plus-props arranger and [Animation Studio](./animation-studio.md) is a posing and keyframing tool, Scene Studio is the general-purpose 3D authoring surface underneath them.

Page: [/scene](https://three.ws/scene)

## Why it exists

Most of the three.ws studios are purpose-built: one does avatars, one does poses, one does materials. That focus is a feature, but it leaves a gap for the times you want to just open a real 3D editor and build a scene with no rails. Rather than reinvent that, three.ws vendors the canonical three.js editor, the same tool the three.js project itself ships, and mounts it inside the platform so it inherits the nav, the theme, and the handoff plumbing. You get a mature, battle-tested editor with an object hierarchy, a scripting console, undo/redo, and glTF export, and it speaks the same GLB format every other three.ws surface produces and consumes.

## How it works

The editor is ported from the upstream `editor/index.html` with a small set of local changes: it mounts into a container under the site nav instead of taking over `document.body`, it drops the service worker, and it applies three.ws chrome overrides. It is dark-locked, because the vendored editor CSS only ships a dark theme. The core is the upstream `Editor` object driving the standard panels: `Viewport`, `Toolbar`, `Sidebar`, `Menubar`, `Player`, and the `Animation` timeline, all wired through the editor's signal bus.

- **Import.** Drag assets into the viewport or use the menubar's import. GLB/glTF load through the shared loader (`loader.js`), which decodes meshopt- and Draco-compressed buffers, so three.ws models load without extra steps. The editor also handles the other formats the upstream editor supports.
- **Transform.** Select an object in the hierarchy or viewport and use the translate/rotate/scale gizmos. The sidebar exposes exact numeric transforms.
- **Materials, lights, cameras.** The Object, Geometry, and Material tabs in the sidebar edit every property the three.js material and light models expose: color, metalness, roughness, maps, intensity, shadows, fog, background, and environment.
- **Scripting.** The editor bundles CodeMirror (with JavaScript and GLSL modes) and a Tern.js autocomplete engine seeded with three.js type definitions, so you can attach live scripts to objects and write shaders with completion.
- **Play and export.** The Player runs the scene (scripts included). The menubar exports the scene or selected objects to glTF/GLB, and the Draco encoder is bundled for compressed export.

### The three.ws layer

Six sibling modules sit on top of the vendored editor without touching `vendor/**`. They are the difference between a mirror of the upstream demo and a surface that belongs to this platform:

- **A quick-action bar** (top right, clear of the sidebar): **Import from Forge** takes a GLB URL from a [Forge](./forge.md) or Forge Max result and adds it through the same undo-able path as a drag-and-drop import; **Export** writes a Web GLB or an AR bundle (`.usdz` for iOS Quick Look) in one click; **Share** uploads the scene and opens the platform's "Embed this model" panel with an iframe, web-component, and `<agent-3d>` snippet.
- **An empty state.** A brand-new scene holds nothing but the default camera, which renders as a bare grid. The overlay on that grid says what a starting point looks like (drag a `.glb` in, pick a primitive from **Add**, or import a model you already generated) and retires itself the moment the scene has content, including a scene restored from autosave.
- **Designed failures.** A dead link, a private URL, a blocked cross-origin fetch, or a failed upload each surface in the platform's toast with the likely cause named and a fallback to try, rather than in a native `alert()` box.
- **Accessible icon-only controls.** The vendored translate/rotate/scale gizmo buttons and the animation timeline's play/pause/stop transport are icon-only `<button>`s with no accessible name. The studio gives all six names read from the editor's own string table, so they stay translated, and mirrors the active gizmo mode into `aria-pressed` so it is both announced and reachable by keyboard.

### Agent tab

A fifth sibling module, the **Agent** tab in the sidebar, lets you drive the open scene by typing instead of clicking. It is a small chat panel next to the vendored Scene/Project/Settings tabs. Type a prompt ("add a red cube to the left of the chair", "make the sphere metallic"), and a free, keyless model (the same free-first provider chain the rest of the platform's chat surfaces use, see [docs/free-llm-providers.md](./free-llm-providers.md)) reads the scene and calls real editing tools: add a primitive or a Forge-generated object, move/rotate/scale a named object, or recolor a material. Every tool call runs as a genuine `editor.execute(Command)`, the exact call the toolbar and menus make, so it shows up in the hierarchy, undoes with Edit > Undo, and persists through the same autosave as a manual edit.

Every prompt that changes the scene pushes a numbered **version**: a snapshot of the scene plus a screenshot of the viewport at that moment, so you can see what changed without hunting through the hierarchy. Click an earlier version's thumbnail to restore it; that restore is itself one more undoable edit; a mis-restore is one Ctrl+Z away, same as any other mistake in the editor.

### Nodes tab (TSL material graph)

The sixth sibling module is the **Nodes** tab: a node-based material editor for [TSL](https://github.com/mrdoob/three.js/wiki/Three.js-Shading-Language) (Three.js Shading Language), the node system behind three.js's `WebGPURenderer` and `MeshStandardNodeMaterial`. A graph of typed nodes (UV, time, world and local position, normals, constants, colours, textures, math, noise, fractal noise and triplanar noise) feeds five outputs: Base color, Emissive, Roughness, Metalness and Opacity. **Apply to selected object** compiles it into a real `MeshStandardNodeMaterial` and puts it on the object through the editor's `SetMaterialCommand`, so Edit > Undo puts the old material back, like any other material edit. Node materials draw only on three.js's `WebGPURenderer` (WebGPU, or its WebGL 2 backend where WebGPU is missing), so the first apply switches Project > Renderer to WebGPU and says so. A node material saves into the scene (autosave, scene files, co-editing) as a plain PBR material that carries its graph, and is compiled back into the live node material when the scene loads. Export and Share write that same plain material into the GLB (the graph's nearest colours, plus Roughness and Metalness when wired to a number), since glTF has no node graphs.

- **Canvas.** Pan by dragging the background or scrolling, zoom with Ctrl+scroll, a pinch or the +/- buttons, and drag nodes by their header. Drag from an output dot to an input dot to wire them; the wire is type-checked while you drag, and a wire that cannot fit (a colour into Metalness, say) is refused with the reason. Shift-drag box-selects, Delete removes the selection, a node of a kind this build does not know (from a newer scene file, say) shows as a dashed Unknown card you can delete, **Tidy** lays the graph out left to right, **Fit** (or F) frames it and **Expand** gives the canvas the whole window until Esc. The zoom, fit and wire maths is shared with [Forge Workflows](./forge-workflows.md) (`src/shared/node-canvas/view.js`).
- **List view.** The same graph as a column of cards whose inputs are dropdowns, filtered to the nodes whose type fits. It is the keyboard and screen reader path: every edit the canvas makes can be made here with Tab and the arrow keys.
- **Empty state and presets.** A new graph offers three starting points that each compile and animate: brushed metal, glowing stripes and triplanar ground.
- **Live preview.** A lit sphere wearing the material, redrawn as you edit; an invalid graph says what is wrong instead of drawing.
- **Undo inside the graph.** Ctrl+Z and Ctrl+Shift+Z (or the arrow buttons) step through graph edits while the tab has focus; the editor's own undo is unaffected.
- **Describe a material.** Type "rusty iron with orange flakes" and **Build graph** asks `POST /api/material-graph` for a graph, which lands on the canvas ready to tweak and apply. Tick **Edit the current graph** to change the graph you have instead of starting over. It works with Grok (see below) and needs a signed-in account.
- **Library.** Signed in, **Save to library** keeps the graph with a name, tags and a thumbnail of the preview in your account. Search, load onto the canvas, apply straight to the selected object, rename, copy as JSON or delete (two-step) any saved material. **Paste JSON** loads a graph from the clipboard, which is how a graph from the MCP tool or a teammate gets in.
- **Agent.** The Agent tab's `build_material` tool builds a graph from a description, applies it to the selected mesh as one undoable edit and opens the graph here.

The graph document, its node kinds, port types and limits live in one file, [src/scene-studio/tsl-graph-schema.js](../src/scene-studio/tsl-graph-schema.js), which the browser, the API and the MCP tool all import. `validateGraph(graph)` reports unknown kinds, type mismatches, missing inputs, cycles, out-of-range parameters and size caps (48 nodes); `migrateGraph` upgrades graphs saved by the earlier list-only editor (version 1) so they keep loading; `toJsonSchema()` is the strict JSON Schema handed to the model.

#### Materials by prompt (works with Grok)

`POST /api/material-graph` with `{ "prompt": "...", "base_graph"?: {...} }` answers `{ graph, provider, model, repaired }`. `GET` describes the route. Signed-in accounts only, 30 builds an hour.

1. When you have saved your own Grok key on the Account page (`PATCH /api/user/provider-keys`), the prompt goes to xAI on your key: it serves only you, it is your spend, and the status line says "on your own key" (or, if xAI refuses the key, that it did and a free model built the graph). Otherwise, for internal accounts only while Grok is in internal testing (`api/_lib/xai-access.js`) and where the server holds the platform's xAI key, the prompt goes to the xAI Responses API (`https://api.x.ai/v1/responses`) with `text.format` set to a strict `json_schema` built from `toJsonSchema()`, on grok-4.7 at low reasoning effort (`MATERIAL_GRAPH_GROK_MODEL` and `MATERIAL_GRAPH_REASONING_EFFORT`, ids from `GROK_MODELS` in `api/_lib/chat-models.js`), the setting the quality evaluation below picked. Token use is recorded like every other xAI call.
2. Without a key, or when xAI fails (bad key, rate limit, outage, a cut-off answer), the same prompt goes to the free LLM chain ([docs/free-llm-providers.md](./free-llm-providers.md)) and the answer reports `provider` as the free rung that served it.
3. Either way the graph is validated. An invalid graph gets one repair round with the validator's errors; if it is still invalid the call fails with `422 invalid_graph` and the errors, never a preset in its place. No model reachable is `503 llm_unavailable`. A model may only use the procedural nodes: a Texture node in its answer is refused (`not_allowed_kind`), because it would name an image URL for the browser to fetch.
4. One request has a 90 s budget, under the 100 s a Cloudflare Tunnel waits for a response. Grok's first answer may use 70 s; a repair round starts only with 20 s left, and the free chain gets whatever time remains, so a slow Grok answer turns into a free-chain graph rather than a dropped connection.
5. A `base_graph` is checked before any model sees it: an invalid one is `400 invalid_base_graph`, and one with texture nodes is `400 unsupported_base_graph` (their images stay in your browser and are never pasted into a prompt).

The core is [api/_lib/material-graph-llm.js](../api/_lib/material-graph-llm.js). Proof of the Grok path without a key: this sends the exact request the route builds (about 29 KB with the schema and recipes) to xAI with a fake key.

```bash
node --input-type=module -e "
import { buildGrokRequest, XAI_RESPONSES_URL } from './api/_lib/material-graph-llm.js';
const body = JSON.stringify(buildGrokRequest({ prompt: 'brushed steel with fine streaks' }));
const r = await fetch(XAI_RESPONSES_URL, { method: 'POST', headers: { authorization: 'Bearer xai-no-key-proof', 'content-type': 'application/json', accept: 'application/json' }, body });
console.log('POST', XAI_RESPONSES_URL, 'request bytes', body.length);
console.log('HTTP', r.status, await r.text());
"
```

Output on 2026-12-19:

```
POST https://api.x.ai/v1/responses request bytes 28611
HTTP 400 {"code":"invalid-argument","error":"Incorrect API key provided. You can obtain an API key from https://console.x.ai."}
```

xAI checked the request and refused only the key (it answers a bad key with 400 rather than 401). The route treats that as an auth failure and serves the free chain instead. With a key set, the same request returns the graph.

#### Materials by prompt: quality evaluation

The model, the reasoning effort and the pattern recipes in the system prompt were chosen by rendering what each option builds, not by validity alone. Two scripts do it, for internal runs only (the platform key never goes on a shared server; see [docs/ops/grok-internal-testing.md](./ops/grok-internal-testing.md)):

- [scripts/material-graph-eval.mjs](../scripts/material-graph-eval.mjs) sends 24 prompts (metals, stone, organics, emissive and animated, glass and water, fabric, patterns) per lane and runs the product's own check and repair round. A lane is a Grok model with an optional effort (`grok-4.3:low`), `free` (the free chain, run without the key), or `product` (`buildMaterialGraph` exactly as the route runs it). `--edit` runs eight changes to preset graphs through the `base_graph` path. Every paid call is appended to the shared spend log, and the run stops at the shared cap.
- [scripts/material-graph-render.mjs](../scripts/material-graph-render.mjs) renders every graph with the Nodes tab compiler and preview stage in headless Chromium (served by the dev server, which holds no key) into contact sheets: rows are prompts, columns are lanes.

```bash
( set -a; . ~/.config/xai/env; set +a; XAI_INTERNAL_KEY="$XAI_API_KEY" \
  node scripts/material-graph-eval.mjs --lanes product,grok-4.3:low --out /tmp/mg-eval )
node scripts/material-graph-eval.mjs --lanes free --out /tmp/mg-eval
npx vite --host 127.0.0.1 --port 5038 &
node scripts/material-graph-render.mjs --base http://127.0.0.1:5038 --out /tmp/mg-eval /tmp/mg-eval/results-*.json
```

Results on 2026-12-19 (24 prompts per lane; time is one answer including any repair):

| Lane | Valid | First answer valid | Median | Slowest | Cost per graph | By eye |
|---|---|---|---|---|---|---|
| grok-4.3, default effort (the old setting) | 24 | 22 to 23 | 12 to 14 s | 24 s | $0.007 | Flat: blobs for veins, no brick mortar, a black "pulsing" lava |
| grok-4.3, effort none | 21 | 13 to 16 | 5 s | 16 s | $0.007 | Fast but three in 24 never validated |
| grok-4.3, effort low | 24 | 23 to 24 | 13 to 15 s | 30 s | $0.005 | Like the default; much better once the recipes were added |
| grok-4.20-0309-non-reasoning | 21 to 23 | 16 to 17 | 3 s | 8 s | $0.006 | Fastest; unstable on patterns, got worse with the longer prompt |
| grok-4.7, effort low (shipped) | 24 | 24 | 22 to 30 s | 65 s | $0.019 | Best on 12 of 24 against 4 for grok-4.3 low: bricks, emissive seams, veins, iridescence, granite speckle |
| grok-4.7, default effort | 23 | 23 | 110 s | over 300 s | $0.042 | Too slow for a request; one call never answered |
| free chain | 12 to 21 | 8 to 16 | 5 to 8 s | 21 s | free | Varies with whichever free model answers; several outages per run |

The pattern recipes (veins and cracks, stripes, grid seams, checkerboard, bricks, wood rings, speckles, top-facing cover, a pulse that never goes black, fresnel, glass) turned blobs into real veins and mortar for every Grok model and are shared with the free chain. The shipped setting through `buildMaterialGraph`: 24 of 24 valid on the first answer, median 24 s, slowest 68 s, $0.019 a graph; and 8 of 8 edits of preset graphs (rusty, gold, glowing seams, pink faster stripes, glass, checkerboard, snow on top, wet mud) did what was asked and kept the rest, median 8 s. Weakest still: wood grain comes out as faint bands rather than clear rings.

#### Materials by prompt: live check through the real server

[scripts/material-graph-live-check.mjs](../scripts/material-graph-live-check.mjs) starts `server/index.mjs` on 127.0.0.1 over a throwaway PGlite database, seeds an admin account, a plain account and an API key, and drives the real routes: a build and an edit on Grok, the internal-only gate (a plain account, and the admin behind a Cloudflare hop, must never reach Grok), the material library round trip, `build_material_graph` over `/api/mcp-3d`, and one Agent tab turn sent with the tab's own tools and prompt (`src/scene-studio/agent-tools.js`). Every Grok call is read from the usage ledger and appended to the shared spend log. Internal use only:

```bash
( set -a; . ~/.config/xai/env; set +a; XAI_INTERNAL_KEY="$XAI_API_KEY" node scripts/material-graph-live-check.mjs )
```

Result on 2026-12-19: brick wall 31 nodes on grok-4.7 in 19 s ($0.015); brushed metal edited to gold in 6 s ($0.008); the plain account and the proxied admin request got no Grok call (the free chain had no provider on the devbox, so both answered `503 llm_unavailable`); library save, list without graph bodies, get, another account refused with 404, delete; MCP built 31 nodes on grok-4.7 in 20 s ($0.027). The Agent tab turn did not run there: the scene agent's tool-calling chain needs a Groq, Cerebras or OpenRouter key, and the devbox has none.

#### Material library API

`/api/material-library` keeps graphs per signed-in user in the `material_graphs` table (migration `api/_lib/migrations/20261219152245_material_graphs.sql`).

- `GET` lists your materials, newest first, without their graphs (a graph with texture images can be megabytes): `{ materials: [{ id, name, tags, thumbnail, node_count, created_at, updated_at }] }`. `?q=` matches a name or tag.
- `GET ?id=` returns one of yours with its graph: `{ material: { ..., graph } }`. The panel fetches it when you Load, Apply or Copy JSON, once per material.
- `POST { name, tags?, graph, thumbnail? }` saves one (the graph must validate; the thumbnail is a PNG data URL up to 120 KB). An account holds up to 500 materials and 50 MB in all; past either, the answer is `409 library_full`.
- `PATCH { id, name?, tags?, graph?, thumbnail? }` updates one of yours.
- `DELETE ?id=` removes one of yours.

Reads are limited to 600 an hour and changes to 120 an hour per account (`429` past either). Signed out is `401`; a server without the table answers `503 library_unavailable`, and the panel says the library is not available yet rather than showing an empty list.

### Navigation tab and click-to-walk

The **Navigation** tab bakes a navmesh from the open scene (agent radius, height, step, slope and cell size), draws it as an overlay, shows the bake stats, and sets how the selected object counts: automatic, walkable floor, obstacle, or left out. The bake is saved with the scene and undoes like any edit. In Play, clicking the floor walks the scene's avatar there around every obstacle, and the Agent tab can do the same with `bake_navmesh` and `walk_to`. See [Navmesh and walk_to](./navmesh.md).

### Handoff from Animation Studio

Scene Studio is the render target for animations built in [Animation Studio](./animation-studio.md). When you click "Open in Scene Studio" there, the studio bakes your keyframed animation into a GLB, stashes it in IndexedDB, and navigates to `/scene?handoff=1`. Scene Studio picks the model up on boot (`takeSceneHandoff`), drops it into the scene with its animation track ready, and you record it to video from the editor's render menu. The GLB is passed through browser storage, not the network, so nothing large is uploaded to move a model between the two tools.

## Walkthrough

1. Open [/scene](https://three.ws/scene). The empty editor loads with an object hierarchy on one side and the property sidebar on the other, and a card over the empty grid offering the three ways to start.
2. Drag a `.glb` into the viewport (or use Menubar ▸ import, or **Import from Forge** in the quick-action bar). It appears in the hierarchy, and the empty-state card retires.
3. Click it to select. Use the toolbar gizmos, or the keyboard, to move, rotate, and scale it. Fine-tune exact values in the sidebar.
4. Open the Material tab to change its color, metalness, roughness, or maps. Add a light from the Add menu and set its intensity and shadows.
5. Add more objects to compose the scene. Adjust the scene background, fog, and environment in the sidebar's Scene tab.
6. Attach a script to an object if you want runtime behavior, and press Play to run it.
7. Export the finished scene to GLB from the menubar.

## Examples

Scene Studio is an interactive editor, not an HTTP API, so the concrete examples are its entry points:

- **Open it empty:** [https://three.ws/scene](https://three.ws/scene)
- **Receive a handoff:** `https://three.ws/scene?handoff=1`: used by Animation Studio's "Open in Scene Studio" button; the model to load is read from IndexedDB, not the URL.

A typical round trip from another studio:

1. Build a walk cycle in [Animation Studio](./animation-studio.md) on a rigged avatar.
2. Click "Open in Scene Studio". The baked animated GLB is stashed and `/scene?handoff=1` opens.
3. In Scene Studio, add a ground plane, a key light, and a camera, position the avatar, and use Render ▸ Video to capture the loop.

## States & limits

- **Dark theme only.** The vendored editor chrome ships a single dark skin; the studio locks the page to dark so the panels render correctly, regardless of your site theme preference.
- **Desktop-class tool.** This is the full three.js editor with dense panels and gizmo interactions. It expects a pointer and a reasonably sized viewport; it is not tuned for small touch screens the way the other studios are. It does stay usable down to 320px: below 600px the sidebar docks along the bottom instead of the right (and drops the 335px floor the vendored panel carries, which used to push its right edge 15px off a 320px screen where the page's suppressed sideways scrolling made it unreachable), the menubar keeps its six items on one row, the quick-action bar reclaims the right edge, and the empty-state card starts below that bar and scrolls inside itself rather than being centred underneath it, with the floating translate/rotate/scale toolbar painted above the card instead of behind it.
- **Scenes live in this browser.** Autosave writes to IndexedDB on the machine you are using, so a scene does not follow you to another device or another browser. **Share** (which uploads a GLB) and **Export** are how a scene leaves the machine.
- **Vendored, MIT-licensed.** The editor is a vendored copy of three.js r184 under MIT. Attribution and the upstream license live in [src/scene-studio/vendor/](../src/scene-studio/vendor) (see the vendor `README`/`LICENSE`). Local changes are limited to the container mount, theme lock, and chrome overrides.
- **Handoff is browser-local.** The Animation Studio handoff moves the GLB through IndexedDB in the same browser. Opening `/scene?handoff=1` directly, with nothing stashed, just gives you an empty editor.
- **Export format.** Scenes export to glTF/GLB (Draco available). That is the same format Restyle Studio, Scene Composer, and the viewer all read, so a scene authored here flows back into the rest of the platform.

## Related

- [Navmesh and walk_to](./navmesh.md): the Navigation tab, click-to-walk in Play, and the Agent tab's walk tools.
- [Scene Composer](./compose.md): the lighter avatar-plus-props arranger with Forge integration.
- [Animation Studio](./animation-studio.md): builds the animated GLBs Scene Studio records to video.
- [Restyle Studio](./restyle.md): re-skin the models before or after composing them.
- [3D asset pipeline](./3d-asset-pipeline.md): how GLB, glTF, and clip formats relate across the platform.
- [Free LLM providers](./free-llm-providers.md): the free-first provider chain the Agent tab reasons with and materials by prompt fall back to.
- [Forge Workflows](./forge-workflows.md): the other node canvas, sharing the same zoom, fit and wire code.
- [MCP: `build_material_graph`](./mcp-3d-studio.md): the same graph builder for agents.
- [src/scene-studio/README.md](../src/scene-studio/README.md): the module layout, the exported wrapper API, and how re-vendoring a three.js upgrade stays mechanical.
