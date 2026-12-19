# three.ws 3D Toolkit

**Give coding agents eyes and hands for web 3D.** An MCP server and plugin for Cursor, Grok Build, Claude Code and any MCP client. It renders glTF/GLB/OBJ/STL/PLY models to images an agent can look at, inspects and validates them, optimizes them with a visual proof that nothing changed, writes working three.js / React Three Fiber / `<model-viewer>` code, and explains why a three.js canvas is blank.

Works offline, with no account, key or payment. MIT licensed.

```
You:    /3d-why-blank http://localhost:5173/ — my product page shows the antique camera
        as a black silhouette. Find out why and fix index.html.
Agent:  screenshot_scene → "[error] no_lights: 2 lit material(s) (MeshStandardMaterial and
        similar) but the scene has no lights and no scene.environment: they render black."
        … adds an environment map, re-checks, fixes the canvas size its own edit broke
        (the probe caught it), re-checks: "Probe: no problems found."
You:    /3d-optimize public/models/camera.glb — it's 17 MB, too heavy for a product page.
Agent:  optimize_model → 16.7 MB → 3.7 MB, SSIM per view 0.985–0.999, side-by-side proof;
        adds the MeshoptDecoder the new file needs, points the page at it, re-checks.
```

That is a real Grok Build session, not a mock-up: [demo video](listings/assets/demo.mp4) (53 s), [transcript](listings/assets/demo-transcript.json), and [Live agent run](#live-agent-run) below.

## Install

The plugin bundles the MCP server, four skills and five slash commands. Rendering needs a headless Chromium once per machine:

```bash
npx -y @three-ws/3d-toolkit@0.1.0 install-browser     # downloads Playwright's headless Chromium (about 290 MB on disk), once
```

This also installs the package into npx's cache, so the plugin's first start is quick. Without it, the first start downloads the dependencies (17 s on a test VM, longer on a slow link); Grok Build gives an MCP server 30 s to start, so on a slow first install it may need one restart.

(Or point `THREE_WS_3D_CHROMIUM` at an installed Chrome/Chromium.) `inspect_model`, `validate_model`, `check_budget`, `convert_model`, `audit_models` and `generate_embed` work without a browser.

| Host | Install |
|---|---|
| **Claude Code** | `/plugin marketplace add nirholas/three-ws-3d-toolkit` then `/plugin install three-ws-3d-toolkit@three-ws` |
| **Grok Build** | `grok plugin marketplace add nirholas/three-ws-3d-toolkit` then `grok plugin install three-ws-3d-toolkit --trust` and `grok plugin enable three-ws-3d-toolkit` |
| **Cursor** | Cursor Marketplace (once listed), or add the MCP server below to `.cursor/mcp.json` and copy `skills/` |
| **Any MCP client (stdio)** | `{"mcpServers": {"threews": {"command": "npx", "args": ["-y", "@three-ws/3d-toolkit@0.1.0"]}}}` |
| **Remote (Grok Bot, web clients)** | Streamable HTTP at `https://3d-toolkit.three.ws/mcp` (once deployed), e.g. `claude mcp add --transport http threews https://3d-toolkit.three.ws/mcp` |

The server works on one folder, the workspace root: `--root <dir>` if given, otherwise the workspace the client reports through MCP roots, otherwise the folder it was started in (refused if that is your home directory or `/`). Paths outside the root, and symlinks leading out of it, are refused.

## Tools

| Tool | What it does |
|---|---|
| `render_model` | Renders a model with three.js r187 in headless Chromium: a labelled contact sheet of 6 views (front, right, back, left, top, three-quarter), auto-framed to the bounds, neutral studio lighting and environment map. Modes `shaded`, `wireframe`, `normals`, `uv` (checker texture). Optional turntable as animated WebP or GIF. Optional pose at an animation time. Returns real MCP `image` content. |
| `inspect_model` | Scene graph; counts of nodes, meshes, primitives, triangles, vertices; draw-call estimate; materials (PBR factors, alpha, double-sided); textures (resolution, format, file size, estimated GPU memory, which material slot uses each); animations; skins and joints; morph targets; bounds (skinned meshes posed through their joints); likely units and up axis with warnings; extensions used/required and which ones three.js cannot load; missing files; topology (open, non-manifold, degenerate and duplicate faces). |
| `validate_model` | The official Khronos glTF-Validator, issues grouped by severity with JSON pointers and plain-language fixes for 44 common codes. |
| `check_budget` | Compares a model with `mobile-web`, `desktop-web`, `ar-quick-look`, `ar-scene-viewer` or `vr-quest` and lists exactly what is over. Each budget cites its source. |
| `optimize_model` | glTF-Transform presets `web` (dedupe, prune, weld, instancing, meshopt, WebP ≤ 2048 px), `mobile` (also joins meshes, simplifies to ~50%, textures ≤ 1024 px), `ar` (no compression extensions, ≤ 100k triangles, PNG/JPEG ≤ 2048 px for Scene Viewer and Quick Look), `custom`. Renders before and after from the same cameras, scores each view with SSIM over the object's pixels, returns a before/after/difference image, and **refuses to write the result** if any view falls below `min_ssim` (or warns, if you ask). Never overwrites the input unless told to. |
| `convert_model` | OBJ (+MTL, textures), STL (ASCII/binary), PLY (mesh, vertex colors, point clouds) and multi-file glTF → GLB; GLB → `.gltf` + `.bin` + textures. Fixes units (`source_units: "mm"`) and Z-up → Y-up while converting. |
| `compare_models` | Two models side by side from the same cameras, a red difference image, SSIM per view, and a table of how their stats differ. |
| `screenshot_scene` | Opens your running page (localhost only unless the server is started with `--allow-host`), waits for the canvas, and returns it plus console errors with source locations, page errors, WebGL errors, failed requests, and three.js `renderer.info`. `probe: true` runs fixed checks that explain a blank canvas (see below). Works for three.js and React Three Fiber without changing your code; Babylon.js pages are captured with basic scene stats. |
| `generate_embed` | Writes copy-paste code for vanilla three.js (standalone HTML with an import map, or an ES module), React Three Fiber + drei, or `<model-viewer>`: camera framed from the real bounds, studio lighting, the Draco/meshopt/KTX2 decoders the file actually needs, an `AnimationMixer` when it has clips, and the asset's copyright as attribution. Every target is render-tested against plain, Draco-compressed and meshopt-compressed models (KTX2 decoder wiring is generated but not render-tested: no KTX2 encoder in the test setup). Zoom limits keep the near/far planes from clipping the model. |
| `audit_models` | Scans a folder for models and runs validation, inspection and a budget check on each; returns one row per file with stable codes (`OVER_BUDGET:triangles`, `SCALE_HUGE`, `Z_UP`, `GLTF:<code>`, …) for CI. Local mode only. |

### The blank-canvas probes

`screenshot_scene` finds the page's three.js renderer, scene and camera through three.js's own `__THREE_DEVTOOLS__` hook, then checks:

`zero_size_canvas` · `default_canvas_size` · `context_lost` · `no_render_calls` · `empty_scene` · `no_lights` · `metal_without_env` · `ambient_only` · `camera_inside_object` · `beyond_far_plane` · `nearer_than_near_plane` · `outside_view` · `too_small` · `depth_precision` · `texture_not_loaded` · `linear_output` · `color_texture_not_srgb` · `data_texture_srgb` · `html_instead_of_asset` (the dev server's SPA fallback answering a missing `.glb` with `index.html`) · `asset_http_error` · `cors` · `wasm_mime` · `webgl_errors` · `page_errors` · `no_canvas` · `uniform_output` · `still_loading` (the capture waits for models, textures and three.js loaders to finish, up to `max_load_ms`; if they are still loading it says so instead of blaming the scene)

Each finding says what is wrong and how to fix it. The test suite has a deliberately broken page for each one (`test/pages/`).

## Skills and commands

| Skill | Use |
|---|---|
| `web-3d-debugging` | Decision tree: blank/black canvas, invisible/tiny/sideways/dark model, z-fighting, low frame rate, memory leaks; each step names the tool call. |
| `gltf-asset-pipeline` | From a DCC export or a download to a web-ready GLB: units, axes, textures, compression, LODs, licence checks (CC0, CC-BY attribution, no NC for commercial use). |
| `threejs-r3f-best-practices` | Current patterns for three.js r187, React Three Fiber 9, drei 10 and model-viewer 4 (checked against npm on 2026-12-18). |
| `3d-performance-budgets` | Numbers per platform with sources, and the GPU-memory math. |

Commands: `/3d-see <model>`, `/3d-inspect <model>`, `/3d-optimize <model> [web|mobile|ar]`, `/3d-why-blank <url>`, `/3d-embed <model> [three|r3f|model-viewer]`.

## Formats

| In | Notes |
|---|---|
| `.glb`, `.gltf` (+ `.bin`, textures) | glTF 2.0, including Draco, meshopt, KTX2/Basis, WebP and AVIF textures and every KHR material extension three.js supports. |
| `.obj` + `.mtl` | Geometry, normals, UVs, groups/multi-material, diffuse color, opacity, roughness from `Ns`, emissive, diffuse texture. Bump maps are reported, not converted. |
| `.stl` | ASCII and binary, including per-face colors. No units in the format: pass `source_units`. |
| `.ply` | ASCII and binary meshes with vertex colors and UVs; point clouds. |

**Not supported:** FBX (proprietary and undocumented; the only permissive JavaScript reader handles FBX 7.x only, with gaps in materials, pivots and skinning, so results would not be reliable; the error explains how to convert with Blender), USD/USDZ, DAE, `.blend`, 3DS, Maya and C4D files. Converting *to* USDZ is out of scope; `<model-viewer>` generates USDZ for Quick Look in the browser.

## Measured

Five Khronos sample models, 2026-12-19, on a 4-core VM with no GPU ([`bench/RESULTS.md`](bench/RESULTS.md), produced by `node scripts/bench.mjs`; numbers come only from that run):

| Model | Before | `web` | min SSIM | `mobile` | min SSIM |
|---|---|---|---|---|---|
| ABeautifulGame | 41.0 MB | 13.2 MB | 0.9855 | 10.1 MB | 0.9508 |
| AntiqueCamera | 16.7 MB | 3.7 MB | 0.985 | 0.9 MB | 0.8959 ⚠ |
| Corset | 12.9 MB | 1.6 MB | 0.9953 | 0.5 MB | 0.9765 |
| BoomBox | 10.1 MB | 0.7 MB | 0.9808 | 0.2 MB | 0.9299 ⚠ |
| Lantern | 9.1 MB | 1.5 MB | 0.9981 | 0.4 MB | 0.9397 |

⚠ marks a result the proof would refuse by default (a view below `min_ssim`: 0.97 for `web`, 0.93 for `mobile`): the 50% simplification of `mobile` on AntiqueCamera and BoomBox. The proof also caught a real bug during development: GPU instancing changed ABeautifulGame's glass pawn caps (three.js renders transmission/volume materials wrong when instanced), so instancing is now skipped for such models. Tool times on these models are 3 s or less for `inspect_model`, `validate_model`, `check_budget` and `generate_embed`, and 2–4 s for `render_model` except the 41 MB chess set (75 s on a CPU, SwiftShader). Full table in `bench/RESULTS.md`.

## Live agent run

Grok Build 1.0.116 (model `grok-4.20-0309-non-reasoning`, headless `grok -p`), 2026-12-19. The plugin was installed from GitHub with `grok plugin marketplace add nirholas/three-ws-3d-toolkit` and `grok plugin install`; Grok started the MCP server from the plugin's own `.mcp.json` (`npx -y @three-ws/3d-toolkit@0.1.0`, served from a local registry with the packed tarball, since the package is not on npm yet). The project: a three.js page with no lights and a 16.7 MB GLB (`demo/agent-project.mjs`). Recorder: `demo/record-agent.mjs`.

| Prompt | What the agent did | Wall time |
|---|---|---|
| `/3d-why-blank http://localhost:5173/ …` | `screenshot_scene` → `no_lights`; added an environment map and a fill light; the re-check flagged `default_canvas_size` (its edit had dropped `renderer.setSize`); fixed that; re-check clean | 91 s |
| `/3d-optimize public/models/camera.glb …` | `check_budget`, `optimize_model` (`web`: 16.7 MB → 3.7 MB, worst view SSIM 0.985), added `MeshoptDecoder`, switched the page to `camera.web.glb`, re-check clean | 158 s |
| `/3d-see public/models/camera.web.glb` | `render_model` (six views), `inspect_model`, described the model correctly | 57 s |

9 toolkit calls, 36 model calls, $0.23 for the session. Grok passes the toolkit's MCP image content to the model as images, so the agent sees the screenshots and the proof. Cold first start through Grok (empty npm cache): the MCP handshake finished in 17 s, within Grok's 30 s limit; warm: 2 s. In total the live runs cost $0.62, including the runs that found the two bugs below.

The live runs found two bugs that the test suite had not, both fixed with regression tests:
- `screenshot_scene` captured the page before a large GLB had loaded and reported `empty_scene` instead of the real cause, so the agent chased the wrong problem. It now waits for requests in flight, three.js loader items and a stable frame (up to `max_load_ms`, default 20 s), and reports `still_loading` if the page is still loading.
- `optimize_model` let glTF-Transform log progress lines to stdout, which is the MCP channel in stdio mode (Grok logged `mcp_transport_decode_error` and carried on). In stdio mode all console output now goes to stderr, and glTF-Transform logs at WARN.

## Remote mode

`three-ws-3d-toolkit --remote` (or the Docker image) serves Streamable HTTP for hosted use: https model URLs only, no file access, `screenshot_scene` off unless `THREE_WS_3D_ALLOW_HOSTS` is set, tighter limits, a generous per-IP rate ceiling (plus per-token or per-session buckets), no storage of user models. `GET /health`; `GET /` with `Accept: text/html` serves a landing page. Deploy script and runbook: [`deploy/`](deploy/RUNBOOK.md).

```bash
three-ws-3d-toolkit --http --port 8787            # local HTTP (127.0.0.1, workspace = cwd)
three-ws-3d-toolkit --remote --port 8080          # hosted mode (0.0.0.0)
docker build -t three-ws-3d-toolkit . && docker run --rm -p 8080:8080 --read-only --tmpfs /tmp:size=1g \
  --cap-drop ALL --security-opt no-new-privileges three-ws-3d-toolkit
```

## Security

Summary (details and tests in [`SECURITY-REVIEW.md`](SECURITY-REVIEW.md)):
- File access confined to the workspace root; symlinks that leave it are refused; outputs never overwrite without `overwrite: true` and never write through symlinks.
- Every network fetch goes through an SSRF guard: https only, DNS checked and pinned (no rebinding), private/loopback/link-local/metadata addresses refused, redirects capped and re-checked, size caps, timeouts, no compressed bodies.
- Model files are checked before decoding: accessor bounds, decoded-size budget (Draco/meshopt bombs), texture dimensions from headers (PNG/JPEG/WebP/KTX2/AVIF bombs; unreadable sizes refused), object counts, `data:` URI sizes. Draco is decoded in a separate, killable process.
- Cancelling a call (or an HTTP client hanging up) stops its downloads, decoding and rendering.
- The renderer's browser never touches the network; `screenshot_scene` keeps the browser on allowed hosts.
- Local HTTP mode binds to loopback only and rejects foreign `Host` headers and browser origins (DNS rebinding, CSRF).
- Generated embed code escapes every string taken from the model file (names, copyright) for its JavaScript, HTML or comment context.

**Network endpoints:** none of its own. The toolkit only contacts the model URLs and pages you give it. `install-browser` downloads Chromium from Playwright's CDN when you run it. Generated embed code loads three.js and model-viewer from `cdn.jsdelivr.net` (and model-viewer's Draco/KTX2 decoders from `gstatic.com`), pinned to exact versions. **Credentials:** none. **Telemetry:** none.

## Configuration

| Flag | Env | Default |
|---|---|---|
| `--root <dir>` | `THREE_WS_3D_ROOT` | the client's MCP root, else the current directory (not `~` or `/`) |
| `--http`, `--port`, `--host` | `PORT` | stdio; 8787; 127.0.0.1 (local mode binds loopback only) |
| `--remote` | `THREE_WS_3D_MODE=remote` | off |
| `--allow-host <host>` (repeatable, `*.example.com`) | `THREE_WS_3D_ALLOW_HOSTS` | none |
| `--public-host <host>` | `THREE_WS_3D_PUBLIC_HOSTS` | loopback names |
| `--trust-proxy` | `THREE_WS_3D_TRUST_PROXY=1` | off |
| `--chromium <path>` | `THREE_WS_3D_CHROMIUM` | Playwright's headless shell, then system Chrome |
| `--concurrency <n>` (1–64) | | 1 local, 2 remote |
| | `THREE_WS_3D_NO_SANDBOX=1` | try the Chromium sandbox first |

## Development

```bash
npm ci
npx playwright-core install chromium-headless-shell
npm run typecheck && npm run lint && npm run build
npm run test:unit        # sandbox, SSRF, bombs, inspect, validate, budgets, convert, pipeline, HTTP transport, manifests
npm run test:render      # rendering + golden images, probes against broken pages, every embed snippet, stdio conformance
npm run fixtures         # regenerate test/fixtures/made (deterministic)
npm run audit:licenses   # docs/LICENSES.md
node scripts/bench.mjs   # bench/RESULTS.md
```

Requires Node ≥ 20.19. Rendering is CPU-only (SwiftShader) and needs no GPU.

How it was built and checked (decisions, test and benchmark results, the live agent run, review findings): [docs/BUILD-NOTES.md](docs/BUILD-NOTES.md).

## Credits and license

MIT © three.ws. Built on [three.js](https://threejs.org) (MIT), [glTF-Transform](https://gltf-transform.dev) (MIT), the [Khronos glTF-Validator](https://github.com/KhronosGroup/glTF-Validator) (Apache-2.0), [meshoptimizer](https://github.com/zeux/meshoptimizer) (MIT), [Draco](https://github.com/google/draco) (Apache-2.0), [sharp](https://sharp.pixelplumbing.com) (Apache-2.0; libvips is LGPL-3.0, see [docs/LICENSES.md](docs/LICENSES.md)), [Playwright](https://playwright.dev) (Apache-2.0) and the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (MIT). Test models from the [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets) under CC0 and CC-BY 4.0; see [NOTICE](NOTICE).

three.ws is the maintainer. This project is not affiliated with or endorsed by Khronos, xAI, Cursor, Anthropic or Google.
