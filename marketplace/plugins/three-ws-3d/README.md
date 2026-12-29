# three.ws 3D: Claude Code plugin

**The whole three.ws 3D suite in Claude Code, through one hosted MCP server at
`https://three.ws/mcp/3d`.** Turn a sentence or a photo into a textured 3D
model or a rigged avatar; rig, animate and pose it; make a parametric CAD part
and check it for 3D printing; build an interactive Anatomy cutaway of a
machine; get an AR viewer link or an OpenUSD export; compose a Three.js scene;
and render any model so Claude can look at it and check its own work. It runs
on a free three.ws account and no tool in it takes a payment.

## Install

```
/plugin marketplace add nirholas/three.ws
/plugin install three-ws-3d@three-ws
```

Then run `/reload-plugins`. The skills appear under the `three-ws-3d:`
namespace.

On first use, Claude Code shows the `three-ws` server as needing
authentication. Run `/mcp`, pick `three-ws` and choose Authenticate: that opens
the free three.ws sign-in in your browser, which can also create an account.
The consent screen asks for your profile and your 3D models only (`profile`,
`avatars:read`, `avatars:write`, `offline_access`).

**Server only, without the skills:**

```bash
claude mcp add --transport http three-ws https://three.ws/mcp/3d
```

To use an API key instead of OAuth (from <https://three.ws/dashboard/api>),
add `--header "Authorization: Bearer $THREE_WS_API_KEY"`.

## Try it

| Ask Claude | What happens |
| --- | --- |
| "Make a 3D model of a brass telescope on a wooden tripod" | Text to a textured GLB with a viewer link (`forge_free`, or `text_to_3d` for a quality tier) |
| "Turn these two product photos into a 3D model" | Photos to a textured GLB (`image_to_3d`) |
| "Make a rigged knight I can animate, then make it wave" | A rigged avatar in one step, then a motion from a sentence (`forge_avatar`, `text_to_animation`) |
| "Rig this GLB and give it a walk cycle: https://…/robot.glb" | Skeleton and skin weights on your model, then a library motion (`rig_mesh`, `apply_animation`) |
| "Design a wall bracket for a 40 mm pipe with two M5 holes, then check it will print" | Parametric CAD with STEP, STL and dimension sliders, then a printability score with wall thickness and the smallest printable size per material (`cad_generate`, `print_analyze`) |
| "Explain how a turbofan engine makes thrust, as an interactive cutaway" | A live 3D cutaway with moving parts, a section cut, an exploded view and a tour at a three.ws/anatomy link (`anatomy_spec_guide`, `anatomy_publish`) |
| "Put this chair in AR on my phone" | A device-aware AR link: Quick Look on iPhone, Scene Viewer or WebXR on Android, a QR code on desktop (`export_ar`) |
| "Build a small low-poly campsite scene I can play in the browser" | A compiled Three.js scene with a GLB, a USDZ and a play link (`scene_forge_generate`) |
| "Look at the model you just made and fix anything wrong with it" | Renders from several angles that Claude inspects, then a targeted fix (`look_at_model`, `critique_model`, `refine_model`) |
| "Find a ready-made armchair before you generate one" | Catalog search with paste-ready source, no account needed (`search_catalog`, `get_item_source`) |

## What the agent gets

The tool list comes from `https://three.ws/mcp/3d` at run time: every 3D tool
three.ws runs, under each tool's own name. When three.ws adds a 3D tool, the
server lists it on your next connect, with no plugin update. Today it has:

| Tools | What they do |
| --- | --- |
| Generate a model: `forge_free`, `text_to_3d`, `mesh_forge`, `image_to_3d`, `direct_prompt`, `remove_background` | Text or one to four photos to a textured GLB. `forge_free` is the free studio lane; `text_to_3d` and `image_to_3d` take a quality `tier`. `direct_prompt` turns a rough idea into a generation prompt, and `remove_background` cleans a photo first. |
| Your models: `list_my_models`, `get_model`, `view_model`, `delete_model` | Find the models you made earlier, open one, and show it in the chat in a viewer you can turn, zoom and download from (`view_model` also takes any public GLB link). `delete_model` removes one for good: it stays off until you turn on the financial tier at three.ws/settings/mcp-tools, and asks for confirmation each time. |
| Avatars: `text_to_avatar`, `forge_avatar`, `save_avatar`, `get_avatar`, `list_my_avatars`, `search_public_avatars`, `render_avatar`, `render_avatar_image`, `delete_avatar` | Make a textured or rigged humanoid in one step, save a GLB as a named avatar, list your own avatars at any visibility, search the public ones users have shared, and render one as an interactive viewer or a still image. `delete_avatar` removes one (off until you turn on the financial tier). |
| Wardrobe: `generate_garment`, `garment_status`, `list_garment_catalog` | Generate a wearable garment for an avatar slot, or pick from the garment catalog. |
| CAD parts: `cad_generate`, `cad_rebuild` | A description or photos to real parametric CAD (build123d): STEP, STL, GLB and a drawing sheet with dimension sliders. Rebuild after editing values or the program. |
| Interactive scenes: `scene_forge_generate`, `scene_forge_compile`, `three_live_validate`, `three_live_render`, `three_live_sim`, `three_live_convert`, `three_live_bake_textures`, `three_live_link`, `three_live_from_image`, `three_live_gym_reset`, `three_live_gym_step`, `three_live_gym_close` | A sentence to a compiled Three.js scene with a GLB, a USDZ and a play link. Validate, render, simulate, convert and share three-live scripts, rebuild a scene from a photo, and step an agent through a scene episode. |
| Dioramas: `compose_scene`, `build_world`, `export_scene`, `get_scene`, `list_scenes` | One sentence to a placed diorama plan (mood, palette, ground and single-object prompts), or the whole world forged and merged into one GLB in a single call. Read saved worlds from the gallery. |
| Edit and refine: `refine_model`, `critique_model`, `regenerate_region`, `segment_model`, `stylize_model`, `remesh_model` | Describe a change, review a model from six angles and apply fixes, rebuild one region, split a model into named parts, apply a stylization filter, and repair, simplify or convert a mesh (GLB, OBJ, STL, PLY, USDZ, 3MF, FBX with the rig kept). |
| Textures and materials: `retexture_model`, `retexture_region`, `generate_tileable_texture`, `generate_material`, `build_material_graph` | Paint a new texture onto a whole model or one masked region, make seamless PBR texture maps, a glTF PBR material, or a real-time material node graph. |
| Rig, animate and pose: `rig_mesh`, `auto_rig_model`, `list_animations`, `apply_animation`, `text_to_animation`, `animation_signature`, `find_similar_animations`, `pose_model` | Add a humanoid skeleton and skin weights, put library motions on a rig or generate a new motion from a sentence, measure and match clips, and turn a sentence into a pose. |
| Motion capture: `mocap_create_motion_from_video`, `mocap_create_upload_url`, `mocap_get_motion_job`, `mocap_make_loop`, `mocap_retarget_motion`, `mocap_list_sample_motions`, `mocap_list_rigs`, `mocap_cancel_motion_job`, `mocap_delete_motion` | A video of one person to an animated character GLB, BVH and a seamless game-ready loop, retargeted onto your own humanoid. Upload a local clip first, collect a running job with `mocap_get_motion_job`, and cancel or delete a job with the `delete_token` its creation returned. |
| See and render: `look_at_model`, `preview_3d`, `render_model_video`, `product_shot` | Render a model from several angles as frames the agent can see, so it checks its own work for missing or fused parts before calling it done; an interactive preview, a turntable or camera-move video, and a product image composited around the untouched product. |
| Inspect and validate: `validate_model`, `inspect_model`, `optimize_model`, `diff_models`, `verify_provenance`, `validate_spatial_response` | Khronos glTF validation, structure and triangle counts, size and draw-call advice, a diff of two models, and content-credential checks, and a check of a 3D scene payload against the open Spatial MCP artifact shape. |
| Model toolkit: `toolkit_inspect_model`, `toolkit_validate_model`, `toolkit_check_budget`, `toolkit_render_model`, `toolkit_compare_models`, `toolkit_optimize_model`, `toolkit_convert_model`, `toolkit_generate_embed` | The 3D toolkit on any https model (GLB, glTF, OBJ, STL, PLY): scene graph and stats, glTF validation, a size budget for web, mobile or AR, rendered views and turntables, a visual diff of two models, optimization checked against the original by image similarity, format conversion, and embed code for three.js, React Three Fiber or `<model-viewer>`. |
| Export: `export_ar`, `export_openusd`, `inspect_openusd`, `grade_sim_readiness` | A device-aware AR viewer link (Quick Look on iPhone and iPad, Scene Viewer or WebXR on Android, a QR hand-off on desktop), simulation-ready OpenUSD, and a physics-readiness grade. |
| AR studio: `ar_export_ar`, `ar_compose_ar_scene`, `ar_create_ar_page`, `ar_search_models`, `ar_generate_3d_model`, `ar_check_generation` | Put models in a person's room: a device-aware AR link per model, several models arranged in one AR scene link, a self-contained AR page for any static host, the CC0 prop catalogue, and a generator whose model comes back with its AR links. |
| 3D printing: `print_analyze`, `prepare_print_job`, `slice_print_plate`, `prepare_color_print` | A printability score with wall thickness, holes and minimum height per material; plates repaired, turned and cut to fit a named printer, with stands, raised text, loops and magnet holes; a browser preview of the plate on the bed; G-code for 25 printers; and a multi-filament 3MF for AMS and MMU printers. |
| Capture: `capture_scene`, `pano_capture_start`, `pano_capture_status`, `pano_capture_list`, `pano_scene_create`, `pano_scene_status` | A video to a 3D scene, 360 footage to a walkable Gaussian splat, and one 360 photo to a depth shell you can stand inside. |
| Jobs: `check_job`, `get_job`, `generation_status` | Collect a generation that answered `pending`: `check_job` or `get_job` for the free studio's tools, `generation_status` for the rest. |
| Catalog, docs and embeds: `search_catalog`, `get_catalog_item`, `get_item_source`, `search_docs`, `get_embed_code`, `read_resource` | Search about 1,300 ready-made props (CC0), rigged characters (Mixamo licence) and motion clips, plus by default the public models users have shared, in one call; get paste-ready source, search the docs, get embed code, and read a `three://assets/<id>` link. |
| Anatomy cutaways: `anatomy_search`, `anatomy_get`, `anatomy_spec_guide`, `anatomy_publish` | Interactive 3D cutaways of machines with moving parts, shader effects, a section cut, an exploded view and a guided tour: search existing machines, read one, learn the spec, and publish your own at a public three.ws/anatomy link. |
| Personas and walking avatars: `create_agent_persona`, `get_agent_persona`, `persona_say`, `walk_session_open`, `walk_state`, `walk_to` | Turn a GLB into a named talking character that lip-syncs a reply, and walk an avatar around a scene. |
| Websites as worlds: `walk_site`, `site_shape` | Any public web page as a walkable 3D world (a district per section, a door per link, a billboard per image) with a walk link and a GLB, or just its heading structure and the weight of each section. |
| Sign language: `sign_text`, `list_sign_vocabulary` | Sign English text in ASL on an avatar, and list the signs it knows. |
| Workflows and team libraries: `list_workflows`, `run_workflow`, `workflow_run_status`, `list_workspaces`, `search_workspace_assets`, `get_workspace_asset` | Run a saved Forge workflow headless, and search and fetch assets from a team library. |
| Studio for teams: `teams_create_model`, `teams_get_job`, `teams_edit_model`, `teams_restyle_model`, `teams_make_game_ready`, `teams_rig_and_animate`, `teams_make_printable`, `teams_make_poster`, `teams_make_turntable`, `teams_ar_link`, `teams_list_my_models`, `teams_get_photo_upload_url` | A workflow-shaped studio for business teams, with a daily allowance per workspace: create from text, photos or a sketch, edit in plain words, restyle, make game-ready or printable versions, rig and animate, posters and turntable videos, AR links, the workspace's model list and photo upload links. `teams_get_job` collects their pending work. |

## Bundled skills

| Skill | Use it for |
| --- | --- |
| `three-ws-3d:generate-3d-model` | A textured GLB from text on the free lane, and when to step up to the art-directed lanes |
| `three-ws-3d:create-3d-avatar` | A rigged, animation-ready humanoid from a prompt or a reference image |
| `three-ws-3d:rig-a-model` | A skeleton and skin weights on a GLB you already have |
| `three-ws-3d:3d-print` | A model, a prompt or a photo to a plate fitted to your printer, a preview on its bed, and the printer file |
| `three-ws-3d:find-3d-assets` | Ready-made props, characters and motion clips before generating anything |
| `three-ws-3d:anatomy` | An interactive cutaway that shows how a machine works |

The skills are byte-identical copies of the three.ws skill pack in
[`.agents/skills/`](../../../.agents/skills).

## Disclosures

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
  open, and it stays until you delete it. Do not put private or confidential
  details in a prompt.
- **Some tools make a public page.** `anatomy_publish` publishes a public
  cutaway, `cad_generate` saves a design page with dimension sliders,
  `scene_forge_generate` saves a permalink and a play link, `three_live_link`
  shares a playground link, and a Grok clip from `render_model_video` gets a
  public clip page. Each returns its link so you can see what was made public.
- **No training, no sale.** three.ws does not use your prompts, tool inputs or
  generated files to train AI models, and does not sell them.
- **No local processes.** The plugin starts no local server and runs no shell
  commands, hooks or telemetry. It is configuration plus Markdown.
- **Rate limits.** Generation and editing tools are capped per account per
  hour. When a call is refused, the response says when the quota resets.
- **No payments.** The server takes a three.ws account only. It never asks for
  a payment, never quotes a price, and never asks for a wallet permission. It
  leaves out the platform's on-chain tools and anything that leads to a
  purchase, such as ordering a print.

Privacy policy: <https://three.ws/legal/privacy>. Terms of service:
<https://three.ws/legal/tos>. Questions or removal requests: privacy@three.ws.

## Upgrading from 1.x

Version 2.0.0 replaces the four servers 1.x configured (the hosted studio at
`/api/mcp-studio` and the `@three-ws/mcp-server`, `@three-ws/scene-mcp` and
`@three-ws/avatar-mcp` npx packages) with the one hosted 3D suite. The 1.x
skills `forge-3d`, `text-to-avatar`, `mesh-forge` and `auto-rig` are replaced
by the skills above; the tools they called (`forge_free`, `text_to_avatar`,
`mesh_forge`, `rig_mesh`, `forge_avatar`) are all on `/mcp/3d`, and none of
them asks for a payment there. The old endpoints stay online, so a setup that
names one of them keeps working. See [CHANGELOG.md](CHANGELOG.md).

## Links

- Server: `https://three.ws/mcp/3d` (Streamable HTTP, MCP OAuth; an `Authorization: Bearer <API key>` header also works)
- Docs: <https://three.ws/docs/mcp#3d-suite>
- Source: <https://github.com/nirholas/three.ws>

## License

Apache-2.0. See [LICENSE](LICENSE).
