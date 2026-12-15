# Render engine, AI environments, compositing and finishing

Working notes behind [our findings](../README.md). Prices and versions were read on 2026-12-15.

All sources read 2026-12-15 unless stated. Stars, last push and releases come from the GitHub API that day.
Evidence tags: **[P]** primary source read directly (vendor docs, repo, licence file, live API). **[3P]** third party or press. **[S]** search-engine summary of a page we did not open in full: recheck before publishing. **[INF]** our inference or arithmetic. Nothing was installed, run or bought, so no tool here has been tested on our scene.

## Ranked shortlist

| # | Tool | Job in this film | Price / licence | Agent access | Our machine (no GPU) | Biggest catch |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **three.js r187, WebGPU + TSL, on a rented GPU** | Main renderer for all pages, runner, light, lens | MIT. RunPod RTX 4090 $0.89/h | Code; headless Chrome | Draft frames only; finals on cloud GPU | Headless WebGPU on cloud NVIDIA needs an exact set of flags and Vulkan packages |
| 2 | **World Labs Atlas API** | Replaces most AI video plates: we send our three.js cameras and depth, it returns one image per camera. Also makes splats | About $0.04 + $0.008 per frame at 720p [3P]; splat $0.50 draft / $5 refined [P] | HTTP API, CLI, hosted MCP, official agent skills | Yes (remote) | 720p JPEG, static scenes only; owner changed in Nov 2026 |
| 3 | **Spark 2.4** (WebGL) or three's built-in **GaussianSplat** (WebGPU) | Put Atlas splats inside our own scene, lit and occluded with the pages | MIT | Library | Slow; GPU advised | Spark is a WebGL2 renderer; the built-in one is WebGPURenderer only |
| 4 | **Blender 5.3 (Cycles, EEVEE)** | Challenger for the 3 to 5 hero shots; layout and camera tool; compositor | Free, GPL (renders are yours) | CLI, Python, official MCP | Cycles CPU slow; EEVEE needs GPU | Scene must be rebuilt through glTF; our shaders and live page animation do not carry over |
| 5 | **three-gpu-pathtracer 0.0.31 + OIDN** | Path-traced hero stills, poster, slow shots, from the same three.js scene | MIT; OIDN Apache-2.0 | Library | No | WebGPU version "not yet stable"; no merged motion blur |
| 6 | **SeedVR2 (fal)** | Plates from 720p to 1080p | Apache-2.0; $0.001 per megapixel-frame, about $4.50 for 90 s | HTTP API | Yes (remote) | Never run it over page or text layers |
| 7 | **seizurecheck**, then one **HardingTest.com** certificate | Flash safety | Apache-2.0, free; certificate from £30 | CLI; web upload | Yes (Linux) | Counts camera motion as flashing; does not check flashing on moving objects |
| 8 | **ffmpeg + OpenColorIO/LUT + CAMBI**, or **DaVinci Resolve Studio 21** for a human grade | Grade, banding check, master | Free; Resolve Studio $295 once | CLI; Resolve has a native MCP server (Studio only) | ffmpeg yes; Resolve needs a GPU workstation | Free Resolve lost Python in 21.1 and has no H.264/H.265 on Linux |

**Plan changes to consider**
1. Bake off Atlas against Seedance/Kling before buying plates. It removes the "send blockout, hope the camera matches, solve the camera" loop, because the cameras are an input. Arithmetic: 2,160 frames x $0.008 = about $17 a pass [INF from a 3P price], against $225 for plates and finishing in the current budget.
2. Drop PEAT. Its licence prohibits assessing material "commercially produced for television broadcast, film, home entertainment, or gaming", it is Windows and AVI only, and it covers one rule set.
3. Do not plan on World Labs **Marble**. It closes on 2027-01-08; new accounts and credit sales have already ended.
4. Render finals on one rented GPU type for every frame, not on SwiftShader.

---

## 1. Render engine

### Takeaway
Stay in three.js, move to WebGPURenderer, and rent a GPU. r187 now ships the cinematic passes we would have had to write. Blender Cycles and Unreal can both look better, but both mean rebuilding the scene and losing live pages. Test Blender on hero shots only.

### Cited findings: three.js
- three.js: MIT, 121,260 stars, r187 released 2026-10-30, pushed today. [P] [repo](https://github.com/mrdoob/three.js)
- r187 TSL display nodes include MotionBlur, DepthOfField, SSGI, SSR, GTAO, Godrays, Bloom, TRAA, TAAU, SSAA, FSR1, Denoise, RecurrentDenoise, TemporalReproject, Lut3D, Film, ChromaticAberration. [P] [folder at r187](https://github.com/mrdoob/three.js/tree/r187/examples/jsm/tsl/display)
- Official r187 examples cover Gaussian splats, path tracing, texture arrays (plain and compressed), individually animated skinned instancing, animation retargeting, cascaded shadows, volume lighting and LUT grading. [P] [examples at r187](https://github.com/mrdoob/three.js/tree/r187/examples)
- The stock `motionBlur` node averages samples along a screen-space velocity vector (default 16). It is a post effect, not true shutter sampling. [P] [source](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/tsl/display/MotionBlur.js)
- Built-in tone mapping includes AgX, ACES Filmic, Neutral, Cineon. [P] [constants](https://github.com/mrdoob/three.js/blob/r187/src/constants.js)

### Cited findings: headless WebGPU on a cloud GPU
- **Yes, with work.** A written test got a WebGPU adapter in headless Chrome on RunPod (A40, driver 570) and Colab (T4, driver 580), 3 of 3 tries each. The compute test passed on Colab; on RunPod it was not completed. The author says Modal (T4) works but shows no result row. Nobody in this source rendered a three.js film. [3P] [tigerabrodi.blog](https://tigerabrodi.blog/how-to-get-webgpu-in-headless-chrome-on-cloud-gpus)
- What it needed: Vulkan loader 1.4+ from LunarG; the `libnvidia-gl` package matching the driver (on RunPod the host mounts it); dbus running; page served from `http://localhost`; remove Puppeteer's default `--use-angle=swiftshader-webgl`; `powerPreference: 'low-power'`; flags `--headless=new --enable-unsafe-webgpu --enable-features=Vulkan --use-angle=vulkan --disable-vulkan-surface --ignore-gpu-blocklist --enable-dawn-features=allow_unsafe_apis,disable_adapter_blocklist --disable-dawn-features=disallow_unsafe_apis`. [3P] same source
- Chrome's own blog documents the base flag set for headless WebGPU on Linux cloud GPUs. [S] [developer.chrome.com](https://developer.chrome.com/blog/supercharge-web-ai-testing)
- A WebGPU canvas can be missing from headless Linux screenshots although pixel readback is correct. [S] [agent-browser.dev](https://agent-browser.dev/webgpu) So read pixels back from a render target, do not use page screenshots. [INF]
- three.js's own end-to-end test list excludes many WebGPU examples (SSGI, TRAA, volume lighting, path tracer), a sign that headless software rendering of those passes is fragile. [P] [test/e2e/puppeteer.js](https://github.com/mrdoob/three.js/blob/dev/test/e2e/puppeteer.js) The reason given for each varies.

### Cited findings: path tracing in three.js
- three-gpu-pathtracer: MIT, 2,166 stars, v0.0.31 released 2026-12-09. Now WebGPU compute based; README: "The WebGPU path tracer is not yet stable". [P] [repo](https://github.com/gkjohnson/three-gpu-pathtracer)
- Limits: only MeshStandardMaterial and MeshPhysicalMaterial; spot, directional and point lights only with MIS; emissive materials do not use MIS (matters: our pages glow). [P] README
- It has an OIDN denoiser hook (`oidn-webgpu`), an upscaler hook, physical camera with depth of field, `maxSamples`, `renderScale`. [P] [API.md](https://github.com/gkjohnson/three-gpu-pathtracer/blob/main/src/webgpu/API.md)
- Motion blur is an **open, unmerged** pull request (#1075, 2026-12-11). A command-line renderer is on the to-do list. [P] [#1075](https://github.com/gkjohnson/three-gpu-pathtracer/pull/1075), [#777](https://github.com/gkjohnson/three-gpu-pathtracer/issues/777)
- Textures are packed into atlas pages up to the device's maximum texture size, using native texture size. [P] [AtlasTexture.js](https://github.com/gkjohnson/three-gpu-pathtracer/blob/main/src/webgpu/AtlasTexture.js)
- No published seconds-per-frame figure for 1080p camera renders was found.

### Cited findings: Blender
- Latest is 5.3.1; 5.2 is the long-term line (5.2.6). [P] [download.blender.org](https://download.blender.org/release/), [tags](https://github.com/blender/blender/tags). 5.3 released 2026-11-10. [S]
- 5.3 adds native Gaussian splats that render in Cycles, EEVEE and Workbench; Vulkan by default; a compositor effects stack. The DLSS denoiser is described for the viewport, not final renders. [S] [blender.org 5.3](https://www.blender.org/releases/5-3/) (blocked our direct fetch), [digitalproduction.com](https://digitalproduction.com/2026/11/11/blender-5-3-splat-happens-and-everything-else-gets-better/), [linuxjournal.com](https://www.linuxjournal.com/content/blender-53-released-vulkan-rendering-enabled-default)
- Headless works: `env -u DISPLAY blender -b --factory-startup --gpu-backend vulkan` on an AWS A10G. Without a GPU, EEVEE is "about 170 times slower" in that project's test. [P for the repo's claim] [blender-on-aws](https://github.com/BryanChasko/blender-on-aws)
- Official Blender Lab MCP server exists and has tools that run a windowless Blender; needs Blender 5.1+. [S] [3dxdev.com](https://3dxdev.com/official-blender-mcp-vs-mcp-for-blender/), [voyager.so](https://voyager.so/blog/blender-mcp). World Labs' own skill also points to it. [P] [atlas-blender skill](https://github.com/worldlabsai/skills/tree/main/skills/atlas-blender). Community `mcp-for-blender`: GPL-3.0, 39,204 stars, active. [P] [repo](https://github.com/ahujasid/mcp-for-blender). Plain `blender -b -P script.py` needs no MCP.

### Cited findings: Unreal Engine
- 5.9 shipped with a new EULA effective 2026-12-10. Epic: "linear content work (film, TV, trailers, shorts, image renders) can be done for free without seat licenses"; the revenue line for other seats rose to $10M. [3P quoting Epic] [gamingonlinux.com](https://www.gamingonlinux.com/2026/12/epic-games-get-more-generous-with-the-new-unreal-engine-5-9-eula/), [ai-game.dev](https://ai-game.dev/blog/unreal-engine-5-9-eula-changes). Epic's EULA page refused our fetch; confirm the wording there. Many guides still give the old $1M rule.
- Linux headless works with `UnrealEditor-Cmd ... -RenderOffscreen` and Movie Render Queue, with hardware ray-traced Lumen on L4/L40S class cards. First start took 15 to 113 minutes of shader compiling. Movie Render Graph was still Beta in 5.7. [3P] [engineering notes, 2026-11-24](https://github.com/Babon-Innovations-b-v/score/issues/216) (written before 5.9)
- **Closest precedent to our job:** Higgsfield's studio says Claude agents built a city in Blender Python (2,538 assets) and rendered it in UE 5.8.4 at 1080p with 64 samples: about 5 s a frame on RTX PRO 6000 and 9 s on L40S, with L40S frames slightly darker, so do not mix cards. 4 of 7 final renders had dark rectangles. [3P, vendor selling GPU rental; we read it through the notes above and search extracts] [write-up](https://higgsfield.ai/@higgsfield.studio/blogs/how-we-rendered-a-3d-modeled-city-in-unreal-engine-on-higgsfield-gpu)

### Cited findings: others
- Godot 4.8 (2026-12-10), MIT, 122,185 stars. [P] [repo](https://github.com/godotengine/godot). No advantage found over three.js for a three.js scene; not researched in depth.

### GPU prices

| Provider | GPU | Price per hour | Source |
| --- | --- | --- | --- |
| RunPod Secure | RTX A5000 / A40 / RTX 4090 / L40S / RTX 5090 / RTX PRO 6000 | $0.27 / $0.59 / $0.89 / $1.09 / $1.39 / $2.69 | [P] [runpod.io/pricing](https://www.runpod.io/pricing) |
| Vast.ai | RTX 3090 / 4090 / 5090 / L40S (median of verified single-GPU offers, reliability 98%+) | $0.26 / $0.46 / $0.72 / $0.74 | [P] live offers API, changes hourly; [vast.ai](https://vast.ai/pricing) |
| Modal | T4 / L4 / A10 / L40S / RTX PRO 6000 | $0.54 / $0.74 / $0.99 / $1.99 / $3.39; $30 free credit a month on Starter | [P] [modal.com/pricing](https://modal.com/pricing) |
| Lambda | Quadro RTX 6000 / A6000 / A10 | $0.69 / $1.09 / $1.29 | [P] [lambda.ai/pricing](https://lambda.ai/pricing) |
| GarageFarm (Blender farm) | RTX A5000 node; L40S node; RTX 6000 Pro node | from $1.49; $3.16; $3.22 at lowest priority; $25 trial credit | [P] [garagefarm.net](https://garagefarm.net/pricing) |

**Cost formula [INF]:** 2,160 frames = 0.6 GPU-hours for every second of render time per frame. Render times below are planning assumptions except the Unreal one.

| Route | Assumed s/frame | GPU-hours | Cost per full pass |
| --- | --- | --- | --- |
| three.js WebGPU raster, 32 to 64 shutter sub-frames | 3 to 10 | 1.8 to 6 | $1.60 to $5.30 (4090 at $0.89) |
| three.js path traced + denoise | 20 to 60 | 12 to 36 | $11 to $32 |
| Blender Cycles + denoise | 30 to 120 | 18 to 72 | $16 to $64 |
| Unreal, Lumen, 64 samples | 5 (reported, different scene) | 3 + up to 2 h cold start | $8 to $13 (RTX PRO 6000 at $2.69) |

GPU money is not the constraint. Agent time, scene rebuild and look development are.

### Inferences
- Best motion blur for a run at this speed is real shutter sampling: render 32 to 64 sub-frame times per frame across a 180-degree shutter and average in linear half-float. It also anti-aliases small page text and can carry lens-jitter depth of field. It works today in our deterministic seek-a-frame renderer; nothing needs installing.
- Write linear EXR or 16-bit PNG per frame, with separate passes (pages, runner, glow, depth, normal, object id), so plates and grade can change without a re-render.
- Keep one GPU model and one driver for all finals.

### Gaps
- No verified seconds per frame for our scene in any engine. Run a 48-frame test of the foundry act in three.js raster, three.js path traced and Cycles before choosing hero-shot routes.
- WebGPU rendering of a full three.js film on RunPod or Modal has not been demonstrated in any source. WebGL through ANGLE/Vulkan is the fallback.

---

## 2. three.js ecosystem

### Takeaway
For 1,189 pages use one compressed texture array plus instancing. Virtual texturing is unnecessary at this size. Most 2023-era post-processing add-ons are superseded or stale.

### Cited findings

| Tool | Status 2026-12-15 | Licence | Use here / catch |
| --- | --- | --- | --- |
| [KTX-Software](https://github.com/KhronosGroup/KTX-Software) | v4.4.2, 2025-10-04, active | Mixed (NOASSERTION: check) | CLI to bake compressed page textures |
| [basis_universal](https://github.com/BinomialLLC/basis_universal) | v2.50, 2026-08-03 | Apache-2.0 | Same, alternative encoder |
| [glTF-Transform](https://github.com/donmccurdy/glTF-Transform) | pushed 2026-12-10 | MIT | CLI/library to clean and compress models |
| [instanced-mesh](https://github.com/agargaro/instanced-mesh) | pushed today; last tagged release 2025-03 | MIT | Per-instance culling and LOD for crowds and tiles. r187 examples already cover individually animated skinned instancing |
| [pmndrs/postprocessing](https://github.com/pmndrs/postprocessing) | v6.39.6, 2026-11-01 | Zlib | Best choice if we stay on WebGL |
| [n8ao](https://github.com/N8python/n8ao) | pushed 2026-12-05 | CC0 | WebGL ambient occlusion |
| [realism-effects](https://github.com/0beqz/realism-effects) | last push 2024-02 | MIT | Reject: stale |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | v0.10.1, 2026-12-09 | MIT | Ray queries: prove each page tile is unblocked for the coverage log |
| [3DTilesRendererJS](https://github.com/NASA-AMMOS/3DTilesRendererJS) | v0.5.5, 2026-12-15 | Apache-2.0 | Only if we stream a huge world; not needed |
| [camera-controls](https://github.com/yomotsu/camera-controls) | v3.1.2, 2025-11 | MIT | Interactive scouting. Final path should be data (spline JSON) |
| [Theatre.js](https://github.com/theatre-js/theatre) | last push 2024-08 | Apache-2.0 | GUI keyframing; stalled. Avoid as a dependency |
| [three-vrm](https://github.com/pixiv/three-vrm) | v3.6.1, 2026-12-01 | MIT | If VRM avatars appear |
| [pmndrs/upscaler](https://github.com/pmndrs/upscaler) | v0.6.0, 2026-11-27 | MIT | FSR-type upscaling; unnecessary offline |
| [webgpu-claude-skill](https://github.com/dgreenheck/webgpu-claude-skill) | 1,317 stars, last push 2026-04 | **No licence file in the repo** [P] | Agent skill for TSL; read, do not copy |

### Inferences
- Memory for 1,189 tiles at 1024x640: about 4.1 GB as RGBA8 with mips, about 1.0 GB as BC7 (1 byte per pixel, plus one third for mips). Either fits a 24 GB card. The 70 shot pages can have their own 2048 or 4096 px textures, streamed per act.
- Default WebGPU array limits are lower than 1,189 layers, so request a higher limit or split into several arrays (one per act fits naturally). Confirm against the adapter's reported limits.
- The plan's minimum tile size is 120 px wide, so most of the 1,119 tiles never need more than 1024 px.
- Retargeting: three's SkeletonUtils route is in the official examples; Blender is the fallback for hand fixes on the cursor-to-body transformation.

---

## 3. AI-made environments in our own renderer

### Takeaway
This is the strongest change to the current plan. World Labs **Atlas** (API open since 2026-11-12) takes three.js-convention cameras and returns exactly one image per camera. A plate rendered that way is camera-matched by construction. The same service turns views into SPZ splats we can load in three.js. Open-weight rivals carry worse licences or hardware needs.

### Cited findings: Atlas
- Access: HTTP API, `@worldlabsai/cli` 0.7.0 (Apache-2.0, Node 22+), hosted MCP at `https://api.atlas.worldlabs.ai/mcp`, official agent skills for flythroughs, splats and Blender. [P] [docs](https://docs.atlas.worldlabs.ai/llms.txt), [MCP](https://docs.atlas.worldlabs.ai/mcp.md), [skills](https://github.com/worldlabsai/skills)
- Cameras are pixel intrinsics, position, quaternion and a coordinate system; `"rub"` is documented as the OpenGL/Three.js camera convention. [P] [cameras](https://docs.atlas.worldlabs.ai/cameras-and-posed-images.md)
- **`atlasGenerate`**: context views with depth + one target camera per frame. With 8 context frames, about 1,500 target cameras fit in one request. The docs' example made 192 frames in 109 s. Frames from separate requests do not match, so each act should be one request. [P] [make a video](https://docs.atlas.worldlabs.ai/scene-to-video.md), [generate](https://docs.atlas.worldlabs.ai/atlas-generate.md)
- Sizes: 1280x720, 960x720, 528x704 or **720x1280**, so the vertical cut can have its own plates. Output frames are JPEG. [P] same
- **`atlasChisel`**: takes rendered depth from a grey-box plus a prompt and returns styled views at those cameras, 1280x720 only. At most 32 depth-guided targets a request under the current 128-view budget. Sky must be marked as "no surface". [P] [depth-guided](https://docs.atlas.worldlabs.ai/depth-guided-generation.md)
- **`posedImages2Splats`**: 2 to 512 views; output SPZ; draft $0.50 in about 30 s, refined $5 in about 15 to 30 minutes; failed runs free. **`splats2Mesh`** gives GLB. [P] [splats](https://docs.atlas.worldlabs.ai/posed-images-to-splats.md)
- 1,000 credits = $1. The per-task rate card is visible only after sign-in. [P] [billing](https://docs.atlas.worldlabs.ai/billing.md) The Batch reports $0.04 for the first frame and $0.008 for each further 720p frame, plus $10 free API credit. [3P] [deeplearning.ai](https://www.deeplearning.ai/the-batch/amds-world-model-arrives)
- Rights: paid API access is "Eligible Paid Access"; the customer owns outputs and may use them commercially, including marketing. Free or Standard-tier outputs are non-commercial and **stay so after an upgrade**. World Labs may ask for credit, may train on your content unless you opt out, and forbids removing provenance marks. [P] [terms, updated 2026-11-10](https://docs.atlas.worldlabs.ai/terms-of-service.md) Whether free API credit counts as "paid API access" is unclear: buy credits before generating anything we will publish.
- Known weak spots: large open spaces go fuzzy in the distance, sky streaks, plain walls bulge, thin structures break, moving people ghost. Bounded, textured interiors work best. [P] [splat best practices](https://docs.atlas.worldlabs.ai/splat-best-practices.md)
- Rate and concurrency limits are "to be announced". [P] [rate limits](https://docs.atlas.worldlabs.ai/rate-limits.md)
- AMD completed its purchase of World Labs on 2026-11-16. [P] [AMD](https://ir.amd.com/news-events/press-releases/detail/1306/amd-completes-acquisition-of-world-labs)

### Cited findings: Marble
- "Marble and the Marble API (World API) will be discontinued on January 8, 2027." New accounts closed; API credit sales ended 2026-12-08; files stay at direct links until 2027-02-28. [P] [notice](https://docs.worldlabs.ai/discontinuation) Many current "best world model" pages still recommend it.

### Open-weight and other options

| Tool | Output | Licence on weights | Catch |
| --- | --- | --- | --- |
| [HY-World 2.0](https://github.com/Tencent-Hunyuan/HY-World-2.0) (Apr-May 2026) | Splat (PLY, SPZ), mesh | Tencent community licence | Not licensed in EU, UK or South Korea, and it bars **using or displaying outputs** there. Serious for a film shown worldwide. [P] [licence](https://github.com/Tencent-Hunyuan/HY-World-2.0/blob/main/License.txt) World generation is recommended on four or more GPUs. [3P] [registry](https://github.com/rishsadh/world-model-registry) |
| [Lyra 2.0](https://huggingface.co/nvidia/Lyra-2.0) (Apr 2026) | Splat, video | NVIDIA internal research licence | Code is Apache-2.0 but weights may not be used "for the purpose of generating works for sale or distribution". [P] Blogs calling it free for commercial use are wrong |
| [Matrix-3D](https://github.com/SkyworkAI/Matrix-3D) | Panorama video, splat PLY | MIT | Last push 2025-11; its text-to-panorama step builds on a non-commercial FLUX model [3P, registry] |
| [LingBot-World](https://github.com/Robbyant/lingbot-world) | Video only | Apache-2.0 repo | No 3D file; multi-GPU |
| [Apple SHARP](https://github.com/apple-aiml-research/ml-sharp) | Splat from one photo | Research only | Reject for commercial use [P] |
| Genie 4, Runway GWM Worlds 2, Odyssey, Oasis | Streamed video | n/a | No 3D file to export [3P] [registry](https://github.com/rishsadh/world-model-registry) |
| Blender + CC0 assets, or [ez-tree](https://github.com/dgreenheck/ez-tree) (MIT) | Real meshes | Free | Most controllable and fully relightable; more build time |

The [World Model Registry](https://github.com/rishsadh/world-model-registry) (checked 2026-12-11, CC BY 4.0) is a useful index that quotes vendor terms.

### Splat renderers
- [Spark](https://github.com/sparkjsdev/spark) 2.4.0 (2026-10-20), MIT, 4,078 stars: merges splats and meshes in three.js, reads PLY, SPZ, SPLAT, KSPLAT, SOG; targets WebGL2; peer dependency three >= 0.180. Built by World Labs. [P]
- three r187 `GaussianSplat` with SPZ and SPLAT loaders; WebGPURenderer only. [P] [source](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/GaussianSplat.js)
- [splat-transform](https://github.com/playcanvas/splat-transform) 3.13.1 (2026-12-02), MIT, CLI to convert, crop and filter. [SuperSplat](https://github.com/playcanvas/supersplat) 3.10.2, MIT, browser editor. [P]
- [GaussianSplats3D](https://github.com/mkkellogg/GaussianSplats3D): last push 2025-10. Use Spark instead.

### Suggested pipeline [INF, untested]
1. Render grey-box depth for 8 to 16 key cameras per act in three.js.
2. `atlasChisel` with the style prompt; approve stills.
3. `atlasGenerate` with the approved views as context and the whole act's real camera path. Longest act is 280 frames (11.67 s), well under the limit.
4. SeedVR2 to 1080p, then composite under pages rendered with the same cameras.
5. Where we want light from the runner, reflections or occlusion, make a splat ($5) instead and load it in the scene.
- Risk to test first: our camera travels far and fast. Atlas is documented mostly with rooms and slow moves. Splats carry baked light, so the "pages wake" light will not relight them without extra work. Plates come as 8-bit JPEG, and our near-black stage will show banding: add dither late.
- Keep Seedance/Kling/Omni for things that move: cloth, crowds, weather, live-action rooms with people.

### Gaps
- Atlas rate card not seen by us (needs an account). Price of `atlasChisel` unknown.
- No independent quality test of Atlas on long, fast corridors. The Batch notes most quality claims are World Labs' own.

---

## 4. Camera solving, depth and mattes

### Takeaway
If plates are generated from our cameras, we need none of this. For a drifting video-model plate, use COLMAP first. The newest, fastest solvers are mostly non-commercial in their weights.

### Cited findings

| Tool | Status | Commercial use? | Note |
| --- | --- | --- | --- |
| [COLMAP](https://github.com/colmap/colmap) 4.2.1 (2026-09-29) | 13,444 stars, active | Yes, new BSD licence [P]; its dependencies are licensed separately and can change the terms of a built copy | CLI, Python; runs on CPU. Now contains GLOMAP as the "global" mapper |
| [GLOMAP](https://github.com/colmap/glomap) | **Archived**, "fully migrated to COLMAP" [P] | BSD-3 | Do not use separately |
| [VGGT-1B-Commercial](https://huggingface.co/facebook/VGGT-1B-Commercial) | 2025 | **Yes for this checkpoint only**; not military. Original VGGT-1B is CC BY-NC [P] [README](https://github.com/facebookresearch/vggt) | Good quick initial solve; needs GPU |
| [VGGT-Omega](https://github.com/facebookresearch/vggt-omega) | 2026, 4,850 stars | **No.** FAIR Noncommercial licence covers outputs too [P] | Reject |
| [Depth Anything 3](https://github.com/ByteDance-Seed/Depth-Anything-3) | last push 2026-07 | LARGE-1.1, BASE and METRIC-LARGE Apache-2.0; **GIANT and NESTED are CC BY-NC** [P] [model cards](https://huggingface.co/depth-anything/DA3-LARGE-1.1) | Best permissive depth + pose option |
| [ViPE](https://github.com/nv-tlabs/vipe) v1.2 | pushed 2026-12-11 | Code Apache-2.0, but defaults pull restricted parts: Pi4 weights CC BY-NC, MoGe-2 CC BY-NC-SA [P] | Use only with permissive depth models selected, after checking each |
| [MegaSaM](https://github.com/mega-sam/mega-sam) | last push 2026-01 | Code Apache-2.0; depends on other models with their own terms | Superseded for us |
| [MapAnything](https://huggingface.co/facebook/map-anything-apache) | v1.1.3, 2026-07 | Use the `-apache` weights; the main ones are CC BY-NC [P] | Alternative |
| [LingBot-Map](https://github.com/Robbyant/lingbot-map) | pushed 2026-12-10, 19,640 stars | Apache-2.0 code and weights [P] | Newer permissive candidate; not evaluated |
| [WildPose](https://github.com/GradientSpaces/WildPose) | 2026-05, 50 stars | Apache-2.0 code | Research grade; dependencies not checked |
| Blender motion tracker | In Blender 5.3 | Yes | Manual or scripted fallback with few dependencies |
| [SAM 3 / 3.1](https://github.com/facebookresearch/sam3) | pushed 2026-12-11 | SAM licence: broad grant, no revenue cap seen; bans military and some other uses; outputs allowed [P] | Best mattes for plates or screen recordings; GPU |
| [SAM 2](https://github.com/facebookresearch/sam2) | Apache-2.0 | Yes | Simpler licence |
| [MatAnyone 1 and 2](https://github.com/pq-yang/MatAnyone2) | 2026-07 | **No**, non-commercial [P] | Reject |
| [Video Depth Anything](https://github.com/DepthAnything/Video-Depth-Anything), [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2) | 2025, 2026-03 | Small = Apache-2.0; Large = CC BY-NC [P] | Small only |
| [RobustVideoMatting](https://github.com/PeterL1n/RobustVideoMatting) | 2024 | GPL-3.0 code | Old; people only |

### Inferences
- Our runner and pages come out of the renderer with perfect alpha and depth. Matting is needed only for live-action plates where something passes in front of the runner.
- AI clips often have no consistent 3D geometry, so any solver can fail on them. That favours rendering from known cameras.

### Gaps
- No licence-clean 2026 benchmark of these solvers on AI-generated clips was found.

---

## 5. Compositing and colour

### Takeaway
Composite inside the three.js pipeline or Blender's compositor, grade with OCIO/LUT, finish in ffmpeg. Buy Resolve Studio only if a person will grade; it is the one finishing app with a vendor-made Claude connection.

### Cited findings

| Tool | Price / licence | Agent access | Catch |
| --- | --- | --- | --- |
| **DaVinci Resolve Studio 21** | $295 one-time [P] [Blackmagic](https://www.blackmagicdesign.com/products/davinciresolve/studio) | Native MCP server since 21.1 (2026-09-08): Claude, Claude Code, Codex. Studio only. Python and Lua API [3P] [CineD](https://www.cined.com/davinci-resolve-21-1-released-ai-assistant-integration-via-mcp-individual-hdr-trims-and-python-scripting-moves-to-studio/) | Linux build exists (Rocky 8.6); whether the native MCP works on Linux is unconfirmed. H.264/H.265 on Linux needs Studio and NVIDIA; no native AAC [S] |
| DaVinci Resolve free | $0 | Python scripting removed in 21.1 [3P] same | On Linux: no H.264/H.265. Fine for a human using ProRes/DNxHR/EXR |
| [davinci-resolve-mcp](https://github.com/samuelgursky/davinci-resolve-mcp) v11.1.0, 2026-12-15 | MIT, 4,788 stars [P] | MCP | Studio needed; Linux listed as supported [S] |
| **Blender compositor** | GPL, free | CLI + Python | Best free node compositor an agent can run headless |
| [OpenColorIO](https://github.com/AcademySoftwareFoundation/OpenColorIO) 2.6.0, 2026-10-01 | BSD-3 [P] | CLI (`ociobakelut`), Python, C++ | A standard, not a look. Use it to bake one LUT used everywhere |
| [Natron](https://github.com/NatronGitHub/Natron) | GPL-2.0 | Python, CLI renderer | Last stable release 2.5.0 is from 2022-11; weekly builds exist (2026-12-01) [P]. Riskier than Blender |
| Nuke Non-commercial | Free [P] [Foundry](https://www.foundry.com/products/nuke-family/non-commercial) | Limited Python | Not allowed for a commercial promo; HD cap; encrypted project files |
| Nuke Indie | about $499/year, under $100k revenue, about 4K cap [S] [shade.inc](https://shade.inc/blog/foundry-nuke-pricing) | Reduced Python | Overkill; full Nuke is about $3,839/year [S] |
| three.js `Lut3DNode`, AgX | MIT | Code | Simplest path: grade inside the render |
| [spektrafilm](https://github.com/andreavolpato/spektrafilm) 0.3.3, 2026-06 | GPL-3.0, 2,652 stars [P] | Python | Physical film emulation. Use lightly: style guide bans grain. GPL affects the software, not the pictures [INF] |
| [OpenDRT](https://github.com/jedypod/open-display-transform) 1.1.0, 2026-01 | GPL-3.0 [P] | Resolve/Nuke/OCIO-type transforms | Good display transform for saturated brand gradient; needs testing |

### Inferences
- Brand colours (#ff9a56, #ff5fa2, #8b6cff) and real page screenshots must not be pushed through a filmic curve. Composite pages after tone mapping, or invert the display transform for them, or the site will look washed out.

---

## 6. Upscaling, interpolation, restoration

### Takeaway
We render our own layers at final size, so only plates need this. SeedVR2 on fal is cheap, Apache-licensed and called by API. Topaz is the fallback if plates need more invented detail.

### Cited findings

| Tool | Status and licence | Price for 90 s at 1080p | Note |
| --- | --- | --- | --- |
| **[SeedVR2](https://huggingface.co/ByteDance-Seed/SeedVR2-7B)** 3B/7B | Apache-2.0 weights [P]. [ComfyUI node](https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler) Apache-2.0, active | $0.001 per megapixel-frame on [fal](https://fal.ai/models/fal-ai/seedvr/upscale/video) [P]: 2,160 x 2.07 MP = about **$4.50** | Self-hosting is VRAM hungry |
| **[FlashVSR](https://github.com/OpenImagingLab/FlashVSR)** v1.1 | Apache-2.0 [P]; weights updated 2026-10 | $0.0005 per megapixel-frame on [fal](https://fal.ai/models/fal-ai/flashvsr/upscale/video) [P]: about **$2.25** | Faster; some flicker reported [S] |
| Topaz via fal | Commercial | $0.02 per second up to 1080p [P] [fal](https://fal.ai/models/fal-ai/topaz/upscale/video): about **$1.80** | Cheapest listed. Confirm which model that rate buys |
| Topaz first-party API | Starlight 2.7, Astra 2 and others; about 26 output frames per credit at 1080p for generative models [P] [pricing](https://developer.topazlabs.com/getting-started/model-pricing/video-models.md) | about 83 credits; credit price not checked | HTTP API; documented for agents |
| Topaz desktop | Studio $499/year; web video from $29/month [P] [pricing](https://www.topazlabs.com/pricing) | n/a | macOS and Windows only. Non-Pro plans limited to organisations **under $1M revenue** [P] |
| [Practical-RIFE](https://github.com/hzwer/Practical-RIFE) | MIT, code pushed 2026-08; recommended model 4.25 (2024-09) [P] | free | Only to slow a plate or fix a frame-rate mismatch |
| [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) | BSD-3; last release 2022 [P] | free | Frame by frame, flickers on video; stills only |
| [video2x](https://github.com/k4yt3x/video2x), [REAL Video Enhancer](https://github.com/TNTwise/REAL-Video-Enhancer) | AGPL-3.0 [P] | free | GPU wrappers; unnecessary |
| [FILM](https://github.com/google-research/frame-interpolation) | Archived [P] | free | Reject |
| RelayVSR, RecaVSR, FlashVSR+ (autumn 2026 papers) | Weights and licences not confirmed | n/a | Watch |

### Inferences
- Never upscale or interpolate a layer with web pages, words or the runner's face: these models invent detail, which breaks the "every page is real" rule. Do not interpolate the master; we render true 24 fps.

---

## 7. Photosensitive flash and quality checks

### Takeaway
Replace PEAT with `seizurecheck` in the render loop, cross-check with EA IRIS, and buy one HardingTest certificate for the final master. Expect false alarms from our fast camera.

### Cited findings
- **PEAT is the wrong tool here.** Trace Center: use "to assess material commercially produced for television broadcast, film, home entertainment, or gaming industries is prohibited." Version 1.6 dates from 2017, is Windows only and reads AVI. [P] [trace.umd.edu/peat](https://trace.umd.edu/peat/) Whether a web promo counts as "film" is arguable; avoid the question.
- **[seizurecheck](https://github.com/martinfrancois/seizurecheck)** v0.2.1 (2026-12-11), Apache-2.0: Linux CLI, reads MP4/MOV/MKV, judges six rule sets (WCAG 2.3.1, Trace 2024, ISO 9241-391, ITU-R BT.1702-3, Ofcom, NHK/JBA), gives time ranges and an exit code. [P] Catches: brand new with **0 stars**, no independent validation found; "camera pans and scrolling credits can fail a rule set"; it does **not** check flashes on an object moving across the picture, which is exactly what our waking page tiles are. [P] [limits](https://github.com/martinfrancois/seizurecheck/blob/main/docs/what-a-pass-does-not-cover.md)
- **[EA IRIS](https://github.com/electronicarts/IRIS)**: BSD-3, C++, 247 stars, last tagged release 1.1.0 (2024), pushed 2026-12-02. "Not intended to guarantee, certify or otherwise validate" compliance. [P] Python port: [iris-pse-detection](https://github.com/tokoroten/iris-pse-detection) 1.2.0, MIT, 3 stars. [P]
- **[HardingTest.com](https://hardingtest.com/)**: upload, automatic result in about 5 minutes from **£30**, second listed tier £45, excluding UK VAT; gives a pass or fail certificate. [P] Desktop HardingFPA price is not published.
- FFmpeg's `photosensitivity` filter **reduces** flashes; it does not test for them. [P] [docs](https://ffmpeg.org/ffmpeg-filters.html) Do not run it on the master as a fix: change the lighting instead.
- Apple [VideoFlashingReduction](https://github.com/apple-aiml-research/VideoFlashingReduction): MIT, sample algorithm, Linux use not confirmed.
- A 2025 peer-reviewed study compared such tools, and released test clips we can use to check whichever tool we pick. [S for the paper] [PMC12249941](https://pmc.ncbi.nlm.nih.gov/articles/PMC12249941/), [test clips, BSD-3](https://github.com/traceRERC/pse-test-media)
- **[VMAF](https://github.com/Netflix/vmaf)** 3.2.1 (2026-09-14) compares the encode with the master; it includes **CAMBI**, a no-reference banding score where about 5 is "slightly annoying" and 24 is the maximum. [P] [CAMBI doc](https://github.com/Netflix/vmaf/blob/master/resource/doc/cambi.md) Essential for a near-black stage. Licence: BSD-2-Clause-Patent. [P]
- [SSIMULACRA 2](https://github.com/cloudinary/ssimulacra2): BSD-3, for stills.

### Inferences
- Run the flash check on the 30 s loop and each teaser as well; loops repeat the seam. Keep the "wake over 6 frames" rule and also log, from the renderer, the share of screen area that brightens in any 1-second window. That covers the moving-object gap in seizurecheck.
- VMAF measures compression loss, not beauty. Do not use it to judge upscalers.

---

## Rejected

| Tool | Reason |
| --- | --- |
| World Labs Marble and its API | Closes 2027-01-08; no new accounts or credit |
| PEAT | Licence bars commercial film use; Windows/AVI only |
| Lyra 2.0, Apple SHARP, VGGT-Omega, MatAnyone 1/2, Pi4, DA3 Giant/Nested, original VGGT-1B | Non-commercial or research-only weights |
| HY-World 2.0 and family | Outputs may not be used or displayed in EU, UK or South Korea |
| GLOMAP as a separate tool, FILM, realism-effects, Theatre.js | Archived or stalled |
| Nuke Non-commercial | Licence and limits |
| Natron | No stable release since 2022 |
| Godot | No gain for an existing three.js scene |
| Unreal Engine as the main renderer | Licence is now fine and quality is proven, but it means re-importing 1,189 pages and the runner, a 15 to 113 minute cold start, and no live page code. Reconsider if the film becomes a photoreal world |
| Topaz desktop | No Linux; API does the job |

## Open questions

1. What does Atlas really charge for `atlasGenerate` and `atlasChisel`, and does free API credit count as paid access? Needs an account.
2. Does Atlas hold up on a fast 10-second sprint down a long corridor? Test: foundry act, 280 frames, about $2.30 at the reported price.
3. Seconds per frame on a 4090 for our scene with 32 to 64 sub-frames. Unmeasured.
4. Does three.js WebGPU run headless on RunPod 4090 with today's driver? Reported on A40 and T4 only.
5. Does Resolve's native MCP work on Linux?
6. Exact Unreal 5.9 EULA wording on linear products (Epic's page blocked us).
7. Is seizurecheck accurate? Run it and IRIS over the Trace test clips first.
8. Will Atlas terms or prices change under AMD? Save all outputs locally at once.
