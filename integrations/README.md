# three.ws integrations

First-party plugins that drive the public **Forge by three.ws** generation pipeline
(`/api/forge`) from inside the tools artists already use, so a model can be
generated without leaving the DCC.

| Plugin | Folder | Host |
|---|---|---|
| Blender extension | [`blender/three_ws/`](blender/three_ws/) | Blender 4.2+ |
| ComfyUI nodes | [`comfyui/three_ws_nodes/`](comfyui/three_ws_nodes/) | ComfyUI |
| Modly extensions | [`modly/`](modly/) (`three-ws/` cloud nodes, `three-ws-publish/` publish node) | [Modly](https://github.com/lightningpixel/modly) |
| Omniverse Kit extension (`threews.forge`: generate or import into the open USD stage, axes and units corrected) | [`nvidia/omniverse-kit-extension/`](nvidia/omniverse-kit-extension/) (Exchange steps in its `PUBLISHING.md`) | NVIDIA Omniverse Kit 110 apps (USD Composer, kit-app-template) |

Agent harnesses get plugin folders of their own, which connect a hosted MCP
server and bundle skills rather than calling `/api/forge` directly. Those that
need a standalone repository are exported by `scripts/export-plugin-repo.mjs`,
which adds a CHANGELOG built from git history, plus an AGENTS.md (where the
plugin is really edited, its layout, how to validate) and a SECURITY.md
(private reporting channels, scoped to whether the plugin runs anything locally)
unless the folder ships its own:

| Plugin | Folder | Host |
|---|---|---|
| Grok Build plugin | [`grok/three-ws/`](grok/three-ws/) | [Grok Build](https://github.com/xai-org/grok-build) (xAI) |
| Hermes plugin | [`hermes/three-ws/`](hermes/three-ws/) (Agent Plugins v1: `mcp.json` + four skills) | [Hermes Agent](https://github.com/NousResearch/hermes-agent) (Nous Research) |
| Orca plugin | [`orca/three-ws/`](orca/three-ws/) (declarative plugin: one `orca-plugin.json` that contributes the studio MCP server) | [Orca](https://github.com/stablyai/orca) (Stably) |
| Cursor plugin | [`cursor/three-ws/`](cursor/three-ws/) (Open Plugins: `.cursor-plugin/plugin.json`, `mcp.json`, four skills; mirrored to [nirholas/three-ws-cursor-plugin](https://github.com/nirholas/three-ws-cursor-plugin) for cursor.directory) | [Cursor](https://cursor.com) |
| Gemini CLI extension | [`gemini/three-ws/`](gemini/three-ws/) (`gemini-extension.json` with the studio server over OAuth, `GEMINI.md`, `/make-3d` `/rig` `/embed` TOML commands, four skills; published to its own repository for the extension gallery by `npm run gemini:extension-publish`, steps in [`gemini/SUBMITTING.md`](gemini/SUBMITTING.md)) | [Gemini CLI](https://github.com/google-gemini/gemini-cli) (Google) |
| ClawHub skills | [`clawhub/three-ws/`](clawhub/three-ws/) (six 3D skills with OpenClaw `metadata.openclaw` requirements and a setup section, generated from [`public/skills/3d-studio/`](../public/skills/3d-studio) by `npm run build:clawhub-skills`, published by `npm run clawhub:publish -- --live`) | [OpenClaw](https://github.com/openclaw/openclaw) via [ClawHub](https://clawhub.ai) |
| Dify tool plugin | [`dify/three_ws/`](dify/three_ws/) (four Python tools over the studio server; packaged with `dify-plugin plugin package`) | [Dify](https://github.com/langgenius/dify) |
| Premiere Pro panel (UXP) | [`premiere-uxp/`](premiere-uxp/) (manifest v5 panel: 360 clip to 3D scene, resumable upload, results imported into a bin; `.ccx` built by `npm run build` there) | [Adobe Premiere Pro](https://www.adobe.com/products/premiere.html) |
| Canva app | [`canva/`](canva/) (Design Editor app: prompt to 3D model, then a PNG render or GIF turntable added to the design; React and the Canva Apps SDK, API key kept in the panel, no backend; listing and submission steps in [`canva/SUBMITTING.md`](canva/SUBMITTING.md)) | [Canva](https://www.canva.com) |
| Adobe Express add-on | [`adobe-express/`](adobe-express/) (manifest v2 panel in plain ES modules: prompt to 3D model, then a PNG render or GIF turntable added to the design; `dist.zip` built by `npm run package`; steps in [`adobe-express/SUBMITTING.md`](adobe-express/SUBMITTING.md)) | [Adobe Express](https://www.adobe.com/express/) |

Listing packages for developer-tool stores each carry a README and a `SUBMITTING.md` with the exact registry steps (the submission itself is an owner action). Verify all of them with `npm run check:integrations`:

| Package | Folder | Host |
|---|---|---|
| Zed extension (MCP context server running `@three-ws/mcp-server`) | [`zed/`](zed/) | [Zed](https://zed.dev) |
| Raycast extension (Forge a 3D Model, Search 3D Assets, Search My Models) | [`raycast/`](raycast/) | [Raycast](https://raycast.com) |
| Gradio Space and MCP server | [`huggingface-space/`](huggingface-space/) | [Hugging Face Spaces](https://huggingface.co/spaces) |
| Poe server bot | [`poe/`](poe/) | [Poe](https://poe.com) |
| n8n community node (strict-mode verified-node candidate over the REST API: model generate, generate from image, refine, rig and inspect with rendered views, avatar generate, job get, and the free asset catalog with embed code; usable as an AI Agent tool; `npm run e2e` runs it in a real self-hosted n8n) | [`n8n/`](n8n/) | [n8n](https://n8n.io) |
| Make custom app (14 modules: Forge generation, the 3D model library, agents and agent chat, a Watch Events instant trigger and a universal API call; defined in code, replay-tested against a recorded production run, pushed with `node scripts/make-app.mjs push`) | [`make/`](make/) | [Make](https://www.make.com/en/integrations) |
| Zapier app (6 polling triggers, 8 actions, 3 searches and a search-or-create: Forge generation, the 3D model library, agents, agent chat and agent runs; built with the Zapier Platform CLI, replay-tested against a recorded production run, pushed with `npx zapier-platform push`) | [`zapier/`](zapier/) | [Zapier](https://zapier.com/apps) |
| Docker MCP Catalog entry (remote `https://three.ws/mcp` with OAuth, checked by Docker's own validator) | [`docker-mcp-catalog/`](docker-mcp-catalog/) | [Docker MCP Catalog](https://hub.docker.com/mcp) and the MCP Toolkit in Docker Desktop |
| Monid connector (text-to-3D, photo-to-3D and the painted multi-filament 3MF split as pay-per-call endpoints, checked by Monid's own fmt, lint, type check and replay suite) | [`monid/`](monid/) | [Monid](https://monid.ai) API directory, built from [monid-ai/monid](https://github.com/monid-ai/monid) |
| Airtable extension (Forge 3D Models: record prompts to GLB models saved back into the record, user-mapped fields, per-browser API key) | [`airtable/`](airtable/) | [Airtable Marketplace](https://airtable.com/marketplace) |
| EmDash CMS plugin (three.ws 3D Forge: sandboxed plugin with an admin page, a dashboard widget, a background poll, preview import into the media library and three MCP tools; published to the EmDash plugin registry with `emdash-plugin publish`) | [`emdash/three-ws/`](emdash/three-ws/) | [EmDash](https://github.com/emdash-cms/emdash) plugin directory |
| Supabase integration (three.ws Forge: two SQL migrations and an Edge Function that turn a prompt row in Postgres into a GLB in Storage, with RLS, Realtime progress and an example client) | [`supabase/`](supabase/) | [Supabase partner catalog](https://supabase.com/partners/integrations) |

Microsoft 365 and Power Platform get packages of their own, each built and validated by a script in `scripts/`:

| Package | Folder | Host |
|---|---|---|
| Microsoft 365 app (Copilot agent, Teams tabs and the Agents search command) | [`microsoft/copilot-teams/`](microsoft/copilot-teams/) (built by `npm run package:microsoft-app`) | Microsoft 365 Copilot, Teams, Outlook |
| Power Platform connector (five actions over `/api/3d/studio` and the agents API, OAuth 2.0 with PKCE) | [`microsoft/power-platform-connector/`](microsoft/power-platform-connector/) (built by `npm run package:power-platform-connector`) | Power Automate, Power Apps, Logic Apps, Copilot Studio |

Workspace connections run on the three.ws server rather than inside the host, so their folders hold only the marketplace listing kit (README, `SUBMITTING.md`, logo):

| Connection | Folder | Host |
|---|---|---|
| Notion public connection (every finished Forge model as a row in a "three.ws models" database, synced every two minutes; doc [docs/notion.md](../docs/notion.md)) | [`notion/`](notion/) | [Notion Marketplace](https://www.notion.com/integrations) |
| Linear agent (mention `@three.ws` or delegate an issue; the model lands in the agent session and on the issue) | [`linear/`](linear/) (app setup, listing assets, `SUBMITTING.md` for Linear's integration directory) | [Linear](https://linear.app/integrations) |
| Basecamp chatbot (`!threews <description>` in a Campfire or Ping) | [`basecamp/`](basecamp/) (basecamp.com/extras listing kit) | [Basecamp](https://basecamp.com/extras) |

Driving Blender from an **agent** rather than by hand is a different job, and it
has its own package: [`packages/blender-mcp/`](../packages/blender-mcp) is an MCP
server that runs Blender headlessly (no GUI, no add-on) so an assistant can
inspect, convert, render, and script 3D files, and pull a Forge generation
straight into a scene. The add-on below is the artist-facing surface; the two
install side by side.

All of them speak to the same endpoints, with a three.ws API key
(`THREE_WS_API_KEY`, from three.ws/dashboard/api-keys; a free account is
enough) sent as a bearer, because making or uploading a model needs an account:

- `POST /api/forge`: text→3D and image→3D
- `GET /api/forge?job=<id>`: poll
- `GET /api/forge?catalog`: tier/backend matrix
- `POST /api/forge-upload`: presigned image upload (image→3D)
- `POST /api/scene-glb-upload`: presigned GLB upload, so a local mesh can be rigged or remeshed
- `POST /api/forge?action=rig` and `POST /api/forge-remesh`: auto-rig and remesh a GLB by URL

Publishing to an account (`POST /api/avatars`) uses the same key, with the
`avatars:write` scope. Without a key these calls answer `sign_in_required`.

The **image pipeline** (FLUX→TRELLIS) is free and platform-keyed. The
**geometry pipeline** (Meshy/Tripo) is BYOK: supply your own provider key in
the add-on preferences / node input and it travels as `x-forge-provider-key`.

## Single source of truth

The Forge contract lives in exactly one file:
[`_pyclient/three_ws_client.py`](_pyclient/three_ws_client.py): stdlib-only
(`urllib`), so it runs unmodified in Blender's bundled Python and in ComfyUI with
no `pip install`. Each plugin ships a **byte-identical vendored copy** so it stays
self-contained and distributable (a Blender zip / a ComfyUI clone).

`_pyclient/test_no_drift.py` fails CI if a copy drifts. To update the client,
edit the canonical file and re-copy:

```bash
cp integrations/_pyclient/three_ws_client.py integrations/blender/three_ws/three_ws_client.py
cp integrations/_pyclient/three_ws_client.py integrations/comfyui/three_ws_nodes/three_ws_client.py
cp integrations/_pyclient/three_ws_client.py integrations/modly/three-ws/three_ws_client.py
cp integrations/_pyclient/three_ws_client.py integrations/modly/three-ws-publish/three_ws_client.py
cp integrations/_pyclient/three_ws_client.py integrations/huggingface-space/three_ws_client.py
cp integrations/_pyclient/three_ws_client.py integrations/poe/three_ws_client.py
cp integrations/_pyclient/three_ws_client.py integrations/nvidia/omniverse-kit-extension/exts/threews.forge/threews/forge/three_ws_client.py
```

## Tests

No live network: every test runs an in-process stub of the Forge contract.

```bash
# shared client + drift guard
python -m unittest discover -s integrations/_pyclient -p 'test_*.py'

# comfyui nodes
( cd integrations/comfyui/three_ws_nodes && python -m unittest test_nodes )

# modly extensions (loads generator.py the way Modly does)
python -m unittest discover -s integrations/modly/tests -p 'test_*.py'

# Omniverse Kit extension (omni.kit.test in a headless Kit; see its README for the GPU and live runs)
integrations/nvidia/omniverse-kit-extension/scripts/run_tests.sh
```

The Blender add-on is import-guarded on `bpy` (only present inside Blender); its
syntax is validated in CI via `ast.parse`.
