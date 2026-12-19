# Competitor research: web 3D tools for coding agents

Date: 2026-12-18. Read-only research. Nothing was opened, starred, commented on or submitted anywhere.

Method: shallow clones of each repo (SHAs below), `npm view` plus the npm downloads API (last 30 days, 2026-11-18 to 2026-12-17), `gh repo view`, the grok-bot.directory sitemap (13,475 URLs) and listing pages, Glama searches for "gltf" (38 servers) and "three.js" (60+ servers), and web searches for Cursor Marketplace and grok-build.directory. grok-build.directory sits behind a Vercel bot checkpoint and could not be read with scripts or WebFetch. Check it by hand before listing.

Star and download counts change daily. Re-check them before quoting any in a listing.

## 1. Direct competitors named in the brief

### 1.1 `DmitriyGolub/threejs-devtools-mcp`: the market leader for live scenes

| | |
|---|---|
| Repo / SHA | github.com/DmitriyGolub/threejs-devtools-mcp @ `8151443ce292` (2026-10-14) |
| npm | `threejs-devtools-mcp` 0.5.0, **36,023 downloads/30 d** (Glama shows about 8,258/week) |
| Stars / forks | 153 / 15 |
| License | MIT |
| Transports | stdio (`threejs-devtools-mcp`) and Streamable HTTP (`threejs-devtools-mcp-http`, :9223/mcp) |
| Account / key / paid | None |
| Registry | Official MCP Registry (`io.github.DmitriyGolub/threejs-devtools`). Glama lists about 25 re-uploads of it under other accounts, all pointing at the same npm package |

**How it works.** It runs a local reverse proxy on :9222 in front of your dev server, which it finds from `package.json`. The proxy **injects a bridge script into the page's `<head>`**. The bridge grabs Scene and Renderer through `__THREE_DEVTOOLS__` and talks to the MCP server over a WebSocket. You keep the proxied tab open; otherwise it launches Chrome with Puppeteer (`HEADLESS`, `CDP_PORT`). Your project's code is not changed, but the served HTML is. It supports WebGLRenderer and WebGPURenderer, vanilla three.js and R3F. It also ships an in-page overlay panel and a Playwright helper export.

**69 tools in 5 modes:**
- *Inspect:* `scene_tree`, `object_details`, `find_objects`, `raycast`, `click_inspect` (the user clicks an object), `scene_diff`, `layer_details`, `overlay_selected`, `material_list`/`material_details` (Physical, NodeMaterial/TSL), `shader_list`/`shader_source`, `texture_list`/`texture_details`/`texture_preview`, `shadow_details`, `scene_background`/`env_map_details`, `fog_details`, `camera_details`, `renderer_info`, `renderer_settings`, `clipping_details`, `postprocessing_list`, `geometry_details`, `instanced_mesh_details`/`batched_mesh_details`, `morph_targets`, `skeleton_details`, `animation_details`, `web_audit` (pixel ratio, resize, idle rendering, oversized or non-KTX2 textures, shadow cost, color space, draw calls, each finding with a fix), `perf_monitor` (FPS p50/p95/p99), `performance_snapshot`, `draw_call_breakdown`, `memory_stats`, `dispose_check` (leaks), `console_capture`, `take_screenshot`, `annotated_screenshot`, `capture_frames` (virtual clock, prints an ffmpeg command), `scene_export` (GLB).
- *Live preview* (browser only; recorded in a change journal): `set_object_transform`, `set_material_property`, `set_uniform`, `set_texture`, `set_light`, `set_shadow`, `set_fog`, `set_camera`, `set_renderer`, `set_clipping`, `set_postprocessing`, `set_instanced_mesh`, `set_morph_target`, `set_animation`, `set_layers`, `revert_changes`.
- *Debug visual:* `toggle_overlay`, `highlight_object`, `toggle_wireframe`, `bounding_boxes`, `add_helper`/`remove_helper`, `run_js`.
- *For code:* `pending_changes` (each preview as before and after, with vanilla and R3F code), `gltf_to_r3f` (a GLB file to an R3F component, like gltfjsx).
- *Connection:* `bridge_status`, `set_dev_port`, `set_dev_url`.
- *MCP prompts (slash commands):* `inspect-scene`, `try-look`, `apply-to-code`, `web-perf-audit`, `prepare-video`, `debug-invisible` (a written checklist the agent follows), `playwright-setup`.

Renders model files to images: **no** (it only sees the live page). Khronos validator: **no**. Optimizes with visual proof: **no**. Blank-canvas probes: **partly**, through the `debug-invisible` checklist plus `web_audit`. These are agent-driven checks, not fixed probes. It has nothing for SPA fallback, wasm MIME or CORS. Embed code: **partly**, through `gltf_to_r3f`.

### 1.2 Mint: `mint-threejs-qa` (skills) and `mint-modeler-mcp` (remote MCP)

Both are on grok-bot.directory (`/apps/mint-threejs-qa`, `/apps/mint-modeler-mcp`, both listed about 9 days ago). Mint also lists `mint`, `mint-threejs-skills` and `mint-api-skill` there.

**`mint-threejs-qa`**
| | |
|---|---|
| Repo / SHA | github.com/mintdotgg/mint-threejs-qa @ `6dadf040d490` (2026-12-10). Its skills are copied from `mintdotgg/mint-threejs-skills` @ `9ad86a40929c` |
| Stars | 0 (qa), **128** (mint-threejs-skills, 12 forks) |
| License | MIT |
| Form | Claude Code plugin (`.claude-plugin/plugin.json`), skills only, **no MCP server** |
| Account | None for the QA skills. The parent skills pack steers users to Mint MCP, which needs a sign-in |

Contents:
- Skill `threejs-debug-profiler`: a workflow for a blank canvas, loading, lighting, resize, input, animation and performance problems. It points to `debug-profile-checklists.md` (blank or bad canvas, asset loading, the performance profiling order, a renderer diagnostics snippet).
- Skill `threejs-qa-release`: primary-journey QA, visual regression, a game playtest bot and release checks, all gated by a "verification policy". Browser work needs the user's approval.
- Script `inspect-threejs-canvas.mjs`: drives the project's own `@playwright/test` and `pngjs` (it does not bundle them). It saves a screenshot and a JSON report with canvas size, luminance and colour-bucket pixel statistics, browser errors and `renderer.info` against desktop or mobile budgets (300 calls / 750k tris; 150 / 300k).
- `references/gltf-runtime-compatibility.md`: notes on glTF runtime compatibility.

Renders model files: no. Khronos validator: no. Optimizes: no. Probes: written checklists plus a pixel-stats script, no fixed probes. Embed code: no.

**`mint-modeler-mcp`** (remote `https://mcp.mint.gg/mcp`, Streamable HTTP; config in github.com/mintdotgg/mint-agent-skills @ `61ca7819ef88`)
- Needs a **Mint account**. Generation spends **credits** (`get_credits_balance`, subscription). Source is closed; the repo holds only config, skills and a setup script.
- The directory lists 58 tools. The ones that matter here:
  - `open_model_file`: views a local `.glb`/splat in the host UI, up to 100 MB, without uploading it, in hosts that support MCP Apps. This is a viewer for the human; it gives the agent no images.
  - `optimize_generated_model`, `retopologize_generated_model`: work only on Mint-generated assets.
  - The rest are generation tools (`start_model_generation`, `start_modeler_generation`, `revise_modeler_model`, asset packs, materials, images, audio, video, worlds, animation with Meshy clips), library and project management, and `browse_explore` (8,573+ CC0 GLBs).
- Mint's README also mentions free **browser** tools at mint.gg/tools: a GLB viewer, compressor, validator and embed generator. These are web pages, not agent tools.

Renders files for the agent: no. Khronos validator: no (the web validator is not exposed as a tool). Optimizes: only Mint-generated models, no proof. Probes: no. Embed code: no.

### 1.3 `vitrine` (grok-bot.directory `/apps/vitrine`)

Note: `/apps/vitrine-1` is an unrelated fashion shopping MCP (MaisonMeta).

| | |
|---|---|
| Repo / SHA | github.com/vitrine3d/mcp @ `bc620683c93b` (last push 2026-05-10) |
| npm | `@vitrine3d/mcp` 1.1.0, **153 downloads/30 d** |
| Stars | 1 |
| License | MIT (the client); the service is hosted SaaS (vitrine3d.com, Supabase) |
| Transports | stdio and Streamable HTTP (`--http`, /mcp) |
| Account | Anonymous uploads **expire after 48 h**. Permanent models need a vitrine account or API key (`vitrine_login` opens a browser). Plans and limits apply (`vitrine_account_info`) |

Tools: `vitrine_list_models`, `vitrine_upload_model` (uploads a GLB from disk to their cloud), `vitrine_model_info` (details plus a thumbnail), `vitrine_delete_model`, `vitrine_get_config`/`vitrine_set_config` (lighting, camera, background, effects), `vitrine_list_hdris`, `vitrine_config_schema`, `vitrine_publish`, `vitrine_get_embed` (embed HTML for **their hosted viewer**), `vitrine_list_looks`/`vitrine_apply_look`/`vitrine_create_look`, `vitrine_account_info`, `vitrine_login`/`vitrine_logout`, `vitrine_feedback`.

Renders model files for the agent: a thumbnail only, made after upload. Khronos validator: no. Optimizes: no. Probes: no. Embed code: yes, but only for vitrine-hosted viewers, not self-hosted three.js, R3F or `<model-viewer>`.

## 2. Other overlapping tools found

### 2.1 `Keeno-Corp/paprika3d`: the strongest overlap with `screenshot_scene`
- github.com/Keeno-Corp/paprika3d @ `44b5c7d3f926` (2026-12-17); npm `paprika3d` 0.8.0, **4,803 downloads/30 d**; 10 stars; **Apache-2.0**; stdio (`npx -y paprika3d serve`); plugins for Claude Code, Codex, Copilot CLI and Devin; skills through `npx skills add`.
- **Telemetry is on by default from 0.6.0** (daily usage summaries, install pings). Opt out with `DO_NOT_TRACK=1`. `asset_search` sends queries to `assets.keeno.dev`, and `look` may fetch three.js from jsDelivr. A hosted paid tier has a waitlist.
- How it works: it opens your page in headless Chrome (Firefox too) on a paused, seeded clock and injects `devtools.js`, `clock.js` and `geometry.js`. No changes to the page source are needed.
- Tools: `open` (load the page, flag three.js migration issues), `look`/`observe` (what is on screen, what **never appears and why**: behind the camera, outside the view, cut by the near plane, past the far plane, in view but too small; failed file loads; z-fighting; data textures tagged sRGB; metal with no envMap), `interact`, `test`, `feel`, `eval` (including an edit/undo mode), `perf` (budget for desktop, mobile or site; before and after images for LOD or resolution changes), `reference` (compare to a picture), `model_audit` (GLB/glTF/USD size, triangles, textures, Draco/meshopt/KTX2, a site or Shopify verdict, and `shrink` for WebP textures, decimation and node drops), `asset_search` (hosted library; an `r3f` snippet for picks), `model_run`/`model_look` (models in code), `unity_export`, `publish`, `sheet`, `send_feedback`.
- It publishes benchmarks (3JSBench: +20 points pass rate with Sonnet 5.5, 150 runs per arm) and a comparison page that names threejs-devtools-mcp, threepilot-mcp, CloudAI-X skills and itself.
- Renders model files: only models built in code (`model_look`). Khronos validator: no (no `gltf-validator` in the bundle). Optimize proof: a before/after "share of pixels that differ" through `look compare`, with no SSIM gate that refuses a bad result. Probes: **yes, strong**. Embed code: partly (library picks only).

### 2.2 `glbforge/glbforge`: the strongest overlap with `optimize_model`, `validate_model`, `check_budget` and `compare_models`
- github.com/glbforge/glbforge @ `1279cd763828` (2026-12-11; push 2026-12-18); npm `@glbforge/mcp` 0.10.0 (**1,046/30 d**), CLI `glbforge` (682/30 d); 3 stars; MIT; on Glama.
- Tools: `capabilities`, `list_profiles`, `analyze_glb`, `inspect_report`, `render_preview`, `render_animation_strip`, `compare_glb`, `optimize_glb`, `ship_asset`, `audit_directory`, `export_usdz`, `export_stl`, `extrude_image`, `animate`, plus optional generation through Meshy or fal.ai (`generate_image_to_3d`, `meshy_*`). It reports errors with stable codes.
- It uses the **Khronos `gltf-validator`**. **Optimize is gated by SSIM**: four fixed cameras, a software rasterizer, and a per-profile `minSsim` floor (mobile-hero 0.94, product-configurator 0.95, desktop-hero 0.96). A failing run exits non-zero. It has budget profiles including **`ios_ar`** and `visionos`, USDZ export checked on an iPhone in AR Quick Look, and `<model-viewer>` hints. There is also a GitHub Action.
- No live-page probes. No embed code generation.

### 2.3 Other glTF/GLB file tools
| Project | SHA / version | Stats | License | What overlaps |
|---|---|---|---|---|
| `gltf-mcp` (elixr-games) | npm 0.2.0 (2026-02-10); **GitHub repo returns 404** | 79 dl/30 d | MIT | `get_gltf_info` (counts, bounds, materials, animations, skins, issues), `render_gltf` (Puppeteer and three r172; default, wireframe or normals; yaw, pitch, roll); Draco, Meshopt and KTX2 |
| `tmac1973/3d_model_checker_mcp` | `7f52efb36f3b` (2026-12-07) | 0★, not on npm | MIT | One tool, `check_3d`: builds a three.js module or takes a GLB and returns a **six-view render sheet** (SwiftShader, no GPU), size and parts, **Khronos validation in plain words**, animation-clip checks (foot sliding, floor penetration, loop closure) |
| `ncholis/assetforge-mcp` | `8cd38f167aad` (2026-12-11) | 4★ | MIT | Rust: `inspect_3d_asset`, `validate_3d_asset` (Roblox, three.js and Unity budgets; not Khronos), `optimize_3d_asset` (meshopt and Lanczos). The README shows Blender before/after renders, but the tool gives no proof at run time |
| `victorsodre/judg3d` | `aefaa66222e6` (2026-12-16) | 0★, `@judg3d/mcp` 108/30 d | MIT | Versioned acceptance profiles, Khronos validator, before/after diff, repair plan |
| `basementstudio/mcp-three` | `e8cc8236c40d` (2026-12-11) | 28★, npm `mcp-three` 149/30 d | none stated | `gltfjsx` (GLB to R3F JSX) and `get-model-structure` |
| `GeoLibra/3d-asset-processing-mcp` | npm 0.0.1-beta.6 (repo last push 2025-11-12) | 0★, 243/30 d | none stated | Convert, Draco/Meshopt compression, texture optimization, analysis |
| `ehm-93/glb-mcp` | `ad16d5602b8a` (2025-11) | 0★ | none | Python `render_glb_isometric` |
| XO3D Labs connector (Glama) | hosted | n/a | n/a | `validate_gltf_asset` with the pinned Khronos validator, 4 MiB cap |
| wham-engine (Glama) | hosted | n/a | n/a | `validate_gltf_structure`, **paid** at 0.02 USDC per call |

### 2.4 Other live-page three.js MCP servers
| Project | SHA | Stats | License | What overlaps |
|---|---|---|---|---|
| `laaielichter/Threesmith` | `591fd3e5672e` (2026-12-16) | 0★, npm `threesmith` **2,027/30 d** | MIT | 46 tools: `three_doctor`, `three_check` (headless Chromium: errors, shader errors, failed requests, **blank frames**), `three_inspect` (**why each object is not visible**), `three_look`, `three_layout`, `three_perf`, `three_device`, `three_leaks`, version-pinned `three_review` (127 rules) and `three_migrate` (r120 to r188) |
| `MarkusMeyer1/threepilot-mcp` | `c5e245647f93` (2026-12-10) | 1★, npm 1,281/30 d | MIT | `create`, `docs`, `lint`, `open` (OK/FAIL with source-mapped errors), `look` (not visible because hidden, behind the camera, outside the view, covered or zero scale), `perf`, `assets` (FBX, OBJ, USD, SVG and photos to GLB with compression), `export` (PNG, MP4, GIF, contact sheet) |
| `himavamsi12/depthview-threejs-mcp` | `0a0f84fee9bd` (2026-12-06) | 0★, npm `depthview-mcp` 1,574/30 d | MIT | Chrome extension plus MCP; `diagnose` (canvas with no size, depth range, NaN transforms), `audit_visuals`, `inspect_assets`, writes R3F edits back to source |
| `google/three-live` | `d31c68c77637` (2026-12-18) | **626★** | Apache-2.0 | A sandboxed three.js scene script compiled to GLB/USDZ; `three_live_render` (4-up contact sheet with no browser or GPU, silhouette IoU against a reference), `three_live_validate` (spatial lint). It works on scene scripts, not your page or arbitrary model files |

### 2.5 Skills-only packs (three.js know-how, no tools)
- `CloudAI-X/threejs-skills` @ `0e181866f095`: **5,398★**, 638 forks, MIT, last push 2026-10-19. 13 skills: fundamentals, geometry, materials, lighting, textures, loaders, animation, shaders, postprocessing, interaction, performance, R3F, asset pipeline. This is the pack with real traction. It overlaps our `threejs-r3f-best-practices` and `gltf-asset-pipeline` skills.
- `mintdotgg/mint-threejs-skills` (128★), `cesartevisual/threejs-skills` (33★, 26 skills), `iart-ai/webgl-animation-skills` (91★, includes "GPU render troubleshooting").

### 2.6 Hosted 3D services that are not competitors
These are asset libraries or generators: `3dassets-dev/3dassets` (11★, a CC0 library MCP), `ThreeNativeHQ/threenative-asset-mcp` (10★, 10,777/30 d, asset search and download), Hyper3D Rodin, Quady3D, 2dto3D, Meshy MCP. `Keith-CY/meshmend-mcp` (STL/3MF repair for 3D printing) is local and offline but aimed at printing, not the web.

## 3. Capability comparison

Legend: ✅ yes; ◐ partial or limited (see note); ❌ no. "Mint QA" is mint-threejs-qa; "Mint MCP" is mint-modeler-mcp.

| Capability | **Us** (`@three-ws/3d-toolkit`) | threejs-devtools-mcp | paprika3d | Mint QA | Mint MCP | vitrine | GLBForge | Threesmith | gltf-mcp | check_3d |
|---|---|---|---|---|---|---|---|---|---|---|
| Render a model **file** to images for the agent | ✅ 6 views, 4 modes, turntable | ❌ | ◐ code-built models only | ❌ | ❌ (viewer for humans) | ◐ thumbnail after upload | ✅ 4 views, software rasterizer | ❌ | ✅ 1 view, 3 modes | ✅ 6 views |
| Screenshot a running dev-server page | ✅ | ✅ | ✅ | ◐ script | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| Scene graph, counts, materials of a file | ✅ | ❌ (live scene only) | ◐ `model_audit` | ❌ | ❌ | ◐ | ✅ | ❌ | ✅ | ✅ |
| Live scene graph and `renderer.info` | ✅ | ✅ (deepest) | ✅ | ◐ | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| Texture GPU memory | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ | ✅ | ❌ | ❌ |
| Unit and up-axis heuristics | ✅ | ❌ | ◐ right-size check | ❌ | ❌ | ❌ | ◐ | ◐ `three_layout` | ◐ normalisation | ◐ |
| Non-manifold edges | ✅ | ❌ | ✅ closed edges and genus | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ |
| Khronos glTF-Validator | ✅ with fix hints | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ | ✅ |
| Budgets (mobile, desktop, AR Quick Look, Scene Viewer, Quest) | ✅ sourced | ◐ `web_audit` | ◐ site or Shopify | ◐ script budgets | ❌ | ❌ | ✅ incl. `ios_ar`, visionOS | ✅ device | ❌ | ❌ |
| Optimize GLB | ✅ glTF-Transform presets | ❌ | ✅ `shrink` | ❌ | ◐ Mint models only, paid | ❌ | ✅ | ❌ | ❌ | ❌ |
| Optimize with SSIM proof that **refuses regressions** | ✅ | ❌ | ◐ pixel-diff share, no gate | ❌ | ❌ | ❌ | ✅ minSsim floor | ❌ | ❌ | ❌ |
| Convert OBJ/STL/PLY/glTF to GLB, unit and Z-up fixes | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ◐ STL/USDZ out | ❌ | ❌ | ❌ |
| Side-by-side compare of two models | ✅ SSIM and stats diff | ❌ | ◐ page baselines | ❌ | ❌ | ❌ | ✅ `compare_glb` | ◐ two releases | ❌ | ❌ |
| Fixed blank-canvas probes | ✅ about 20 | ◐ checklist prompt | ✅ strong | ◐ checklist | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| SPA fallback serving HTML for `.glb`, wasm MIME, CORS | ✅ | ❌ | ◐ failed loads | ◐ checklist | ❌ | ❌ | ❌ | ◐ failed requests | ❌ | ❌ |
| Embed code for three.js, R3F and `<model-viewer>`, framed from bounds | ✅ render-tested | ◐ R3F component (`gltf_to_r3f`) | ◐ R3F snippet for library picks | ❌ | ❌ | ◐ hosted-viewer iframe only | ❌ | ❌ | ❌ | ❌ |
| Live edit tweaks, then write them to code | ❌ | ✅ | ✅ `eval` edit | ❌ | ❌ | ◐ cloud config | ❌ | ◐ | ❌ | ❌ |
| Input, playtest, regression tests | ❌ | ◐ Playwright helpers | ✅ | ◐ skill | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| WebGPURenderer | (verify) | ✅ | ✅ | ? | n/a | n/a | n/a | ✅ | n/a | n/a |
| Babylon.js pages | ✅ (planned per spec) | ❌ | ◐ "any WebGL page" | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Skills and slash commands | ✅ 4 skills | ✅ 7 prompts | ✅ 50+ skills | ✅ 2 skills | ✅ 2 skills | ❌ | ◐ prompts | ✅ | ❌ | ❌ |
| Injects code into your app | No (headless Chromium) | **Yes** (proxy injects a bridge into served HTML) | Injected into headless Chrome only | No | n/a | n/a | n/a | Headless only | n/a | n/a |
| Needs a browser extension | No | No | No | No | No | No | No | No | No | No |
| Account, key or payment | **None** | None | None (hosted tier waitlist) | None | **Account and credits** | **Account for >48 h** | None (Meshy or fal optional) | None | None | None |
| Telemetry | None | None found | **On by default** | None | Hosted | Hosted | None found | ? | None found | None |
| Works offline | ✅ | ✅ | ◐ | ✅ | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| Transports | stdio and HTTP (remote mode) | stdio and HTTP | stdio | n/a | Remote HTTP | stdio and HTTP | stdio | stdio | stdio | stdio |
| License | MIT | MIT | Apache-2.0 | MIT | Closed service | MIT client and SaaS | MIT | MIT | MIT | MIT |
| Traction (30 d npm / stars) | new | **36k / 153★** | 4.8k / 10★ | — / 0★ (skills pack 128★) | — | 153 / 1★ | 1.0k / 3★ | 2.0k / 0★ | 79 / repo gone | — / 0★ |

## 4. Where each competitor is stronger, and what to do about it

**threejs-devtools-mcp.** It has the deepest live inspection (69 tools: shaders and GLSL source, TSL slots, post-processing, clipping, layers, instanced and batched meshes, leak checks, FPS percentiles). It has a **live-preview-then-write-to-code journal** (`pending_changes`), an in-page overlay, `click_inspect`, WebGPU support, and real adoption (36k downloads a month, Official MCP Registry).
- Concede: live editing and the shader and TSL depth. We are not a devtools replacement. Say we complement it.
- Add before launch (cheap): explicit **WebGPURenderer** handling in `screenshot_scene`, or at least a clear message. Also make sure probes report `renderer.info` on WebGPU pages.
- Consider later: a `pending_changes`-style "try a fix, show before and after" for probe fixes such as camera near/far or adding an env map.

**paprika3d.** It has a probe set close to ours (never visible: behind the camera, outside the view, near-plane cut, too small; sRGB data textures; metal without envMap; z-fighting with the exact offset to fix it), a seeded clock, input playtesting, saved regression checks, published benchmark numbers and fast releases.
- Concede: playtesting and game loops.
- **Add before launch:** a **z-fighting / coplanar faces probe** (they print the minimum offset at the camera distance) and a **"data textures tagged sRGB"** probe (normal, roughness, metalness and AO maps in sRGB). Confirm our color-space probe covers that exact case.
- Add the **numbers in the probe output**: name the object, its size in units and its screen share, as their `look` does. Agents act on numbers.
- Publish an **A/B number** of our own before launch if time allows (for example "model shown at the right size: N of M runs with and without"). Their README leads with this.

**GLBForge.** It already does SSIM-gated optimize (`minSsim` per profile), the Khronos validator, `compare_glb`, an `ios_ar` budget, **USDZ export**, a directory audit and a **GitHub Action**.
- Concede: USDZ export (unless we add it) and the CI Action.
- **Add before launch:** a **batch / directory mode** for `validate_model` and `check_budget` ("audit every GLB in `public/`"). Also return **stable error codes** in results. Both are small.
- Wording: we cannot claim SSIM-proven optimization as unique (see section 6).

**Threesmith and threepilot.** Version-pinned three.js API review and migration (r120 to r188), shader compile errors mapped to source lines, source maps, device emulation.
- Concede: the API linting and migration lane. Our skills can point to the installed three version but should not compete on rules.
- Cheap add: in `screenshot_scene`, **map shader compile errors and console errors to source file and line through source maps**, if not already done.

**gltf-mcp and check_3d.** Same idea as `render_model`. check_3d adds **animation-clip checks** (foot sliding, floor penetration, loop closure).
- Consider: a simple "animation loops cleanly: first and last frame pose delta" check in `inspect_model`. It is not a launch blocker.

**Mint.** Distribution: listed in grok-bot.directory, the Claude plugin directory and the x.ai plugin store. It has a CC0 model library and generation.
- Concede generation and the library. Do not compete. Our tools are a natural **downstream step for Mint, Meshy and Tripo output** (validate, check the budget, optimize, embed). Say so in listings without naming them as partners.

**vitrine.** One-call hosted embed and publish, scene styling with HDRI presets and "Looks".
- Concede hosted publishing. Our self-hosted embed (three, R3F, model-viewer) with no account is the contrast.

**CloudAI-X/threejs-skills (5.4k★).** The skills people actually install.
- Our skills must not repeat theirs. Keep ours focused on debugging, the asset pipeline and budgets, and **tell the agent to call our tools**, which a skills-only pack cannot do.

## 5. Our clear differentiators (true as of 2026-12-18; re-check before publishing)

1. **One package covers both halves:** model files (render, inspect, Khronos validate, budget, optimize, convert, compare) **and** running pages (screenshot plus probes). Each competitor does one side: devtools, paprika3d, Threesmith and threepilot do pages; GLBForge, gltf-mcp and check_3d do files.
2. **Deployment-level blank-canvas probes:** the SPA fallback serving `index.html` for a `.glb`, the wasm MIME type for Draco and Basis decoders, and CORS. None of the page tools we read checks these as named probes; they at most list failed requests.
3. **Render-tested embed code for three.js, R3F *and* `<model-viewer>`**, framed from the model's bounds with the right decoders (Draco, Meshopt, KTX2) wired in. No competitor generates `<model-viewer>` code. devtools and basement's mcp-three only emit an R3F component; vitrine only gives its hosted iframe.
4. **An SSIM gate that refuses regressions, plus a side-by-side picture the agent sees.** GLBForge does this too, so we can claim it as a feature, not as unique. Ours runs the same three.js renderer the page uses (r187, headless Chromium). GLBForge uses a software rasterizer with base-color textures only. That is a real accuracy point, if we measure it.
5. **Budgets with sources** for mobile web, desktop web, AR Quick Look, Scene Viewer and **Quest**. GLBForge has `ios_ar` and visionOS; we did not find Scene Viewer or Quest budgets elsewhere.
6. **Format conversion with unit and Z-up fixes** (OBJ, STL, PLY to GLB): rare among web-focused tools.
7. **No account, no key, no telemetry, offline, MIT**, with no code injected into the served app (unlike devtools' proxy) and no default-on usage pings (unlike paprika3d 0.6+).
8. **Packaged for Grok Build, Cursor and Claude Code**, plus a remote mode for Grok Bot. On grok-bot.directory, the only 3D debugging entry is mint-threejs-qa (skills only, no MCP).

## 6. Wording to avoid in listings

The brief's claims are already out of date. Use none of these:

- **"First", "only", "the first plugin for three.js / glTF".** threejs-devtools-mcp (Oct 2026, 36k/month), paprika3d, Threesmith, threepilot, GLBForge, gltf-mcp and Mint all predate us.
- **"No Grok Bot app mentions glTF or GLB" / "zero results".** False today. On grok-bot.directory, `mint-modeler-mcp` ("GLB 3D models"), `vitrine` ("Upload GLB models"), `mint-api-skill`, `mint-threejs-skills` and `hyper3d-rodin` all say GLB. Three.js listings now include `mint-threejs-qa`, `mint-threejs-skills`, `3deck` and `motion3d` (more than 2).
- **"The Cursor Marketplace has nothing for 3D".** It has `meta-reality-labs` (Verified, with a three.js/IWSDK WebXR skill) and the `fal-regenerate-3d` skill (GLB and three.js).
- **"Only tool that validates with Khronos" / "only SSIM-proven optimizer".** GLBForge, check_3d, judg3d and the XO3D connector use the Khronos validator, and GLBForge gates optimization on SSIM.
- **"Only tool that explains a blank canvas" / "agents are blind to 3D" as an absolute.** paprika3d, Threesmith, threepilot and depthview all diagnose invisible objects. Write instead: "gives your agent eyes for web 3D", with no comparative claim.
- **"Official"** for anything about xAI, Cursor, Khronos or Google. Say "uses the Khronos glTF-Validator", not "Khronos-certified" or "official validator integration". Never "partner" (standing rule for xAI and Coinbase).
- **"Lossless" / "no visible change"** without the number. Say "SSIM ≥ X on all views, or the result is refused".
- **"Works with any WebGL page" / "Babylon support"**, unless it ships and is tested. Likewise "WebGPU".
- **"Zero changes to your project"**: that is devtools' tagline. Use our own wording, such as "nothing injected into your app; runs in its own headless browser".
- **Competitor names in our listing copy**: do not name competitors in listings at all. Comparisons belong in docs, if anywhere.

## 7. Before launch: what to build, in priority order

1. Probe: **data textures (normal, roughness, metalness, AO) tagged sRGB**. Cheap; paprika3d has it.
2. Probe: **coplanar / z-fighting faces with the minimum offset** at the current camera distance (paprika3d).
3. **Numbers in probe output** (object name, size in units, screen share %, distance to near/far).
4. **WebGPURenderer**: detect it and either support it or say clearly that it is not supported. devtools, paprika3d and Threesmith all handle WebGPU.
5. **Directory or batch mode** for `validate_model`/`check_budget`, and stable error codes in results (GLBForge).
6. Map **console and shader errors to source file:line** through source maps (Threesmith, threepilot).
7. Optional: USDZ output for AR Quick Look (GLBForge), animation loop-closure check (check_3d), a GitHub Action example.

## Appendix: SHAs and versions recorded

| Project | Ref |
|---|---|
| DmitriyGolub/threejs-devtools-mcp | `8151443ce29226096edac93d251ceff481111de0`, npm 0.5.0 |
| mintdotgg/mint-threejs-qa | `6dadf040d490`, plugin 1.0.0 |
| mintdotgg/mint-threejs-skills | `9ad86a40929c` |
| mintdotgg/mint-agent-skills | `61ca7819ef88` (remote server.json 0.1.0) |
| vitrine3d/mcp | `bc620683c93b`, npm `@vitrine3d/mcp` 1.1.0 |
| Keeno-Corp/paprika3d | `44b5c7d3f926`, npm 0.8.0 |
| glbforge/glbforge | `1279cd763828`, npm `@glbforge/mcp` 0.10.0 |
| laaielichter/Threesmith | `591fd3e5672e`, npm `threesmith` 0.7.3 |
| MarkusMeyer1/threepilot-mcp | `c5e245647f93`, npm 0.0.4 |
| himavamsi12/depthview-threejs-mcp | `0a0f84fee9bd`, npm `depthview-mcp` 0.7.0 |
| google/three-live | `d31c68c77637` |
| tmac1973/3d_model_checker_mcp | `7f52efb36f3b` |
| ncholis/assetforge-mcp | `8cd38f167aad` |
| victorsodre/judg3d | `aefaa66222e6`, npm `@judg3d/mcp` 0.2.0 |
| basementstudio/mcp-three | `e8cc8236c40d`, npm 0.1.4 |
| gltf-mcp (elixr-games) | npm 0.2.0 (repo 404) |
| ehm-93/glb-mcp | `ad16d5602b8a` |
| CloudAI-X/threejs-skills | `0e181866f095` |
| cesartevisual/threejs-skills | `b7d31cb4a058` |
| 3dassets-dev/3dassets | `8c489a614726` |
| ThreeNativeHQ/threenative-asset-mcp | `62fc8461d2e8`, npm 0.24.1 |
| Keith-CY/meshmend-mcp | `c0df49a97584` |
| locchung/three-js-mcp | `36e545b526fc` (29★, last push 2025-03; basic) |

Clones are in the session scratchpad (`.../scratchpad/competitors/`) and are not kept.
