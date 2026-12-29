# three.ws plugin for Cursor

**The three.ws plugin for Cursor puts the whole three.ws 3D suite in the
[Cursor](https://cursor.com) agent: generate models, avatars, CAD parts,
materials and interactive scenes; retexture, remesh, segment, rig and animate
them; render, inspect, validate and print-check them; export to AR and
OpenUSD; and search a free catalog of ready-made assets. It runs on a free
three.ws account and nothing in it costs money.**

Ask the agent for "a 3D model of a brass telescope", "make this GLB game-ready
under 8,000 triangles", "a wall bracket for a 40 mm pipe" or "put this chair in
AR", and it picks the tool for the job and returns real files: GLB, STL, STEP,
3MF, USDZ or OpenUSD, plus a browser viewer link.

![The three.ws viewer showing a carved armchair the plugin generated from one sentence](assets/screenshot-viewer.png)

This is a plugin in the [Cursor plugin format](https://cursor.com/docs/plugins)
(`.cursor-plugin/plugin.json`, `mcp.json`, `rules/`, `skills/`, `commands/`). It
has no local code. It points Cursor at the hosted three.ws 3D suite MCP server
and bundles rules, skills and commands that teach the agent when to use which
tool.

## Install

**From a local copy:** put this directory at `~/.cursor/plugins/local/three-ws`
(copy it; Cursor skips symlinks that point outside that folder), then run
**Developer: Reload Window**.

**Server only, without the rules, skills and commands:** add this to
`~/.cursor/mcp.json` (or a project's `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "three-ws": {
      "url": "https://three.ws/mcp/3d"
    }
  }
}
```

On first connect Cursor asks you to sign in to the `three-ws` server (in
**Customize** in the sidebar). That opens the free three.ws sign-in, which can
create an account, and Cursor stores the token. The consent screen asks for
your profile and your 3D models only (`profile`, `avatars:read`,
`avatars:write`, `offline_access`) and nothing else. To use an API key instead
(from <https://three.ws/dashboard/api>), add
`"headers": { "Authorization": "Bearer ${env:THREE_WS_API_KEY}" }`.

## What the agent gets

The server's tool list comes from `https://three.ws/mcp/3d` at run time: every
3D tool three.ws runs, under each tool's own name. When three.ws adds a 3D
tool, the server lists it on your next connect, with no plugin update. This
table is generated from the server's tool registry, so it names every tool the
server serves:

<!-- tool-table:start -->

| Tools | What they do |
| --- | --- |
| Generate a model: `forge_free`, `text_to_3d`, `mesh_forge`, `image_to_3d`, `direct_prompt`, `remove_background` | Text or one to four photos to a textured GLB. `forge_free` is the free studio lane; `text_to_3d` and `image_to_3d` take a quality `tier`. `direct_prompt` turns a rough idea into a generation prompt, and `remove_background` cleans a photo first. |
| Avatars: `text_to_avatar`, `forge_avatar`, `save_avatar`, `get_avatar`, `list_my_avatars`, `search_public_avatars`, `render_avatar`, `render_avatar_image` | Make a textured or rigged humanoid in one step, save a GLB as a named avatar, list and search avatars, and render one as an interactive viewer or a still image. |
| Wardrobe: `generate_garment`, `garment_status`, `list_garment_catalog` | Generate a wearable garment for an avatar slot, or pick from the garment catalog. |
| CAD parts: `cad_generate`, `cad_rebuild` | A description or photos to real parametric CAD (build123d): STEP, STL, GLB and a drawing sheet with dimension sliders. Rebuild after editing values or the program. |
| Interactive scenes: `scene_forge_generate`, `scene_forge_compile`, `three_live_validate`, `three_live_render`, `three_live_sim`, `three_live_convert`, `three_live_bake_textures`, `three_live_link`, `three_live_from_image`, `three_live_gym_reset`, `three_live_gym_step`, `three_live_gym_close` | A sentence to a compiled Three.js scene with a GLB, a USDZ and a play link. Validate, render, simulate, convert and share three-live scripts, rebuild a scene from a photo, and step an agent through a scene episode. |
| Edit and refine: `refine_model`, `critique_model`, `regenerate_region`, `segment_model`, `stylize_model`, `remesh_model` | Describe a change, review a model from six angles and apply fixes, rebuild one region, split a model into named parts, apply a stylization filter, and repair, simplify or convert a mesh (GLB, OBJ, STL, PLY, USDZ, 3MF, FBX with the rig kept). |
| Textures and materials: `retexture_model`, `retexture_region`, `generate_tileable_texture`, `generate_material`, `build_material_graph` | Paint a new texture onto a whole model or one masked region, make seamless PBR texture maps, a glTF PBR material, or a real-time material node graph. |
| Rig, animate and pose: `rig_mesh`, `auto_rig_model`, `list_animations`, `apply_animation`, `text_to_animation`, `animation_signature`, `find_similar_animations`, `pose_model` | Add a humanoid skeleton and skin weights, put library motions on a rig or generate a new motion from a sentence, measure and match clips, and turn a sentence into a pose. |
| See and render: `look_at_model`, `preview_3d`, `render_model_video`, `product_shot` | Render frames the agent can see, an interactive preview, a turntable or camera-move video, and a product image composited around the untouched product. |
| Inspect and validate: `validate_model`, `inspect_model`, `optimize_model`, `diff_models`, `verify_provenance` | Khronos glTF validation, structure and triangle counts, size and draw-call advice, a diff of two models, and content-credential checks. |
| Export: `export_ar`, `export_openusd`, `inspect_openusd`, `grade_sim_readiness` | A one-tap AR link for iPhone, Android and desktop QR, simulation-ready OpenUSD, and a physics-readiness grade. |
| 3D printing: `print_analyze`, `prepare_color_print` | A printability score with wall thickness, holes and minimum height per material, and a multi-filament 3MF for AMS and MMU printers. |
| Capture: `capture_scene`, `pano_capture_start`, `pano_capture_status`, `pano_capture_list`, `pano_scene_create`, `pano_scene_status` | A video to a 3D scene, 360 footage to a walkable Gaussian splat, and one 360 photo to a depth shell you can stand inside. |
| Jobs: `check_job`, `get_job`, `generation_status` | Collect a generation that answered `pending`: `check_job` or `get_job` for the free studio's tools, `generation_status` for the rest. |
| Catalog, docs and embeds: `search_catalog`, `get_catalog_item`, `get_item_source`, `search_docs`, `get_embed_code` | Search about 1,300 ready-made props (CC0), rigged characters (Mixamo licence) and motion clips, get paste-ready source, search the docs, and get embed code. |
| Anatomy cutaways: `anatomy_search`, `anatomy_get`, `anatomy_spec_guide`, `anatomy_publish` | Interactive cutaways of machines with moving parts: search, read, learn the spec, and publish your own. |
| Personas and walking avatars: `create_agent_persona`, `get_agent_persona`, `persona_say`, `walk_session_open`, `walk_state`, `walk_to` | Turn a GLB into a named talking character that lip-syncs a reply, and walk an avatar around a scene. |
| Sign language: `sign_text`, `list_sign_vocabulary` | Sign English text in ASL on an avatar, and list the signs it knows. |
| Workflows and team libraries: `list_workflows`, `run_workflow`, `workflow_run_status`, `list_workspaces`, `search_workspace_assets`, `get_workspace_asset` | Run a saved Forge workflow headless, and search and fetch assets from a team library. |

<!-- tool-table:end -->

Every generation from the free studio links a run receipt: a signed,
stage-by-stage record of what was expected, what was observed and whether it
passed, so a weak draft is named as one instead of being presented as finished.

![The run receipt for that armchair: every stage met its contract](assets/screenshot-result-card.png)

## Commands

| Command | What it does |
| --- | --- |
| `/make-3d <description>` | Catalog check, `forge_free`, a render check, then the GLB, viewer link, receipt and embed code |
| `/image-to-3d <image URLs>` | One photo or two to four views to a textured GLB, with background removal and a render check |
| `/cad <part with dimensions>` | A parametric CAD part: STEP, STL, GLB, a drawing sheet and dimension sliders |
| `/scene <description>` | An interactive Three.js scene with a GLB, a USDZ, a play link and View in AR |
| `/texture <GLB URL> <description>` | Paints a new texture onto the model and checks it from three angles |
| `/rig <GLB URL>` | Checks the model is a humanoid, rigs it with `rig_mesh`, and prints the rigged GLB and pose-studio link |
| `/animate <GLB URL> <motion>` | A library motion or a generated one, retargeted onto a rigged character |
| `/game-ready <GLB URL> [triangles]` | Measures, validates, simplifies and repairs a model to a triangle budget, with optimization advice |
| `/inspect <GLB URL>` | Khronos validation, structure, optimization advice and a render |
| `/print <GLB URL> [height mm]` | Printability score, repair to a closed solid, STL, and a multi-filament 3MF |
| `/ar <GLB URL>` | A one-tap AR link for iPhone, Android and a desktop QR code |
| `/turntable <GLB URL>` | A turntable or camera-move video and six still renders |
| `/embed <GLB URL>` | Paste-ready HTML: an animated `<agent-3d>` for a character or a `<model-viewer>` for anything else |

## Rules

| Rule | What it does |
| --- | --- |
| `pick-the-right-3d-tool` | Maps each kind of 3D job to the tool made for it, so the agent does not generate from text when it should repair, retexture or convert. |
| `search-catalog-before-generating` | Checks the free catalog before generating, and reuses a match. Attached when you work with `.glb` or `.gltf` files. |
| `look-at-the-model` | After a generation or an edit, renders the model with `look_at_model` and checks it before calling it done. |

All three rules are agent-requested (`alwaysApply: false`): Cursor pulls them in
when their description matches the task, so they add nothing to unrelated chats.

## Bundled skills

| Skill | Use it for |
| --- | --- |
| `generate-3d-model` | A static object, prop or creature from text |
| `create-3d-avatar` | A posable, rigged humanoid character |
| `rig-a-model` | Rigging a GLB the user already has |
| `find-3d-assets` | Checking the free catalog before generating anything |
| `design-a-3d-character` | One character kept consistent across avatars and variants, from a written identity anchor |
| `render-a-character-sheet` | A turnaround, pose or expression sheet rendered from one GLB |
| `make-a-2d-sprite-pack` | An engine-ready sprite atlas and JSON from a 3D character, with measured checks |
| `build-a-character-select-scene` | A Three.js roster page of rigged, animated, compressed characters |

The skills are byte-identical copies (scripts left out) of the three.ws skill pack in
[`.agents/skills/`](https://github.com/nirholas/three.ws/tree/main/.agents/skills).
The plugin leaves out skill scripts: `make-a-2d-sprite-pack` points at its
atlas checker script in the three.ws repository instead of bundling it, so the plugin
still ships no code. The last four skills are adapted from
[fal-ai-community/skills](https://github.com/fal-ai-community/skills) (MIT, © 2026 fal.ai),
rewritten for the three.ws tools.

## Evals

[`evals/hero-workflows.json`](evals/hero-workflows.json) lists prompts that should use
the plugin, with the skills and tools a passing run uses, and
[`evals/non-invocation.json`](evals/non-invocation.json) lists near misses that must
not call any three-ws tool (2D logos, CSS 3D transforms, photo editing, Blender and
Unity scripting). See [`evals/README.md`](evals/README.md).

## Disclosures

Read this before you install.

- **Network calls.** Every tool call is an HTTPS request to `three.ws`, a
  third-party service run by the three.ws team. Prompts, image URLs, GLB URLs
  and scene scripts you pass in are sent there, and tools that take a URL fetch
  it from three.ws's servers.
- **Model providers.** Some tools pass a prompt or an image on to an AI model
  provider three.ws uses for that step: the reference image `text_to_3d` draws
  first, the script `scene_forge_generate` writes, IBM Granite for
  `direct_prompt` and `generate_material`, and xAI's Grok Imagine Video for
  `render_model_video` with `engine: "grok"`. `image_to_3d` with
  `path: "geometry"` uses a provider key you supply.
- **Models belong to your account.** Each model is filed under your three.ws
  account and kept out of the public gallery until you publish it. The GLB is
  stored on the three.ws CDN at an unguessable URL that anyone with the link can
  open, and it stays until you delete it from the model page or ask for removal.
  A persona or a saved avatar copies its model into durable storage. Do not put
  private or confidential details in a prompt.
- **Some tools make a public page.** `anatomy_publish` publishes a public
  cutaway, `cad_generate` saves a design page with dimension sliders,
  `scene_forge_generate` saves a permalink and a play link, `three_live_link`
  shares a playground link, and a Grok clip from `render_model_video` gets a
  public clip page. Each returns its link so you can see what was made public.
- **No training, no sale.** three.ws does not use your prompts, tool inputs or
  generated files to train AI models, and does not sell them.
- **What reaches your model provider.** Tool results (URLs, metadata, and the
  rendered frames from `look_at_model`) enter the session context, and so reach
  your model provider.
- **Credentials.** The first connect answers with a standard MCP OAuth
  challenge and Cursor runs the three.ws sign-in. The plugin itself stores no
  keys or tokens.
- **No local processes.** There are no shell commands, hooks, background
  processes, or telemetry. The plugin is configuration plus Markdown.
- **Rate limits.** Generation and editing tools are capped per account per
  hour. When a call is refused, the response says when the quota resets.
- **No payments.** The server takes a three.ws account only. It never asks for
  a payment, never quotes a price, and never asks for a wallet permission. It
  leaves out the platform's on-chain tools and anything that leads to a
  purchase, such as ordering a print.
- **Tool list is server-side.** The tool list is served by three.ws at run time,
  so installing a fixed version of this plugin does not pin it.

Privacy policy: <https://three.ws/legal/privacy> (section 10 covers MCP
connectors). Terms of service: <https://three.ws/legal/tos>. Questions or
removal requests: privacy@three.ws.

## FAQ

### What can it do besides text-to-3D?

Image-to-3D from up to four views, CAD parts with real dimensions, interactive
scenes, retexturing, remeshing and format conversion (including FBX with the
rig kept for Unity and Unreal), segmentation, rigging, animation and posing,
renders and turntable videos, glTF validation and optimization advice, print
checks with STL and multi-filament 3MF output, AR links, OpenUSD export, 360
capture to Gaussian splats, and a free asset catalog. The table in
[What the agent gets](#what-the-agent-gets) lists every tool.

### Is it free?

Yes. The server takes a free three.ws account and never asks for a payment.
Generation and editing tools are capped per account per hour; a refused call
says when the quota resets. Catalog search, docs search and job status need no
account.

### What file formats do I get?

GLB (binary glTF 2.0) for every model, plus STEP and STL for CAD parts, STL,
OBJ, PLY, USDZ, 3MF and FBX from `remesh_model`, a multi-filament 3MF from
`prepare_color_print`, USDZ from scenes, and OpenUSD from `export_openusd`.

### Can it work on a model I already have?

Yes, if it is at a public `https://` URL: rig it, retexture it, simplify or
repair it, convert it, validate it, check it for printing, put it in AR, or
render it. Run `/inspect <GLB URL>` to start.

### Do I need an API key?

No. On first connect Cursor runs the three.ws sign-in (MCP OAuth) and stores the
token. An API key from <https://three.ws/dashboard/api> works too, as an
`Authorization: Bearer` header.

### Does the plugin run anything on my machine?

No. It is configuration plus Markdown: no shell commands, hooks, background
processes or telemetry. Every tool call is an HTTPS request to three.ws.

### Are the models I make public?

They are filed under your account and stay out of the public gallery until you
publish them. The GLB is stored at an unguessable URL that anyone with the link
can open, until you delete it. The tools listed under "Some tools make a public
page" in [Disclosures](#disclosures) do publish a page, and say so.

### Do I get new tools without updating the plugin?

Yes. Cursor reads the tool list from `https://three.ws/mcp/3d` each time it
connects, and that server serves every 3D tool three.ws runs. A tool three.ws
adds shows up on your next connect. New commands, rules and skills arrive with
a plugin update.

### Can I use the server without the plugin?

Yes. Add `https://three.ws/mcp/3d` to `~/.cursor/mcp.json` (see
[Install](#install)). The plugin adds the rules, skills and commands that teach
the agent when to use which tool.

## Links

- Server: `https://three.ws/mcp/3d` (Streamable HTTP, MCP OAuth; an `Authorization: Bearer <API key>` header also works)
- Docs: <https://three.ws/docs/mcp#3d-suite>
- Source: <https://github.com/nirholas/three.ws>

## License

Apache-2.0, the same as the three.ws repository. See [LICENSE](LICENSE).
