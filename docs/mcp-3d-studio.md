# three.ws 3D Studio — MCP server

Turn text or an image into an interactive, **animation-ready** 3D model — and rig,
animate, pose, edit, retexture, and analyze it — directly from Claude, Cursor,
watsonx Orchestrate, or any MCP client. A focused companion to the main three.ws
MCP server, registered separately as **`io.github.nirholas/threews-3d-studio`**.

- **Endpoint:** `https://three.ws/api/mcp-3d`
- **Transport:** Streamable HTTP (MCP `2025-06-18`, JSON-RPC 2.0)
- **Auth:** OAuth 2.1 (same three.ws authorization server as `/api/mcp`) or x402. The server is its own OAuth resource, `https://three.ws/api/mcp-3d`, described at `https://three.ws/.well-known/oauth-protected-resource/api/mcp-3d`, so stock MCP SDK connectors can sign in; tokens minted for `/api/mcp` are accepted here too
- **Unified endpoint:** the same tools are also served through the combined server at `https://three.ws/mcp` (`/api/mcp/all`), for clients that want one connection.
- **Backends:** image→3D on the self-hosted GCP reconstruction worker when configured, else Microsoft TRELLIS on Replicate; text→image on the free lanes first (FLUX on NVIDIA NIM, Vertex Gemini Flash Image) with Replicate FLUX as the paid backstop; Meshy / Tripo / Rodin / Stability native geometry (BYOK); Make-It-Animatable auto-rig (self-hosted GPU worker); IBM Granite (watsonx.ai) for prompt direction + material generation

## The pipeline

The tools compose into one flow — each step's output feeds the next:

```
direct_prompt ─▶ text_to_3d ─┐
                image_to_3d ─┴▶ generation_status ─▶ auto_rig_model ─▶ apply_animation
                                                                   └─▶ pose_model
mesh ops: remesh_model · stylize_model · segment_model · retexture_model · retexture_region · generate_tileable_texture · generate_material · build_material_graph
analyze:  inspect_model · optimize_model        preview:  preview_3d · render_model_video
```

> "Optimize this idea, generate it, rig it, and make it wave." → `direct_prompt`
> → `text_to_3d` → poll `generation_status` → `auto_rig_model` → poll →
> `apply_animation(animation: "wave")`.

## Tools

### Generate

| Tool                                                                      | What it does                                                                                                                                                    |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text_to_3d(prompt, aspect_ratio?, tier?, path?, backend?)`               | Text → reference image → reconstructed GLB. Returns a `job_id` + the intermediate preview image.                                                                |
| `image_to_3d(image_url \| image_urls[], prompt?, tier?, path?, backend?)` | Reconstruct a GLB from 1–4 reference views (multi-view removes back-of-object hallucination). Returns a `job_id`.                                               |
| `generation_status(job_id)`                                               | Poll any job. When done, returns the GLB URL **and** an inline `<model-viewer>` artifact. Provider-aware: routes geometry/self-host jobs to the right upstream. |
| `cad_generate(prompt?, image_urls?, form?, parent_id?, values?)`          | Description or 1 to 4 photos → **parametric CAD** (one solid part, or an object of colored pieces): a build123d program the OpenCascade kernel has accepted, saved with STEP, STL, GLB (true scale) and an SVG drawing, plus a `/cad/:id` page with dimension sliders. Synchronous, usually 20-90 s. For brackets, enclosures, gears and other functional parts. See [CAD Forge](./cad-forge.md). |
| `cad_rebuild(id, values? \| code?)`                                       | Rebuild a CAD Forge design at new parameter values (e.g. `{"WIDTH": 120}`) on the kernel, exact and cached per value set, or build the program after you edited it. No model involved. |
| `scene_forge_generate(prompt, parent_id?)` | Sentence → **interactive three-live scene**: a model writes a Three.js scene script, Google's three-live compiler checks layout, framing, grounding, collisions, lighting and XR accessibility (TL100-TL606), diagnostics go back for repair, and the scene is saved with GLB, USDZ, a contact sheet, the script, a `/scene-forge/:id` page and a play link with View in AR. 30-120 s. See [Scene Forge](./scene-forge.md). |
| `scene_forge_compile(code, parent_id?, prompt?)` | Compile and save a scene script you wrote or edited, no model involved. A rejected script returns `ok:false` with line-level diagnostics. |
| `three_live_validate`, `three_live_render`, `three_live_convert`, `three_live_sim`, `three_live_link` | Google's three-live tools with their own names and result shapes, run in our sandboxed worker: lint a script, render a contact sheet / view / turntable / reference overlay, export GLB or USDZ (returned as a URL), simulate 60 Hz physics and behaviour graphs with timed actions, or make a stateless play link and QR code. Scripts arrive as `code`, texture packs as `texturePack` or `texturePackUrl`. |
| `three_live_gym_reset`, `three_live_gym_step`, `three_live_gym_close` | Closed-loop gym episodes on a scene (or a saved `sceneId`): observation, reward, events and done per step, deterministic at 60 Hz, sessions kept in the database so they survive between calls. |
| `three_live_from_image(image, prompt?, maxRepairs?, visualTurns?)` | Reconstruct a scene script from a photo, sketch or mockup with a vision model, compiler repair and up to 3 visual critique passes. |
| `three_live_bake_textures(code, only?, force?)` | Generate the AI textures a script asks for (`userData.xr.material.prompt`) into a stored texture pack; returns `texturePackUrl` for the other tools. |

### Rig, animate & pose

| Tool                                                     | What it does                                                                                                                         |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `auto_rig_model(glb_url)`                                | Add a Mixamo-named humanoid skeleton, per-vertex skin weights, and ARKit expression blendshapes to a static GLB (Make-It-Animatable). Returns a `job_id`; poll for the rigged GLB. |
| `list_animations(category?)`                             | The curated, retargetable animation-clip catalogue (names, categories, loop flags).                                                  |
| `animation_signature(clip, slot?)`                       | A clip's measured motion: energy, tempo, leading region, loop seam, travel. Pass `slot` for an ok/warn fit verdict against a runtime slot. |
| `find_similar_animations(clip, limit?)`                  | The library ranked by measured-motion distance from a reference clip: "more like this" for animations.                              |
| `apply_animation(model_url, animation \| animations, format?, speed?)` | Retarget a preset clip onto a rigged GLB and return the retargeted `AnimationClip` JSON (or a baked animated GLB). Pass `animations: ["idle", "walk", "wave"]` (up to 8) to retarget several presets in one call; `format: "glb"` bakes them all into one GLB, priced per clip. |
| `text_to_animation(prompt, model_url?, duration_seconds?, format?, speed?)` | Generate a brand-new motion from a prompt ("waving confidently", "a slow tai-chi sweep") with a motion-diffusion model, then retarget it onto a rigged humanoid GLB with the same engine `apply_animation` uses. |
| `pose_model(prompt)`                                     | Map a pose description to a deterministic seed + full Euler joint-rotation map from the in-repo preset library. Deterministic: the same prompt always returns the same seed. Priced at $0.01 (see the table below). |

### Edit & process the mesh

| Tool                                                                | What it does                                                                                         |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `remesh_model(mesh_url, operation?, target_faces?, output_format?)` | Repair, simplify (quadric decimation), or convert format (incl. FBX with skeleton for Unity/Unreal). Reads GLB/GLTF/OBJ/STL/PLY/OFF/DAE and binary FBX 7.1+. |
| `stylize_model(mesh_url, style?, resolution?, output_format?)`      | One-pass geometric restyle: `voxel`, `brick` (LEGO-like), `voronoi` lattice, `lowpoly`. Reads GLB/GLTF/OBJ/STL/PLY/OFF/DAE; convert an FBX with `remesh_model` first. |
| `segment_model(mesh_url, method?, max_parts?, …)`                   | Split into named, separable parts (each a node) + a parts manifest. Reads GLB/GLTF/OBJ/STL/PLY/OFF/DAE; convert an FBX with `remesh_model` first. |
| `retexture_model(mesh_url, prompt, num_views?, texture_size?)`      | Paint a fresh texture from a prompt (SDXL + ControlNet depth, multi-view back-projection). The start reply states the wait measured from recent jobs (`measured_wait`), or that none has been timed yet. `generation_status` checks the finished GLB against the source (every triangle and the rig kept, requested power-of-two sRGB atlas) and reports a failing result as failed, with the source unchanged. |
| `retexture_region(mesh_url, mask_url, prompt?, color?, …)`          | Magic-brush: repaint only a masked UV region, feathering the seam. Checked like `retexture_model`, and stricter: every vertex and UV must come back unchanged. |
| `generate_tileable_texture(prompt, size?, axes?, seed?, material_class?)` | A square texture that repeats with no visible seam (floor, wall, terrain, trim), with a matching normal map, a 2x2 preview and the measured seam ratio. SDXL runs with every convolution wrapped around the edges, so the tile is periodic by construction. Poll `generation_status`. |
| `generate_material(description, name?)`                             | IBM Granite → a glTF 2.0 PBR material (base color, metallic, roughness, emissive).                   |
| `build_material_graph(prompt, base_graph?)` | A procedural real-time material as a validated node graph (noise, triplanar noise, math, colours, UV, time) wired into base color, emissive, roughness, metalness and opacity. It compiles to a three.js `MeshStandardNodeMaterial` and opens in [Scene Studio's Nodes tab](./scene-studio.md#nodes-tab-tsl-material-graph) (Library > Paste JSON). Works with Grok (xAI structured output) and falls back to a free model; an invalid graph gets one repair round, then the call fails with the validation errors. Pass `base_graph` to edit a graph instead of starting fresh. Returns `{ graph, provider, model, repaired, editor_url }`. |
| `remove_background(image_url, model?)` | Strip the background from a photo or illustration, returning a transparent PNG: a clean input for `image_to_3d`. |

### Assist, analyze & preview

| Tool                          | What it does                                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `direct_prompt(idea, style?)` | IBM Granite rewrites a vague/multi-subject idea into one optimized single-subject `text_to_3d` prompt + structured directives. |
| `inspect_model(url)`          | Structural stats: meshes, triangles, materials, textures, animations, extensions.                                              |
| `optimize_model(url)`         | Actionable size/perf suggestions: Draco/Meshopt, KTX2, triangle budget.                                                        |
| `preview_3d(glb_url, …)`      | Render any public GLB as an interactive `<model-viewer>` artifact (orbit, AR, auto-rotate).                                    |
| `render_model_video(glb_url, move?, seconds?, engine?)` | A short video of any public GLB. `engine: "grok"` (signed-in account or API key) sends a server render as the first frame to Grok Imagine Video and returns a job with a `poll_url`; the finished answer carries `clip_url` (MP4) and `page_url` ([Hero clips](./hero-clips.md)). `engine: "own"` (the default), and Grok whenever it is unavailable here, returns the server's animated PNG turntable (an image sequence, not an MP4, up to 48 frames) plus six angle stills. MP4 encoding of three.ws's own renders happens in the browser: the Video node in [Forge Workflows](./forge-workflows.md#video). Moves: `turntable`, `orbit_rise`, `push_in`, `reveal`. Free. |
| `list_workflows(limit?)`, `run_workflow(workflow_id, inputs?)`, `workflow_run_status(run_id)` | Run a Forge workflow the account saved at /forge/workflows, headless: the whole chain in one call, then poll until it is done. Steps count against the account's own allowance exactly as on the page; the tools themselves are free. Signed-in account or API key (`run_workflow` needs `avatars:write`). See [Run from MCP](./forge-workflows.md#run-from-mcp). |
| `export_ar(glb_url, title?, kind?)` | Read-only: turn any public GLB into the device-aware AR link set (`arLaunchUrl`, `sceneViewerUrl`, `viewerUrl`, plus `irlUrl` when `kind: "avatar"`) and a [Spatial MCP](./spatial-mcp.md) artifact. Free. See [AR & WebXR](./ar.md#one-tap-ar-for-any-glb--get-apiar--export_ar). |
| `getting_started(section?)` | Free, no credentials: an overview of every tool, how to get access, and the useful links. Call it first to orient. |
| `save_avatar(glb_url, name, visibility?, source_prompt?, tags?)` | Copy a generated GLB into three.ws storage (so it survives the provider URL expiring) and register it as a named avatar you own. Free. |
| `capture_scene(video_url, mode?, fps?, …)` | Reconstruct a real space from a video walkaround into an explorable 3D point cloud (LingBot-Map streaming reconstructor, drift-corrected across the clip). |
| `grade_sim_readiness(glb_url, hash?)` | Free: can this GLB be dropped into a physics simulator (MuJoCo, Isaac, Bullet, a game engine) and behave? Returns `simulation_ready`, `needs_scale`, `needs_repair`, or `unusable`, plus the measurements behind the verdict. |
| `export_openusd(creation_id \| glb_url, job?, wait_seconds?)` | Free: a Forge model or public GLB as a validated OpenUSD package for NVIDIA Omniverse and Isaac Sim, with CoACD collision hulls, mass from volume times class density, semantic labels and UsdSkel for rigged avatars. Waits up to `wait_seconds`, otherwise returns a `job` to poll. See [OpenUSD export](openusd-export.md). |
| `inspect_openusd(url)` | Free, read-only: the up axis, meters per unit, size in meters, prim counts, layers, variant sets and reference and payload arcs of a public `.usd`, `.usda`, `.usdc` or `.usdz` file, computed by the reference OpenUSD library. See [OpenUSD in the browser](openusd-in-the-browser.md). |
| `list_workspaces()`, `search_workspace_assets(workspace_id, q?, class?, license?, min_polycount?, max_polycount?)`, `get_workspace_asset(workspace_id, asset_id, version?)` | Free, read-only: the team asset workspaces you belong to, search of a library by words and meaning with class, license and polycount filters, and one asset with its versions, download link, license and lineage. See [asset-store.md](./asset-store.md). |
| `anchor_provenance(glb_url, creator?, prompt?, …)` | Issue a signed content credential for a generated GLB and anchor its hash on Solana, so anyone can later check authenticity for free. |
| `verify_provenance(glb_url, hash?)` | Free: recompute the model’s content hash, check the signed credential and its on-chain anchor, and answer `verified`, `tampered`, or `unknown`. |
| `read_resource(uri?, format?)` | Free: read a live `three://` resource (`three://me`, `three://agents`, `three://agents/<id>`, `three://models`, `three://assets/<id>`) for clients that render tools but not MCP resources. Omit `uri` to list what you can read. |
| `validate_spatial_response(artifact)` | Free: check a structured-content payload against the open [Spatial MCP](./spatial-mcp.md) artifact shape before you ship it. |
| `x402_preflight(origin, network?)` | Read-only, free: fetch an x402 seller's signed payability attestation from `<origin>/.well-known/x402-preflight`, verify its ed25519 signature, expiry, and subject, and answer whether that seller can actually settle before you pay it. An attestation that does not verify is reported as unverified, never as health. Spec: [`specs/x402-preflight.md`](../specs/x402-preflight.md). |

Generation, rigging, and most mesh ops are **asynchronous**: the tool returns a
`job_id` immediately, then you poll `generation_status` (reconstruction is
typically 30–90s; rigging 30–90s; texture jobs 2–5 min). When a job finishes,
`generation_status` returns a `text/html` resource — display it as an inline 3D
artifact.

## Embodied on-chain identity

Every persona minted with `create_agent_persona` (see the
[free studio's embodiment tools](./mcp-studio.md#embodiment--a-living-agent-body)
— the persona lifecycle is shared, only the identity layer below is paid-track)
carries a real, deterministic Solana wallet: the **avatar IS the wallet**. The
same `persona_id` always re-derives the same address — no private key is ever
stored anywhere, and none is ever returned in a tool response or written to a
log (see [`api/_lib/persona-wallet.js`](../api/_lib/persona-wallet.js) for the
derivation scheme).

| Tool                                              | What it does                                                                                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `persona_identity(persona_id, network?)`           | Read-only: wallet address, live SOL/USDC balance, ERC-8004-style reputation, token holdings, a resolved SNS nameplate, and the visual tiers below.    |
| `persona_payment_preview(persona_id, to, usdc, session_id?, network?)` | Read-only: the paying wallet and its live USDC balance, the recipient, the balance afterwards, session spend against the cap, and every rule that would refuse the transfer (`would_execute` plus `blockers`). Moves nothing; show it, get a yes, then call `persona_tip` or `persona_send`. |
| `persona_tip(persona_id, to, usdc, session_id?, memo?, network?, confirm?)`  | Send a small USDC tip from the persona's own wallet. Real, irreversible on-chain settlement.                                       |
| `persona_send(persona_id, to, usdc, session_id?, memo?, network?, confirm?)` | The general-purpose USDC send from the persona's own wallet. Same guardrails as `persona_tip`.                                     |

**Guardrails** (env-tunable — `PERSONA_MAX_TIP_USDC`, `PERSONA_MAX_SESSION_USDC`, `PERSONA_CONFIRM_ABOVE_USDC`):

- **Per-call cap** — $1 USDC by default. An amount over the cap is rejected
  with `over_call_cap` before any signature is built.
- **Per-session cap** — $5 USDC cumulative by default, tracked durably
  (Postgres in production, a local JSON ledger in dev) against the caller's
  `session_id` (or a persona+UTC-day bucket when omitted).
- **Confirmation threshold** — $0.25 USDC by default. Above it, the call must
  carry `confirm: true` or it returns `confirmation_required`.
- **Owner only.** A persona created by a signed-in three.ws account moves funds
  only for that account: any other caller gets `not_owner`, because the
  `persona_id` travels in every shared embodiment URL. A persona minted with no
  account keeps the `persona_id`-as-capability model it was created under.

Settlement rides the same MEV-aware execution engine every other outbound
transfer on the platform uses — no mocked transfer, ever. USDC is the only
settlement asset; any other mint is out of scope for these tools.

**Visual binding.** `persona_identity`'s response (and the live
`GET /api/mcp3d/persona-identity?id=…` feed the embodiment embed polls when
opened with `?wallet=1`) includes a `visual` block —
`reputation_tier`, `holdings_tier`, `muted`, `verified_name` — that the shared
`EmbodimentStage` (`apps-sdk/embodiment/chain-visuals.js`) maps onto the body:
an aura ring colored + intensity-scaled by reputation tier, a cosmetic badge
for the holdings tier, a dimmed "muted" look under a low/zero balance, and a
nameplate for a verified `.sol` name. Every tier — including unranked / none /
unmuted — has a designed mapping, so a fresh, unfunded persona still renders a
real (not blank) identity.

**Identity card.** `persona_identity` also returns an `identity_card` block
(`api/_lib/persona-identity-card.js`) — a pure, verifiable projection of the
same data, in the same spirit as `agent_hire`'s provenance block
(`mcp-server/src/lib/agent-commerce.js#buildProvenance`): wallet, balance,
reputation tier, holdings tier, verified name, muted flag, and a fetch
timestamp.

## Quality tiers & generation paths

`text_to_3d` / `image_to_3d` take three optional axes (see
[`api/_lib/forge-tiers.js`](../api/_lib/forge-tiers.js)):

- **`tier`**: `draft` (~12k poly, fast), `standard` (~30k, default), `high`
  (~200k + PBR, slower). Honoured by poly-aware engines; on the default image
  engine it's recorded as provenance.
- **`path`**: `image` (reference-image reconstruction, the platform-keyed
  default) or `geometry` (native text/image→mesh, cleaner topology, BYOK).
- **`backend`**: a three.ws engine name; `auto` (the default) picks the best
  engine for the path. Responses report the engine under the same branded
  name. Legacy vendor ids are still accepted as hidden aliases, and an engine
  that does not serve the chosen path is ignored.

| Engine               | Runs on   | Path(s)         | Key      | Notes                                         |
| -------------------- | --------- | --------------- | -------- | --------------------------------------------- |
| `three-image`        | platform  | image           | platform | The default. No poly target.                  |
| `three-geometry`     | Meshy     | geometry, image | **BYOK** | Native text→geometry, quad topology.          |
| `three-geometry-pro` | Tripo     | geometry, image | **BYOK** | Cleanest quad topology.                       |
| `three-sculpt`       | Rodin     | geometry, image | **BYOK** | High-poly detail.                             |
| `three-instant`      | Stability | image           | **BYOK** | Fast single-image.                            |
| `three-detail`       | Hunyuan3D | image           | platform | Poly-aware; runs on the self-hosted Hunyuan3D GCP worker (`GCP_HUNYUAN3D_URL` + `GCP_RECONSTRUCTION_KEY`). |
| `three-sketch`       | TripoSG   | sketch          | platform | Sketch→mesh.                                  |

The image path on this server always reconstructs on the platform provider: the
self-hosted GCP reconstruction worker when `GCP_RECONSTRUCTION_KEY` and
`GCP_RECONSTRUCTION_URL` are set, otherwise TRELLIS on Replicate. The free-lane
walk of `/api/forge` (self-host TRELLIS and Hunyuan3D, the HuggingFace Spaces
lane, NVIDIA NIM, with failover between them) is not wired into this server, so
the HuggingFace engine is deliberately not selectable here. Free text→3D over
MCP is the `forge_free` tool on the [free 3D Studio](./mcp-studio.md)
(`/api/mcp-studio`).

**BYOK note:** the geometry backends (Meshy/Tripo) have no platform key. Supply
your own via the `x-forge-provider-key` request header (or a key stored on your
three.ws account). Without one, the geometry path returns a designed `needs_key`
result and the **image path still works without a provider key**. The job handle for a geometry
job is an opaque forge token; `generation_status` decodes it and re-resolves the
key per poll. A key that cannot be a real key is refused with an `invalid_key`
result before any provider call, and a provider failure on your account (out of
credits, throttled, unreachable, content refused) comes back as its own error
instead of running on a platform engine. See
[Bring your own provider key](./forge.md#bring-your-own-provider-key).

## Access & pricing

Discovery is free: a discovery-only batch (`initialize`, `tools/list`, `ping`)
and the public `getting_started` tool answer with no credentials, so any x402
agent, registry validator, or crawler can read the catalog before deciding to
pay.

```bash
curl -s https://three.ws/api/mcp-3d \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

One deliberate exception: an **MCP protocol client** still gets `401` on
discovery. A request carrying `mcp-protocol-version`, `mcp-session-id`, or an
`Accept` of `text/event-stream` (the MCP TS SDK, the Inspector, the claude.ai
connector) is answered with a `WWW-Authenticate` challenge instead, because the
MCP authorization spec (RFC 9728) requires a 401 for the client to find the
protected-resource metadata and start the OAuth flow. That branch is
`isMcpProtocolClient` in [`api/_mcp/auth.js`](../api/_mcp/auth.js). So adding the
connector and signing in works; a plain `curl` that sets the SSE accept header
sees a challenge rather than the catalog, and should drop that header to browse.

For tool calls there are two lanes:

- **OAuth (three.ws account)** — operator-funded. Sign in once and every studio
  tool runs at no per-call charge, bounded by rate limits.
- **x402 (pay per call, no account)** — send a USDC payment (Base or Solana
  mainnet) with the request. The 402 challenge quotes the exact price of the
  tools you're calling; batches are priced as the sum of their calls. Same
  numbers as `POST /api/x402/forge`, single source: `api/_mcp3d/pricing.js`.

| Tool                                       | Price (USDC)                              |
| ------------------------------------------ | ----------------------------------------- |
| `text_to_3d` / `image_to_3d`               | by tier — $0.05 draft / $0.15 standard / $0.50 high |
| `auto_rig_model`, `retexture_model`, `retexture_region` | $0.05                       |
| `generate_tileable_texture`                             | $0.03                       |
| `stylize_model`, `remesh_model`, `segment_model`         | $0.02                       |
| `capture_scene`, `anchor_provenance`                    | $0.05                                     |
| `product_shot`                                          | $0.08                                     |
| `cad_generate`                                          | $0.05                                     |
| `cad_rebuild`                                           | $0.01                                     |
| `scene_forge_generate`, `three_live_from_image`, `three_live_bake_textures` | $0.05 |
| `scene_forge_compile`, `three_live_render`, `three_live_convert`, `three_live_sim`, `three_live_gym_reset` | $0.01 |
| `remove_background`, `pose_model`, `apply_animation` (per clip), `direct_prompt`, `generate_material` | $0.01 |
| `build_material_graph` | $0.04 |
| `generation_status`, `preview_3d`, `render_model_video`, `list_animations`, `animation_signature`, `find_similar_animations`, `text_to_animation`, `inspect_model`, `optimize_model`, `save_avatar`, `export_ar`, `verify_provenance`, `grade_sim_readiness`, `export_openusd`, `inspect_openusd`, `x402_preflight`, the persona tools (including `persona_payment_preview`), `read_resource`, `validate_spatial_response`, `getting_started`, `three_live_validate`, `three_live_link`, `three_live_gym_step`, `three_live_gym_close`, `list_workflows`, `run_workflow`, `workflow_run_status` | free |

Payment settles only after the work succeeds — a wholesale failure costs
nothing, and the same signed payment cannot be replayed.

"Free" in the last row means no per-call price. With no credentials at all,
three tools answer free: `getting_started`, `generation_status` (poll the job
you paid for) and `list_animations` (the clip names `apply_animation` takes).
The other free tools need a three.ws account (OAuth) or, for an x402 caller
with no account, the flat minimum of $0.001 per request.

### Discovery and Coinbase Wallet MCP

An unpaid `tools/call` of one priced tool gets a 402 whose x402 `bazaar`
extension describes that tool as an MCP resource: `type: "mcp"`, the
`toolName`, the tool's own `inputSchema` from the catalog, a static example
and an example result (`api/_mcp3d/tool-discovery.js`). Bazaar catalogs key MCP
rows on the resource plus the tool name, so a paid `text_to_3d` call is
indexed as `text_to_3d`. The GET challenge, batches and unknown tool names keep
the endpoint-level entry that describes a JSON-RPC `tools/call`. Examples are
fixed text, never the caller's own arguments.

Every priced tool is payable in USDC on Solana (first accept) and with `exact`
on Base (`eip155:8453`, Base USDC, EIP-3009 domain `USD Coin` version `2`),
which is the scheme Coinbase Wallet MCP tries first. The tools three.ws lists
for Coinbase Wallet MCP, with prices and the plugin draft, are in
[docs/partners/coinbase-wallet-mcp-plugin/](./partners/coinbase-wallet-mcp-plugin/listing.md);
the list itself is `api/_mcp3d/wallet-mcp-listing.js`.

Check it:

```bash
# Each listed tool's live 402 (MCP entry, exact on Base, Solana first) and the free tools
node scripts/verify-x402-discovery.mjs --base=https://three.ws
# Coinbase CDP's own readiness check of the endpoint (public, no key needed)
npm run x402:cdp-validate
```

## IBM Granite tools

`direct_prompt` and `generate_material` call IBM Granite foundation models via
watsonx.ai. They're **operator-funded**: set `WATSONX_API_KEY` and
`WATSONX_PROJECT_ID` on the server and end users pay nothing extra for them — no
IBM Cloud account required on the caller side. If watsonx isn't configured, both
return a clear "not configured" error rather than failing mid-call.

## Use on claude.ai / watsonx Orchestrate

Add the connector with URL `https://three.ws/api/mcp-3d` and complete the OAuth
flow (or connect it from the watsonx Orchestrate MCP catalog). Then:

> "Make a 3D model of a low-poly red fox sitting upright, rig it, and make it idle."

The assistant calls `text_to_3d`, polls `generation_status`, renders the result
as a live orbitable artifact, then `auto_rig_model` → `apply_animation(animation:
"idle")` for a moving character.

## Configuration

| Env                                                 | Purpose                                                                               | Default                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------- |
| `REPLICATE_API_TOKEN`                               | Replicate lane for reconstruction, rigging, remesh, retexture, and the paid text→image backstop. Required for any mode with no GCP worker configured. | unset |
| `REPLICATE_RECONSTRUCT_MODEL`                       | image→3D model.                                                                       | `firtoz/trellis`                 |
| `REPLICATE_TXT2IMG_MODEL`                           | Replicate text→image model for `text_to_3d`, used only after the free lanes (`NVIDIA_API_KEY` for NIM FLUX, `GOOGLE_CLOUD_PROJECT` for Vertex Gemini Flash Image). | `black-forest-labs/flux-schnell` |
| `REPLICATE_RERIG_MODEL`                             | Replicate auto-rig model, used when no GCP rig worker is configured. Without either, `auto_rig_model` reports "not configured". | unset |
| `GCP_RECONSTRUCTION_KEY` + per-mode worker URLs     | Self-hosted GCP workers, preferred over Replicate for every mode whose URL is set: `GCP_RECONSTRUCTION_URL` (reconstruct), `GCP_UNIRIG_URL` (rig), `GCP_REMESH_URL`, `GCP_STYLIZE_URL`, `GCP_SEGMENT_URL`, `GCP_TEXTURE_URL` (retexture; required for `retexture_region` and `generate_tileable_texture`), `GCP_REMBG_URL`, `GCP_VIDEO2SCENE_URL` (`capture_scene`). | unset |
| `WATSONX_API_KEY` / `WATSONX_PROJECT_ID`            | Enable `direct_prompt` + `generate_material`.                                         | —                                |
| `APP_ORIGIN`                                        | Origin used to load the animation manifest for `list_animations` / `apply_animation`. | request host                     |
| `MCP_POSE_PREVIEW_BASE`                             | Base URL for `pose_model` preview links.                                              | `https://three.ws/pose`          |

Geometry backends (Meshy/Tripo) take a **per-request** key via the
`x-forge-provider-key` header — never an env var.

Rate limits: generation/rig/mesh jobs are capped per principal (real GPU spend);
status polling is capped per minute. `pose_model`, `list_animations`,
`inspect_model`, and `optimize_model` are lightweight.

## Publishing to the MCP Registry

The manifest is [`server-3d.json`](../server-3d.json). Publish with the
`mcp-publisher` CLI (the GitHub-namespace ownership flow proves control of the
`io.github.nirholas/*` namespace):

```bash
mcp-publisher login github
mcp-publisher publish --file server-3d.json
```

Or let the repo's publisher do it alongside the other servers, under the
`remote-3d` key: `npm run publish:mcp:dry`, then
`npm run publish:mcp -- --only remote-3d`.

## Local development

```bash
npm run dev
npx @modelcontextprotocol/inspector http://localhost:3000/api/mcp-3d
```
