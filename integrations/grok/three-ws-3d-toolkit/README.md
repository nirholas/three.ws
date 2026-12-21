# three.ws 3D Toolkit: MCP Server for glTF/GLB Models, three.js and React Three Fiber

[![npm](https://img.shields.io/npm/v/@three-ws/3d-toolkit?color=cb3837&logo=npm)](https://www.npmjs.com/package/@three-ws/3d-toolkit)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node.js 20.19+](https://img.shields.io/badge/node-%3E%3D20.19-339933?logo=node.js&logoColor=white)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](src)
[![three.js r187](https://img.shields.io/badge/three.js-r187-000000?logo=three.js&logoColor=white)](https://threejs.org)
[![MCP](https://img.shields.io/badge/MCP-stdio%20%7C%20Streamable%20HTTP-555555)](https://modelcontextprotocol.io)

**Give coding agents eyes and hands for web 3D.** An MCP server and plugin for Cursor, Grok Build, Claude Code and any MCP client. It renders glTF/GLB/OBJ/STL/PLY models to images an agent can look at, inspects and validates them, optimizes them with a visual proof that nothing changed, writes working three.js / React Three Fiber / `<model-viewer>` code, and explains why a three.js canvas is blank.

It is for web developers who build 3D pages with three.js, React Three Fiber or `<model-viewer>` and want their AI coding agent to see the model and the canvas instead of guessing. Works offline, with no account, key or payment. Apache-2.0 licensed.

![screenshot_scene with probe on a three.js page that renders the model as a black silhouette: the probe reports no_lights and says how to fix it](listings/assets/02-why-blank-probe.png)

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

## Contents

- [Features](#features)
- [Install](#install)
- [How it works](#how-it-works)
- [Tools](#tools)
- [Skills and commands](#skills-and-commands)
- [Formats](#formats)
- [Measured](#measured)
- [Live agent run](#live-agent-run)
- [Remote mode](#remote-mode)
- [Security](#security)
- [Configuration](#configuration)
- [Development](#development)
- [Repository layout](#repository-layout)
- [FAQ](#faq)
- [Contributing](#contributing)
- [Credits and license](#credits-and-license)

## Features

- **See a 3D model.** `render_model` returns a labelled six-view contact sheet (shaded, wireframe, normals or UV checker) as MCP image content, rendered with three.js r187 in headless Chromium. No GPU needed.
- **Debug a blank or black three.js canvas.** `screenshot_scene` opens your running dev server, captures the canvas, console and network errors, and runs 27 probe checks (no lights, camera inside the object, beyond the far plane, SPA fallback serving `index.html` for a `.glb`, wrong color space, wasm MIME type, CORS and more).
- **Inspect and validate glTF.** Scene graph, triangle and draw-call counts, textures with GPU memory, animations, skins, morph targets, units and up axis, topology; plus the official Khronos glTF-Validator with plain-language fixes.
- **Optimize GLB with proof.** glTF-Transform presets (`web`, `mobile`, `ar`, `custom`) with meshopt and WebP; before/after renders from the same cameras scored with SSIM, and the result is refused if a view changed visibly.
- **Check performance budgets** for mobile web, desktop web, AR Quick Look, Scene Viewer and Quest, each with its source.
- **Convert OBJ, STL and PLY to GLB**, with unit and Z-up → Y-up fixes.
- **Generate embed code** for vanilla three.js, React Three Fiber + drei, or `<model-viewer>`, framed from the real bounds and wired with the decoders the file needs. Every target is render-tested.
- **Audit a folder of models** with stable codes (`OVER_BUDGET:triangles`, `Z_UP`, `GLTF:<code>`, …).
- **Runs local or hosted.** stdio for local agents, Streamable HTTP for remote clients, and a hardened Docker image.

## Install

### Claude Code, local (recommended)

From your project folder:

```bash
npx -y @three-ws/3d-toolkit@0.1.1 install-browser            # once per machine: headless Chromium for rendering
claude mcp add threews -- npx -y @three-ws/3d-toolkit@0.1.1   # then start claude in this folder
```

Then ask in plain words, e.g. "render public/models/robot.glb and tell me what's wrong with it" or "my three.js scene at http://localhost:5173 is just black". The local server reads and writes files in your project, opens your dev server, and can audit a whole folder.

To get the four skills and five slash commands too, install the plugin instead (it starts the same local server, so skip `claude mcp add`): `/plugin marketplace add nirholas/three-ws-3d-toolkit`, then `/plugin install three-ws-3d-toolkit@three-ws`. Claude Code shows plugin commands with the plugin's name in front: `/three-ws-3d-toolkit:3d-why-blank`, `/three-ws-3d-toolkit:3d-optimize`, and so on.

### Other hosts

| Host | Install |
|---|---|
| **Grok Build** | `grok plugin marketplace add nirholas/three-ws-3d-toolkit` then `grok plugin install three-ws-3d-toolkit --trust` and `grok plugin enable three-ws-3d-toolkit`. Use `grok-4.3` or newer (`grok -m grok-4.3`, or `/model`): see [Which Grok model](#which-grok-model) |
| **Cursor** | Cursor Marketplace (once listed), or add the MCP server below to `.cursor/mcp.json` and copy `skills/` |
| **Any MCP client (stdio)** | `{"mcpServers": {"threews": {"command": "npx", "args": ["-y", "@three-ws/3d-toolkit@0.1.1"]}}}` |
| **Hosted (Grok Bot, web clients)** | Streamable HTTP at `https://3d-toolkit.three.ws/mcp`, e.g. `claude mcp add --transport http threews-hosted https://3d-toolkit.three.ws/mcp` |

Run `install-browser` once on each machine first. It also fills npx's cache, so the first start is quick (5 s). Without it, the first start downloads about 170 MB of dependencies (17 s to 43 s on a test VM, depending on load), and Grok Build gives an MCP server 30 s to start. If `grok mcp doctor` says the server timed out, run `install-browser` once, or start Grok with `GROK_MCP_STARTUP_TIMEOUT_SECS=120`. A plugin's `.mcp.json` cannot raise that limit itself (tested on Grok 1.0.116). Instead of downloading Chromium you can point `THREE_WS_3D_CHROMIUM` at an installed Chrome/Chromium. `inspect_model`, `validate_model`, `check_budget`, `convert_model`, `audit_models` and `generate_embed` work without a browser.

Running `npx -y @three-ws/3d-toolkit` by hand in a terminal just waits for an MCP client on stdin (it prints how to add it to your agent and exits on Ctrl+C). It is not meant to be used on its own.

**What the hosted server cannot do.** It runs on our machine, not yours, so it only takes `https://` model URLs: it cannot read files on your disk, cannot open `localhost` (no `screenshot_scene`, so no blank-canvas debugging), has no `audit_models` (no folder to scan), and cannot save into your project (`save_to` and `output` are not offered). `optimize_model` and `convert_model` return a download link that works for 15 minutes. For your own files and dev server, use the local server above.

**Seeing the pictures yourself.** `render_model` returns its images to the agent. To look at them too, ask for them to be saved: `save_to: "renders/robot.png"` writes the contact sheet into your project (and the turntable next to it). `optimize_model` writes the optimized file next to the input (or to `output`).

The server works on one folder, the workspace root: `--root <dir>` if given, otherwise the workspace the client reports through MCP roots, otherwise the folder it was started in (refused if that is your home directory or `/`). Paths outside the root, and symlinks leading out of it, are refused.

To run it from a clone instead of npx, see [Development](#development): `npm ci && npm run build`, then point your MCP client at `node /path/to/three-ws-3d-toolkit/dist/cli.js`.

## How it works

```mermaid
flowchart LR
    A["Coding agent<br/>Cursor, Grok Build,<br/>Claude Code, any MCP client"] -- "MCP: stdio or<br/>Streamable HTTP" --> B["three-ws-3d-toolkit<br/>MCP server (Node)"]
    B --> C["Workspace sandbox<br/>and SSRF guard"]
    C --> D["Model loading<br/>glTF-Transform, Khronos validator,<br/>Draco in a child process"]
    D --> E["Headless Chromium<br/>three.js r187, SwiftShader,<br/>virtual origin"]
    E --> F["Images and text<br/>contact sheets, proofs,<br/>stats, embed code"]
    B --> G["screenshot_scene<br/>your dev server + probe.js"]
    G --> F
    F -- "MCP image + text content" --> A
```

1. **Load.** File paths are resolved inside the workspace root; URLs go through the SSRF guard. Model files are checked for size and decompression bombs before decoding, and Draco is decoded in a separate, killable process (`workers/draco-decode.mjs`).
2. **Render.** One shared headless Chromium runs `renderer/render.js` on a virtual origin answered entirely by Node, so the browser never touches the network. The canvas is read back directly instead of using `page.screenshot()`, which can stall on WebGL pages.
3. **Probe live pages.** `screenshot_scene` injects `renderer/probe.js` before your page's scripts. It finds the renderer, scene and camera through three.js's own `__THREE_DEVTOOLS__` hook, so your code does not change.
4. **Answer.** Results go back as MCP `image` content plus text the agent can act on: a cause, a fix, a stats table or a code snippet.

Design decisions and their reasons are in [docs/BUILD-NOTES.md](docs/BUILD-NOTES.md#decisions).

## Tools

| Tool | What it does |
|---|---|
| `render_model` | Renders a model with three.js r187 in headless Chromium: a labelled contact sheet of 6 views (front, right, back, left, top, three-quarter), auto-framed to the bounds, neutral studio lighting and environment map. Modes `shaded`, `wireframe`, `normals`, `uv` (checker texture). Optional turntable as animated WebP or GIF. Optional pose at an animation time. Returns real MCP `image` content; `save_to: "renders/model.png"` also writes the sheet into the project so you can open it. |
| `inspect_model` | Scene graph; counts of nodes, meshes, primitives, triangles, vertices; draw-call estimate; materials (PBR factors, alpha, double-sided); textures (resolution, format, file size, estimated GPU memory, which material slot uses each); animations; skins and joints; morph targets; bounds (skinned meshes posed through their joints); likely units and up axis with warnings; extensions used/required and which ones three.js cannot load; missing files; topology (open, non-manifold, degenerate and duplicate faces). |
| `validate_model` | The official Khronos glTF-Validator, issues grouped by severity with JSON pointers and plain-language fixes for 44 common codes. |
| `check_budget` | Compares a model with `mobile-web`, `desktop-web`, `ar-quick-look`, `ar-scene-viewer` or `vr-quest` and lists exactly what is over. Each budget cites its source. |
| `optimize_model` | glTF-Transform presets `web` (dedupe, prune, weld, instancing, meshopt, WebP ≤ 2048 px), `mobile` (also joins meshes, simplifies to ~50%, textures ≤ 1024 px), `ar` (no compression extensions, ≤ 100k triangles, PNG/JPEG ≤ 2048 px for Scene Viewer and Quick Look), `custom`. Renders before and after from the same cameras, scores each view with SSIM over the object's pixels, returns a before/after/difference image, and **refuses to write the result** if any view falls below `min_ssim` (or warns, if you ask). Never overwrites the input unless told to. |
| `convert_model` | OBJ (+MTL, textures), STL (ASCII/binary), PLY (mesh, vertex colors, point clouds) and multi-file glTF → GLB; GLB → `.gltf` + `.bin` + textures. Fixes units (`source_units: "mm"`) and Z-up → Y-up while converting. |
| `compare_models` | Two models side by side from the same cameras, a red difference image, SSIM per view, and a table of how their stats differ. |
| `screenshot_scene` | Opens your running page (localhost only unless the server is started with `--allow-host`), waits for the canvas, and returns it plus console errors with source locations, page errors, WebGL errors, failed requests, and three.js `renderer.info`. `probe: true` runs fixed checks that explain a blank canvas (see below). Works for three.js and React Three Fiber without changing your code; Babylon.js pages are captured with basic scene stats. |
| `generate_embed` | Writes copy-paste code for vanilla three.js (standalone HTML with an import map, or an ES module), React Three Fiber + drei, or `<model-viewer>`: camera framed from the real bounds, studio lighting, the Draco/meshopt/KTX2 decoders the file actually needs, an `AnimationMixer` when it has clips, and the asset's copyright as attribution. Every target is render-tested against plain, Draco-compressed and meshopt-compressed models (KTX2 decoder wiring is generated but not render-tested: no KTX2 encoder in the test setup). Zoom limits keep the near/far planes from clipping the model. |
| `audit_models` | Scans a folder for models and runs validation, inspection and a budget check on each; returns one row per file with stable codes (`OVER_BUDGET:triangles`, `SCALE_HUGE`, `Z_UP`, `GLTF:<code>`, …) for CI. Local mode only. |

| `render_model` | `optimize_model` |
|---|---|
| ![render_model contact sheet: six auto-framed views of the AntiqueCamera model with triangle, material and texture counts](listings/assets/01-see-any-model.png) | ![optimize_model proof: before, after and difference renders per view with SSIM, 16.7 MB to 3.7 MB](listings/assets/03-optimize-proof.png) |

### The blank-canvas probes

`screenshot_scene` finds the page's three.js renderer, scene and camera through three.js's own `__THREE_DEVTOOLS__` hook, then checks:

`zero_size_canvas` · `default_canvas_size` · `context_lost` · `no_render_calls` · `empty_scene` · `no_lights` · `metal_without_env` · `ambient_only` · `camera_inside_object` · `beyond_far_plane` · `nearer_than_near_plane` · `outside_view` · `too_small` · `depth_precision` · `texture_not_loaded` · `linear_output` · `color_texture_not_srgb` · `data_texture_srgb` · `html_instead_of_asset` (the dev server's SPA fallback answering a missing `.glb` with `index.html`) · `asset_http_error` · `cors` · `missing_decoder` (a meshopt, Draco or KTX2 model loaded without its decoder) · `wasm_mime` · `webgl_errors` · `page_errors` · `no_canvas` · `uniform_output` · `still_loading` (the capture waits for models, textures and three.js loaders to finish, up to `max_load_ms`; if they are still loading it says so instead of blaming the scene)

Each finding says what is wrong and how to fix it. The test suite has a deliberately broken page for each one (`test/pages/`).

## Skills and commands

| Skill | Use |
|---|---|
| `web-3d-debugging` | Decision tree: blank/black canvas, invisible/tiny/sideways/dark model, z-fighting, low frame rate, memory leaks; each step names the tool call. |
| `gltf-asset-pipeline` | From a DCC export or a download to a web-ready GLB: units, axes, textures, compression, LODs, licence checks (CC0, CC-BY attribution, no NC for commercial use). |
| `threejs-r3f-best-practices` | Current patterns for three.js r187, React Three Fiber 9, drei 10 and model-viewer 4 (checked against npm on 2026-12-18). |
| `3d-performance-budgets` | Numbers per platform with sources, and the GPU-memory math. |

Commands: `/3d-see <model>`, `/3d-inspect <model>`, `/3d-optimize <model> [web|mobile|ar]`, `/3d-why-blank <url>`, `/3d-embed <model> [three|r3f|model-viewer]`. In Claude Code they appear with the plugin name in front, e.g. `/three-ws-3d-toolkit:3d-why-blank http://localhost:5173/`.

![generate_embed output for three.js next to the fixed page, re-checked with screenshot_scene](listings/assets/04-embed-code.png)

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

Grok Build 1.0.116 (model `grok-4.20-0309-non-reasoning`, headless `grok -p`), 2026-12-19. The plugin was installed from GitHub with `grok plugin marketplace add nirholas/three-ws-3d-toolkit` and `grok plugin install`; Grok started the MCP server from the plugin's own `.mcp.json` (`npx -y @three-ws/3d-toolkit@0.1.0`, served from a local registry with the packed tarball, since the package was not on npm yet at the time). The project: a three.js page with no lights and a 16.7 MB GLB (`demo/agent-project.mjs`). Recorder: `demo/record-agent.mjs`.

| Prompt | What the agent did | Wall time |
|---|---|---|
| `/3d-why-blank http://localhost:5173/ …` | `screenshot_scene` → `no_lights`; added an environment map and a fill light; the re-check flagged `default_canvas_size` (its edit had dropped `renderer.setSize`); fixed that; re-check clean | 91 s |
| `/3d-optimize public/models/camera.glb …` | `check_budget`, `optimize_model` (`web`: 16.7 MB → 3.7 MB, worst view SSIM 0.985), added `MeshoptDecoder`, switched the page to `camera.web.glb`, re-check clean | 158 s |
| `/3d-see public/models/camera.web.glb` | `render_model` (six views), `inspect_model`, described the model correctly | 57 s |

9 toolkit calls, 36 model calls, $0.23 for the session. Grok passes the toolkit's MCP image content to the model as images, so the agent sees the screenshots and the proof. Cold first start through Grok (empty npm cache): the MCP handshake finished in 17 s, within Grok's 30 s limit; warm: 2 s. In total the live runs cost $0.62, including the runs that found the two bugs below.

The live runs found two bugs that the test suite had not, both fixed with regression tests:
- `screenshot_scene` captured the page before a large GLB had loaded and reported `empty_scene` instead of the real cause, so the agent chased the wrong problem. It now waits for requests in flight, three.js loader items and a stable frame (up to `max_load_ms`, default 20 s), and reports `still_loading` if the page is still loading.
- `optimize_model` let glTF-Transform log progress lines to stdout, which is the MCP channel in stdio mode (Grok logged `mcp_transport_decode_error` and carried on). In stdio mode all console output now goes to stderr, and glTF-Transform logs at WARN.

### Rerun against the npm release

The same three prompts, 2026-12-19, Grok Build 1.0.116 with the plugin from GitHub starting the published `@three-ws/3d-toolkit@0.1.0` from npm, then one prompt against the hosted server:

| Prompt | What the agent did | Wall time |
|---|---|---|
| `/3d-why-blank http://localhost:5173/ …` | `screenshot_scene` → `no_lights`; rewrote the page from `generate_embed`'s three.js code; its rewrite swapped `THREE.Timer` for `THREE.Clock` and broke the loop, the re-check caught it (`page_errors`); fixed; re-check clean | 98 s |
| `/3d-optimize public/models/camera.glb …` | `check_budget`, `optimize_model` (`web`: 16.7 MB → 3.7 MB, worst view SSIM 0.985), switched the page to `camera.web.glb`; the re-check showed an empty canvas and a console error, so it added `MeshoptDecoder`; re-check clean | 100 s |
| `/3d-see public/models/camera.web.glb` | `inspect_model`, `render_model` (six views), described the model correctly | 53 s |
| Hosted `https://3d-toolkit.three.ws/mcp`: what is this public GLB, show it, does it fit `mobile-web`, give me a `<model-viewer>` embed | `inspect_model`, `render_model` with a turntable, `check_budget` (over on file size and texture memory), `generate_embed` | 17 s |

About $0.52 for all four, from xAI's listed per-token prices. Two gaps found, both fixed with regression tests:
- When a page threw after building its environment map, `screenshot_scene` reported PMREMGenerator's internal cube camera (fov -90) as the page camera, and counted its off-screen renders as frames. Renders into render targets are now left out, and `no_render_calls` says when the renderer drew only off-screen.
- A meshopt-compressed model loaded without `setMeshoptDecoder` was reported as `empty_scene`; the cause was only in the console log. A new `missing_decoder` finding names the extension and gives the exact line, ranked first, for meshopt, Draco and KTX2. `optimize_model` now names the same line when its output needs a decoder.

### Which Grok model

`/3d-why-blank` on the demo page, 2026-12-20, Grok Build 1.0.116 with the 0.1.1 candidate, a fresh project for every run. A run passes when the agent edits `index.html` and its last `screenshot_scene` comes back with no errors or warnings:

| Model | Passed | Typical run |
|---|---|---|
| `grok-4.3` (`grok -m grok-4.3`) | 9 of 9 | one screenshot, one edit, one clean re-check; about 28 s and $0.05 |
| `grok-4.20-0309-non-reasoning` (Grok Build's default with an API key) | 6 of 10 | in all 4 failures the model diagnosed correctly, then ended its turn saying it had fixed `index.html` without writing the file |

Repeated on 2026-12-21 with the published 0.1.1, with a stricter pass rule: the page is checked again independently after the agent finishes, and must have no errors or warnings.

| Model | Same prompt | Three other faults and a shorter prompt |
|---|---|---|
| `grok-4.3` | 10 of 10 | not run |
| `grok-4.20-0309-non-reasoning` | 22 of 25 | 12 of 12 (wrong model path, camera pointing away, render loop never started, no lights; 3 runs each) |

Two of those three failures were again a fix that was reported but never written; the third added lights only, which left the metal dark. If Grok says the page is fixed, check that `git diff` shows an edit.

The toolkit found the cause (`no_lights`) in every run. A plugin cannot choose the model for its commands in `grok -p` (a `model:` line in the command was ignored), so pick `grok-4.3` yourself.

### Without Grok Build

`demo/api-agent-run.mjs` runs the same three prompts through the xAI Responses API instead of the `grok` CLI: the
toolkit runs locally on 127.0.0.1, its tools become Grok's function tools, and the run writes a transcript with
every tool call and the cost of every model call. Load the key from a file (`set -a; . <xai key file>; set +a`),
serve the project with `node demo/agent-project.mjs --model <AntiqueCamera.glb> --dir <dir> --reset`, then run
`node demo/api-agent-run.mjs --project <dir> --out <dir> --model grok-4.3`. On 2026-12-19 all three prompts
passed with every toolkit call succeeding on `grok-4.20-0309-non-reasoning` ($0.18), `grok-4.7` ($0.21) and
`grok-4.3` ($0.13); details in [the build notes](docs/BUILD-NOTES.md#the-same-prompts-through-the-xai-api-three-models-2026-12-19-evening).

## Remote mode

`three-ws-3d-toolkit --remote` (or the Docker image) serves Streamable HTTP for hosted use: https model URLs only, no file access, `screenshot_scene` off unless `THREE_WS_3D_ALLOW_HOSTS` is set, tighter limits, a generous per-IP rate ceiling (plus per-token or per-session buckets), no storage of user models on disk. Files that `optimize_model` and `convert_model` produce are held in memory for 15 minutes at `GET /dl/<random token>/<name>` (256 MB in total, oldest dropped first), then forgotten. `GET /health`; `GET /` with `Accept: text/html` serves a landing page. Deploy script and runbook: [`deploy/`](deploy/RUNBOOK.md).

```bash
three-ws-3d-toolkit --http --port 8787            # local HTTP (127.0.0.1, workspace = cwd)
three-ws-3d-toolkit --remote --port 8080          # hosted mode (0.0.0.0)
docker build -t three-ws-3d-toolkit . && docker run --rm -p 8080:8080 --read-only --tmpfs /tmp:size=1g \
  --cap-drop ALL --security-opt no-new-privileges three-ws-3d-toolkit
```

## Security

Summary (the tests are in `test/unit/`: `paths`, `ssrf`, `bombs`, `hardening` and `http`; the review findings and fixes are in [docs/BUILD-NOTES.md](docs/BUILD-NOTES.md#review-summary)):
- File access confined to the workspace root; symlinks that leave it are refused; outputs never overwrite without `overwrite: true` and never write through symlinks.
- Every network fetch goes through an SSRF guard: https only, DNS checked and pinned (no rebinding), private/loopback/link-local/metadata addresses refused, redirects capped and re-checked, size caps, timeouts, no compressed bodies.
- Model files are checked before decoding: accessor bounds, decoded-size budget (Draco/meshopt bombs), texture dimensions from headers (PNG/JPEG/WebP/KTX2/AVIF bombs; unreadable sizes refused), object counts, `data:` URI sizes. Draco is decoded in a separate, killable process.
- Cancelling a call (or an HTTP client hanging up) stops its downloads, decoding and rendering.
- The renderer's browser never touches the network; `screenshot_scene` keeps the browser on allowed hosts.
- Local HTTP mode binds to loopback only and rejects foreign `Host` headers and browser origins (DNS rebinding, CSRF).
- Generated embed code escapes every string taken from the model file (names, copyright) for its JavaScript, HTML or comment context.

**Network endpoints:** none of its own. The toolkit only contacts the model URLs and pages you give it. `install-browser` downloads Chromium from Playwright's CDN when you run it. Generated embed code loads three.js and model-viewer from `cdn.jsdelivr.net` (and model-viewer's Draco/KTX2 decoders from `gstatic.com`), pinned to exact versions. **Credentials:** none. **Telemetry:** none.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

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

## Repository layout

```
src/                 MCP server (TypeScript)
  cli.ts             command line: stdio, --http, --remote, install-browser
  server.ts          tool registration
  tools/             one file per tool (render, analyze, validate, budget, optimize, convert, compare, screenshot, embed, audit)
  io/                model loading, glTF parsing, OBJ/STL/PLY conversion, image headers
  render/            headless Chromium engine, page pool, image composition
  security/          workspace sandbox (paths.ts) and SSRF guard (ssrf.ts)
  http/              Streamable HTTP transport, rate limits, landing page
renderer/            browser side: render.js (three.js renderer), probe.js (blank-canvas checks)
workers/             Draco decoder child process
skills/              four agent skills (SKILL.md)
commands/            five slash commands
.claude-plugin/ .grok-plugin/ .cursor-plugin/ .mcp.json   plugin manifests
server.json          Official MCP Registry entry (npm package and the hosted endpoint)
test/                unit and render tests, fixtures, broken pages, golden images
scripts/             fixtures, benchmark, licence audit, postbuild
bench/               benchmark results and model list
demo/                live agent demo: project, recorder, video maker
deploy/              Docker deploy script and runbook for the hosted server
listings/            marketplace listing copy and assets
docs/                build notes, licence audit, plugin-format research
```

## FAQ

**Why is my three.js canvas blank or black?**
Run `/3d-why-blank http://localhost:5173/` (or call `screenshot_scene` with `probe: true`). It captures the canvas and runs the [probe checks](#the-blank-canvas-probes): a frequent cause is lit materials with no lights and no `scene.environment`, which render black. Others include a zero-size or default-size canvas, a camera inside the model or past the far plane, the dev server answering a missing `.glb` with `index.html`, wrong texture color space, and a wasm decoder served with the wrong MIME type. Each finding comes with a fix.

**How do I reduce the size of a GLB file without breaking it?**
Use `optimize_model` (or `/3d-optimize`). The `web` preset uses meshopt compression and WebP textures; on five Khronos samples it cut 68-93% of the file size with every view at SSIM 0.98 or higher ([Measured](#measured)). It renders the model before and after and refuses to write the result if a view changed visibly.

**Can my AI coding agent see a 3D model?**
Yes. `render_model` returns a six-view contact sheet as MCP image content, and clients that pass images to the model (Grok Build does, per the [live run](#live-agent-run)) let the agent look at it.

**How do I validate a glTF or GLB file?**
`validate_model` runs the official Khronos glTF-Validator and adds plain-language fixes for 44 common issue codes. `inspect_model` adds what the validator does not check, such as units, up axis, GPU memory and extensions three.js cannot load.

**Can I convert OBJ, STL or PLY to GLB?**
Yes, with `convert_model`, which also fixes units and Z-up → Y-up. FBX, USD/USDZ, DAE and `.blend` are not supported; the FBX error explains how to convert with Blender.

**Does it work with React Three Fiber and `<model-viewer>`?**
Yes. `screenshot_scene` works on React Three Fiber pages without code changes, and `generate_embed` writes React Three Fiber + drei and `<model-viewer>` code as well as vanilla three.js.

**Which AI coding tools does it work with?**
It ships as a plugin for Claude Code, Grok Build and Cursor, and as a plain MCP server for any client that speaks stdio or Streamable HTTP. The live agent run used Grok Build; a Cursor run has not been done.

**Does it need a GPU, an API key or an account?**
No. Rendering is CPU-only (SwiftShader), and there is no account, key, payment or telemetry. It needs Node ≥ 20.19 and a headless Chromium (`install-browser`) for the rendering tools.

**Does it send my models anywhere?**
No. Local files stay on your machine. The toolkit only contacts the model URLs and pages you give it; see [Security](#security).

**Can I check every model in a project, for CI?**
`audit_models` scans a folder and returns one row per file with stable codes such as `OVER_BUDGET:triangles`, `Z_UP` and `GLTF:<code>`. It runs in local mode only.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). To report a security problem, see [SECURITY.md](SECURITY.md).

## Credits and license

Apache-2.0 © three.ws. Built on [three.js](https://threejs.org) (MIT), [glTF-Transform](https://gltf-transform.dev) (MIT), the [Khronos glTF-Validator](https://github.com/KhronosGroup/glTF-Validator) (Apache-2.0), [meshoptimizer](https://github.com/zeux/meshoptimizer) (MIT), [Draco](https://github.com/google/draco) (Apache-2.0), [sharp](https://sharp.pixelplumbing.com) (Apache-2.0; libvips is LGPL-3.0, see [docs/LICENSES.md](docs/LICENSES.md)), [Playwright](https://playwright.dev) (Apache-2.0) and the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (MIT). Test models from the [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets) under CC0 and CC-BY 4.0; see [NOTICE](NOTICE).

three.ws is the maintainer. This project is not affiliated with or endorsed by Khronos, xAI, Cursor, Anthropic or Google.
