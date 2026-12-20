# Build notes

How the three.ws 3D Toolkit was built and checked: the design decisions and their reasons, the test and benchmark results with the commands that produce them, a live run with a real coding agent, and what the reviews found. Dates are 2026-12-18 and 2026-12-19. Every number here comes from a command listed next to it.

## Decisions

| Decision | Why |
|---|---|
| New package `@three-ws/3d-toolkit`, not an extension of an existing three.ws package | The closest three.ws packages need a three.ws account and API key, call hosted three.ws endpoints, or are plain libraries without an MCP server. This toolkit must work offline with no account, key or payment. |
| TypeScript 5.9, vitest, Node ≥ 20.19 | TypeScript 7 (the native port) was too new for typescript-eslint at build time. |
| Test models: CC0 and CC-BY-4.0 only | Redistributable and usable commercially. Dropped from the Khronos samples: DamagedHelmet (has a CC-BY-NC component), Duck (SCEA licence), BrainStem (Poser EULA), Sponza (CRYENGINE agreement), DragonAttenuation (Stanford licence). Each model's `metadata.json` was checked; sources and licences are in [NOTICE](../NOTICE). |
| Deliberately broken fixtures are generated (`scripts/make-fixtures.mjs`, CC0); the 50 MB texture is made at test time | Keeps the repository small and the fixtures deterministic. |
| FBX is not supported (clear error with conversion steps) | The only permissive JavaScript reader is three.js's FBXLoader: FBX 7.x only, with gaps in materials, pivots and skinning. Not reliable enough. |
| Rendering: one shared headless Chromium (SwiftShader) with a virtual origin answered entirely by Node; the canvas is read back with `toDataURL` (`preserveDrawingBuffer: true`) | `page.screenshot()` can stall on WebGL pages. The browser never touches the network: model files come through the sandboxed resolver. |
| `screenshot_scene` finds the page's renderer through three.js's `__THREE_DEVTOOLS__` hook | Present in r187's WebGLRenderer, Scene and Loader constructors; no change to the user's code. |
| Budgets: Scene Viewer, Quick Look and Quest numbers from official sources (cited in `src/tools/budget.ts`); mobile-web and desktop-web labelled as toolkit defaults | No official web budget exists; better honest than falsely precise. |
| One repository with `.grok-plugin/`, `.claude-plugin/` and `.cursor-plugin/` manifests and one `.mcp.json` (server key `threews`, `npx -y @three-ws/3d-toolkit@<version>`) | The precedence rules of the Grok CLI, the xAI catalog index and the directory parsers ([research/plugin-formats.md](research/plugin-formats.md) §5). Cursor's schema forbids `author.url`; a server key must not start with a digit. |
| Heavy modules (Playwright, sharp, glTF-Transform, the validator) are lazy-loaded | Grok Build stops stdio servers that do not answer `initialize` within 30 s, `npx` download included. |
| A warm renderer page pool (up to 50 jobs per page; closed on any error) | Measured under load: 20–50 s per render with a fresh page, 0.3–0.7 s warm. |
| Prewarm the renderer on the first tool call of any kind, not at server start | The plugin is loaded in every session; most sessions never render. |
| MCP progress notifications every 5 s during tool calls | Clients that reset their timeout on progress keep waiting during cold renders. |
| SSIM computed over object pixels only (8×8 windows with foreground in either image) | Background windows score 1.0 and hide real differences: a crate against the same crate scaled 150× scored 0.92 over the whole image. |
| Bounds of skinned meshes computed through joints × inverse bind matrices | After meshopt quantization the scale lives in the inverse bind matrices; node-transform bounds reported the Fox as 2 m instead of 155 units. |
| `<model-viewer>` embeds set `ModelViewerElement.meshoptDecoderLocation` when the model uses meshopt | Found by the embed render test: model-viewer 4.4.0 has no built-in meshopt decoder, so the model never appeared. |
| `screenshot_scene` blocks main-frame navigation to hosts that are not allowed | Found while writing the threat model: a localhost page could redirect the browser anywhere. |
| libvips (LGPL-3.0-or-later, via sharp) accepted as the one non-permissive runtime dependency | Dynamically loaded, separate and replaceable; not GPL. See [LICENSES.md](LICENSES.md). |
| `screenshot_scene` waits for models, textures and three.js loaders before probing (`max_load_ms`) | Found in the live agent run (below). |
| In stdio mode all console output goes to stderr | Found in the live agent run (below). |

## Gap check and related tools

On 2026-12-18: `xai-org/plugin-marketplace` had 37 plugins, none for web 3D, three.js or glTF. The Cursor Marketplace had about 757 plugins, none for glTF or three.js. grok-bot.directory had a few glTF/GLB listings (a QA skill set, a modelling MCP server, a hosted viewer). On GitHub, `threejs-devtools-mcp` inspects live three.js pages. This toolkit differs by covering files and live pages in one package, deployment-level probes (SPA fallback, wasm MIME type, CORS), render-tested embeds for three.js, React Three Fiber and model-viewer, and no account, telemetry or app changes. The listing copy makes no "first" or "only" claims.

## Test results

At `fa18233` (2026-12-19), the last code change; later commits change documentation and comments only:

```
$ npx tsc -p tsconfig.json --noEmit     # 0 errors
$ npx eslint .                          # 0 problems
$ npm run build                         # ok
$ npx vitest run --project unit         # Test Files 8 passed (8) · Tests 138 passed (138)
$ npx vitest run --project render       # Test Files 4 passed (4) · Tests 60 passed (60)
$ npm audit                             # info 0, low 0, moderate 0, high 0, critical 0
$ node scripts/license-audit.mjs        # runtime: 117 packages, 0 rejected; all: 301, dev: 0 rejected
```

The render suite needs Playwright's headless Chromium (`npx playwright-core install chromium-headless-shell`). It covers golden images (with a tolerance), one deliberately broken three.js page per probe check (plus a slow-loading model), every generated embed snippet rendered in a browser, and MCP conformance over stdio with the official SDK client and with raw stdout. HTTP-transport conformance is in the unit suite.

## Manifest validation

```
$ node <cursor/plugin-template>/scripts/validate-template.mjs   # on a marketplace wrapper around this plugin
Validation passed.  (warnings: no hooks/hooks.json; no mcp.json, the plugin uses mcpServers: ./.mcp.json)
$ node <cursor/plugins>/scripts/validate-plugins.mjs           # same wrapper, ajv + the official schemas
All plugins validated successfully.
$ claude plugin validate . --strict                            # Claude Code 2.1.352
✔ Validation passed
$ grok plugin validate .                                       # Grok CLI 1.0.116
Plugin manifest is valid. name: three-ws-3d-toolkit, version: 0.1.0, components: 1 skill dir(s), 1 command dir(s), 0 agent dir(s), MCP servers
$ grok inspect --json      # skills: 4, mcpServers: 1; all 4 skills and all 5 commands listed
$ grok mcp list-tools threewslocal
Tools for threewslocal (10): audit_models, check_budget, compare_models, convert_model, generate_embed, inspect_model, optimize_model, render_model, screenshot_scene, validate_model
```

The `xai-org/plugin-marketplace` catalog's own CI scripts pass on the prepared entry ([listings/xai-plugin-marketplace](../listings/xai-plugin-marketplace/)).

## Benchmarks

Five Khronos sample models on a 4-core VM with no GPU: [bench/RESULTS.md](../bench/RESULTS.md), produced by `node scripts/bench.mjs`. The README's "Measured" table is taken from it.

## Live agent run (Grok Build)

Grok Build 1.0.116, model `grok-4.20-0309-non-reasoning`, headless (`grok -p … --output-format stream-json`). The plugin was installed the way users install it: `grok plugin marketplace add nirholas/three-ws-3d-toolkit`, `grok plugin install three-ws-3d-toolkit --trust`, `grok plugin enable three-ws-3d-toolkit`. Grok started the MCP server from the plugin's own `.mcp.json` (`npx -y @three-ws/3d-toolkit@0.1.0`). The package was not on npm yet, so a one-package local registry served the `npm pack` tarball, which also tested the publish artifact. The project was a three.js page with no lights and a 16.7 MB GLB (`demo/agent-project.mjs`).

Startup through Grok (`grok mcp doctor`): with an empty npm cache the handshake finished in 17 s (Grok's limit is 30 s); warm, 2 s.

| Prompt | What the agent did | Wall time |
|---|---|---|
| `/3d-why-blank http://localhost:5173/ …` | `screenshot_scene` → `no_lights`; added an environment map and a fill light; its edit dropped `renderer.setSize`, and the re-check flagged `default_canvas_size`; fixed; re-check clean | 91 s |
| `/3d-optimize public/models/camera.glb …` | `check_budget`; `optimize_model` (`web`: 16.7 MB → 3.7 MB, SSIM per view 0.9850–0.9990); added `MeshoptDecoder`; switched the page to the new file; re-check clean | 158 s |
| `/3d-see public/models/camera.web.glb` | `render_model` (six views), `inspect_model`; described the model correctly | 57 s |

9 toolkit calls and 36 model calls. The recorded session cost $0.23, and all live runs together cost $0.62. Grok's session file shows every MCP image passed to the model as an image, so the agent saw the screenshots and the proof. The demo video and its transcript are in [listings/assets](../listings/assets/): `demo/record-agent.mjs` records, `demo/make-video.mjs` renders.

The live runs found two bugs that the test suite had missed. Both are fixed, each with a regression test that fails on the old code:

1. **`screenshot_scene` probed before a large model had loaded.** On the 16.7 MB GLB it reported `empty_scene` (also with `wait_ms: 3000`), and the agent chased the wrong cause. Now the probe counts three.js LoadingManager items and tracks when `renderer.info` last changed. GLTFLoader ends its item only after parsing, texture decoding and the page's `onLoad`. The tool waits until no requests are in flight, no loader items are pending and the frame is stable, up to `max_load_ms` (default 20 s). At the limit it reports `still_loading` and downgrades `empty_scene`. Test page: `test/pages/slow-model.html`.
2. **glTF-Transform logged to stdout during `optimize_model`.** In stdio mode stdout is the MCP channel; Grok logged `mcp_transport_decode_error` and carried on, but stricter clients may not. The SDK client skips lines that are not JSON, so the conformance test could not see it. Now all console output goes to stderr in stdio mode (`src/stdio-guard.ts`), and glTF-Transform logs at WARN. The new test reads raw stdout.

### Rerun against the npm release (2026-12-19)

The same three prompts with the plugin starting the published `@three-ws/3d-toolkit@0.1.0` from npm, plus one prompt against `https://3d-toolkit.three.ws/mcp`. All four passed (98 s, 100 s, 53 s, 17 s; about $0.52 in all). Notes:

- **Cold start.** With an empty npm cache, `npx` took 43 s to start the server on a loaded VM, and Grok gave up at 30 s (`grok mcp doctor`: server timed out). Grok ignores `startup_timeout_sec` and `startupTimeoutSec` in a plugin's `.mcp.json`; only `~/.grok/config.toml` or `GROK_MCP_STARTUP_TIMEOUT_SECS` raise it. `install-browser` (22 s) fills the cache, and the next start passed in 5 s. The README says so. The largest dependencies are three (24 MB), sharp's libvips (19 MB) and playwright-core (14 MB).
- **PMREM camera.** When the agent's rewrite broke the render loop after PMREMGenerator had run, `screenshot_scene` reported `camera PerspectiveCamera fov -90 ... at (0, 0, 0)`: PMREM's internal cube camera, from renders into its render target. The probe now ignores renders into render targets (they are not frames on the canvas), and `no_render_calls` says when the renderer drew only off-screen. Test page: `test/pages/pmrem-then-error.html`.
- **Missing decoder.** After `optimize_model` the page loaded a meshopt file without `setMeshoptDecoder`; the probe said `empty_scene`, and the agent found the cause only in the console log. The new `missing_decoder` finding matches GLTFLoader's errors for meshopt, Draco and KTX2, ranks first and gives the exact line. `optimize_model`'s note now names the line too. Test page: `test/pages/missing-decoder.html`, with a meshopt file made by the toolkit's own pipeline at test time.
- **Model habits.** Grok replaced `THREE.Timer` from `generate_embed` with `THREE.Clock`, which broke the loop; the re-check caught it. Against the hosted server it wrote made-up image links (`cdn.grok.x.ai/attachments/...`) into its answer for the rendered images. Neither is a toolkit bug.
- **Hosted server.** It answered as 0.1.0 but ran code from before 721ed10: its `<model-viewer>` embed had no `camera-orbit` or `field-of-view`. Redeployed at `b633d2d` later on 2026-12-19, and at 0.1.1 (`fb24e68`) on 2026-12-20.

### The same prompts through the xAI API, three models (2026-12-19, evening)

`demo/api-agent-run.mjs` runs the demo's three prompts without Grok Build: Grok gets the prompts (slash commands
expanded from `commands/*.md`), the skills, the toolkit's own `tools/list` and four project file tools through
the xAI Responses API; the toolkit runs from `dist/` as a Streamable HTTP server on 127.0.0.1 with the demo
project as its workspace, and every call runs on this machine. Tool images go back to the model as a user message,
as Grok Build does. The project and its 16.7 MB GLB come from `demo/agent-project.mjs`, reset before each run.

```
set -a; . <xai key file>; set +a
node demo/api-agent-run.mjs --project <dir> --out <dir> --model <model>
```

| Model | Toolkit calls (errors) | Model calls | Cost (xAI-reported) | Result |
|---|---|---|---|---|
| `grok-4.20-0309-non-reasoning` (toolkit at 375801e) | 14 (0) | 35 | $0.18 | all three prompts done: lights and an environment map added, `web` preset 16.7 MB → 3.7 MB (worst SSIM 0.985), `MeshoptDecoder` added, page on `camera.web.glb`, re-check clean, model described |
| `grok-4.7` (375801e) | 9 (0) | 14 | $0.21 | the same, in fewer steps |
| `grok-4.3` (efe7df1) | 8 (0) | 21 | $0.13 | the same |

Every toolkit call succeeded, and each final screenshot shows the lit camera on its tripod. Two things the models
got wrong that are not toolkit bugs: all three took the 7.2 m tall model for real-world scale, and
`grok-4.20-0309-non-reasoning` looked for the `serve.mjs` that the demo project's `package.json` names but
`agent-project.mjs` does not write.

### Blank-page reliability on the 0.1.1 candidate (2026-12-20)

The why-blank prompt passed 1 of 3 on main at first, so it was measured on fresh projects (`demo/agent-project.mjs --reset` per run, one Grok session per run, two runs in parallel on ports 5199 and 5201). Pass: `index.html` edited and the last `screenshot_scene` with no errors or warnings.

What the transcripts showed, and what changed:

- **The demo project named a `serve.mjs` it did not contain.** Grok read for it in every failed run and then explored the project instead of fixing the page. `agent-project.mjs` now writes `serve.mjs` and runs it.
- **The probe's fix gave `pmrem.fromScene(...)` without saying where `PMREMGenerator` comes from.** One run spent all 30 turns searching `node_modules/three` for it. `no_lights` and `metal_without_env` now give complete code (`new THREE.PMREMGenerator(renderer)`, three.js core); a render test applies the finding's own fix text to the page and expects a clean probe.
- **Lights alone left the metallic camera dark.** Five of six runs in the first round added lights and stopped on `metal_without_env`. `no_lights` now says when the materials are metallic and to use the environment map.
- **Fixes written only into the reply.** Runs ended with "I fixed index.html" and no edit. `screenshot_scene` now notes when nothing same-origin the page loads changed since the previous call for the URL and the page still has errors (local mode; per-process memory, 50 URLs). `/3d-why-blank` says to edit in the same turn, stay on the blank-canvas problem, and re-edit on an unchanged page.

| Round | Model | Passed |
|---|---|---|
| 1 (serve.mjs fix, unchanged-page note, command text) | grok-4.20-0309-non-reasoning | 0 of 6 (5 stopped on `metal_without_env`, 1 ran out of turns looking for PMREMGenerator) |
| 2 (+ complete environment code, metallic note) | grok-4.20-0309-non-reasoning | 3 of 6 |
| 3 and 4 (+ "do every step in this one turn") | grok-4.20-0309-non-reasoning | 6 of 10 |
| 3 and 4 | grok-4.3 | 9 of 9 |

Every failure in rounds 3 and 4 was the model ending its turn after a correct diagnosis and saying it had fixed the file without writing it. A `model: grok-4.3` line in the command's frontmatter (Grok documents `model` for skills) was ignored for a typed slash command in `grok -p`: all 23 calls still went to grok-4.20. So the README tells Grok users to pick grok-4.3. About $2.63 for the 31 runs (one estimated: it hit the turn limit and reported no usage).

## Docker image

```
$ docker build -t three-ws-3d-toolkit:test .          # 2 m 47 s, image 1.36 GB
$ docker run -d --name tk-test -p 127.0.0.1:18080:8080 --read-only --tmpfs /tmp:size=1g --shm-size 512m \
    --cap-drop ALL --security-opt no-new-privileges --memory 3g three-ws-3d-toolkit:test
$ curl -s http://127.0.0.1:18080/health
{"status":"ok","name":"three-ws-3d-toolkit","version":"0.1.0","mode":"remote","inFlight":0,"workInFlight":0}
$ docker inspect -f '{{.State.Health.Status}} user={{.Config.User}}' tk-test   → healthy user=node
$ docker exec tk-test touch /app/x                                             → Read-only file system
```

Over Streamable HTTP with the official SDK client, in the container:
- `tools/list` returns 8 tools; `screenshot_scene` and `audit_models` stay off in remote mode unless `THREE_WS_3D_ALLOW_HOSTS` is set.
- A file path is refused ("pass an https URL").
- A metadata URL is refused ("169.254.169.254 is a non-public address").
- `render_model` on Fox.glb by URL returns a 6-view PNG in 10.9 s.
- `optimize_model` takes the same model from 159 KB to 89.9 KB.
- `inspect_model` on a Draco model (decoded in the isolated child process) reports 682 triangles.
- Memory afterwards: 350 MiB of 3 GiB.

## Review summary

The build went through four review passes; every finding was checked against the code and fixed or recorded as a known residual (see [Known limits](#known-limits)).

### Pass 1: hardening

| Finding | Fix |
|---|---|
| The Draco decoder ran in the server process; a stream lying about its size could exhaust it | Decoded in `workers/draco-decode.mjs`, a child process with a time limit; the decoded size is re-checked |
| A server started in `~` or `/` silently made that the sandbox | Refused, with an explanation |
| Timeouts and client cancels did not stop the work | One `AbortSignal` per tool call, through render slots, pages and writes |
| Embed snippets interpolated model strings (clip names, copyright) unescaped | Per-context escaping (JavaScript literal inside `<script>`, HTML attribute, comment text) |
| `::7f00:1` (IPv4-compatible) and `::ffff:0:a.b.c.d` (SIIT) passed the SSRF check | Blocked (`::/96`, `::ffff:0:0:0/96`) |
| The first `X-Forwarded-For` hop is client-controlled | The last hop (the proxy's) is used |
| Bounds ignored `EXT_mesh_gpu_instancing` | Instance transforms included |
| AVIF textures were unsized | `ispe` box read |
| Unnamed clips were called "(unnamed)", which three.js cannot find | `animation_<i>`, GLTFLoader's naming |
| `save_to` overwrote silently and accepted non-PNG names | `.png` only, and an `overwrite` flag |

### Pass 2: independent review against the specification

A reviewer given only the specification and the repository reported 19 findings:

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | high | HTTP mode ran a prewarm per request; queued prewarms overflowed the render queue and an unhandled rejection killed the process | Prewarm once per engine, only when a slot is free; `.catch` at the call site; `unhandledRejection` logger. Test: 100 prewarms with the slot held return at once |
| 2 | high | Cancelling did not stop downloads or decoding; HTTP stopped counting a call when the socket closed | `guardedFetch` takes the signal and destroys the socket; the signal reaches Draco (child killed) and the audit loop; optimize checks between steps; HTTP counts tool work until it settles (503 over the cap). Test: an aborted fetch ends in < 2 s |
| 3 | high | The meshopt bomb guard was skipped when the file had no accessors | Checked after the bufferView loop. Test added |
| 4 | medium | `../` resource URIs 404'd in the renderer (missing textures, false optimize regressions) | The renderer route accepts any path under the model's prefix; the model's resolver sandboxes it. Render test with a `../assets/` layout |
| 5 | medium | A page leaked when the deadline won during page startup | Closed when it finishes opening (corrected in pass 3, #1) |
| 6 | medium | R3F `useGLTF.preload` without the KTX2 loader poisons drei's cache for KTX2 models | No preload when KTX2 is needed. Test added |
| 7 | medium | Embed near/far planes clipped the model when zooming | near = r/10, OrbitControls min/max distance, far covers the maximum zoom. Test added |
| 8 | medium | Remote `screenshot_scene`: Node followed redirects, so an open redirect on an allowed host could leave the allowlist | Redirects go back to Chromium; every hop re-enters the navigation guard. Test added |
| 9 | medium | The workspace root depended on the host's working directory | MCP `roots/list` adopted when no `--root` is given (stdio). Test with an in-memory client |
| 10 | medium | Docker: unsandboxed Chromium on the site's network with open egress | Own Docker network, `DOCKER-USER` and `INPUT` drop rules for private and metadata ranges and the host, metadata check at start |
| 11 | low | OBJ textures unchecked; unsized images skipped | `checkedImagePixels` everywhere; unknown formats and unreadable sizes refused |
| 12 | low | `validate_model` blocks the event loop on big files | Documented residual (inputs are capped) |
| 13 | low | The security notes overstated per-key rate limiting | Rewritten: the per-IP ceiling and the in-flight cap are the abuse controls |
| 14 | low | Local HTTP with `--host 0.0.0.0` exposes the workspace unauthenticated | Local mode refuses non-loopback binds. Test added |
| 15 | low | Check-then-use races in the sandbox | Documented residual (needs `openat2`, not in Node) |
| 16 | low | `--concurrency abc` gave NaN slots | Validated 1–64. Test added |
| 17 | low | The README claimed model-viewer was render-tested with Draco; it was not | Test added |
| 18 | low | Only Z-up was detected, not other tilted roots | Warning when a root rotation tips +Y by more than 30°. Test added |
| 19 | low | KTX2 GPU memory ignored `vkFormat` | Bytes per pixel per `vkFormat`. Test added |

### Pass 3: code review at high effort

| # | Finding | Fix |
|---|---|---|
| 1 | The page-leak fix closed every freshly opened page before use | Closed only after the race rejected |
| 2 | Stateless HTTP cannot answer `roots/list`, so every call waited 5 s | Roots only over stdio |
| 3 | Concurrent first calls skipped the roots answer | One shared promise |
| 4 | A `save_to` turntable conflict was found after the PNG was written | Both outputs resolved before rendering. Test added |
| 5 | AVIF: the first `ispe` could be a small tile | Largest `ispe` in the first 64 KB; `mif1` with an `avif` brand sniffed. Tests added |
| 6 | An unsizeable texture fails inspection of the whole model | Kept on purpose (Chromium would decode an image of unknown size); the error points at `validate_model` |
| 7 | With a too-broad root every tool failed, even URL-only ones | File paths refused with the reason; URLs and `generate_embed` work. Test added |
| 8 | The Draco child had no `error` listener | `error` listener and `send` callback reject the call |
| 9 | No cap on concurrent Draco processes | At most 2 at a time, 32 waiting, cancellable |
| 10 | `convert_model` silently dropped Draco from the output | Re-adds `KHR_draco_mesh_compression` and says so. Test added |
| 11 | The egress fence missed traffic to the host itself and IPv6 | `INPUT` drop for new connections from the bridge; network created without IPv6 |
| 12 | Parents of home (`/home`, `/Users`) were not "too broad"; client roots unchecked | Ancestors of home covered; applied to client roots too. Test added |

### Pass 4: found by the benchmark

| Finding | Fix |
|---|---|
| `optimize_model` cut only 1–3% off texture-heavy models: glTF-Transform's `textureCompress` matches `formats` against the MIME type, and the toolkit passed bare format names, so no texture was ever re-encoded or resized | `formats: /^image\/(png\|jpeg\|webp\|avif)$/`. New test with a 4096² PNG (fails on the old filter); the first benchmark's numbers were discarded |
| `web` on ABeautifulGame changed the glass pawn caps (top view SSIM 0.9695): `KHR_materials_transmission` + `volume` render wrong on an `InstancedMesh` in three.js. Giving those nodes their own mesh copy broke quantization (SSIM 0.34), which the proof caught | Instancing is skipped for models with transmission/volume materials. ABeautifulGame `web` now passes (worst view 0.9855) |
| A 43 MB model with 700 MB of textures exceeded the 180 s per-call limit on a loaded CPU-only host | The benchmark allows 15 min per call (it measures time); interactive limits unchanged |

### Pass 5: the live agent run

The two bugs in "Live agent run" above.

## Known limits

- FBX, USD/USDZ, DAE and .blend are not read.
- Rendering is CPU-only (SwiftShader): a 41 MB model with 700 MB of textures takes minutes per contact sheet ([bench/RESULTS.md](../bench/RESULTS.md)). The hosted server caps model size and render size.
- The `mobile` preset (50% simplification) is refused by its own proof on some models. Refusal is the intended behaviour; use `web`, or a gentler `custom.simplify_ratio`.
- KTX2 decoder wiring in embeds is generated but not render-tested (no KTX2 encoder in the test setup).
- `validate_model` runs in the server process and can block the event loop on big files (inputs are capped; pass 2, #12).
- Check-then-use races in the workspace sandbox remain: closing them needs `openat2`, which Node does not expose (pass 2, #15).
- The first `npx` start downloads the dependencies: 17 s through Grok on the test VM, longer on a slow link. Running `install-browser` first fills the same npx install.
- The live agent run used Grok Build. A Cursor run has not been done.
