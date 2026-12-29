# n8n-nodes-three-ws

An n8n community node for [three.ws](https://three.ws). It generates, refines, rigs and inspects 3D models and avatars, and searches thousands of ready-made CC0 3D assets. Each workflow item becomes a GLB link, a browser viewer link and, for inspection, rendered PNG views.

The node talks to the public three.ws REST API, has no runtime dependencies, and can also be used as a tool by n8n's AI Agent.

## Operations

### Model

- **Generate**: text to a textured 3D model. Pick a quality tier (Draft, Standard, High). It outputs `glbUrl`, `viewerUrl`, `previewImageUrl`, `backend` and `jobId`. If Forge has already made that prompt, the cached model comes back at once.
- **Generate From Image**: one public picture URL to a 3D model.
- **Refine**: a plain-language change to an existing model, such as "make it metallic" or "add a handle". three.ws decides whether that is a surface restyle (fast, keeps the mesh) or a new shape. Set **Change Type** under Additional Fields to choose yourself. The output also holds `changeType`, `seed` and the version history in `versions`.
- **Rig**: adds a humanoid skeleton to a static character GLB, so it can be posed and animated.
- **Inspect**: validates a GLB and reports its geometry stats (triangles, materials, textures, skins, animations) and optimisation advice. It can also render the model from any of six angles into binary PNG properties (`view_side`, `view_top`, ...).

### Avatar

- **Generate**: a rigged, animation-ready character from a text prompt or a reference image. The node forges the mesh in a T-pose on the High tier, then rigs it. If the rigger turns the mesh down (no arms and legs, several separate pieces), the finished mesh still comes back with `rigged: false` and the reason in `rigNote`.

### Job

- **Get**: reads a generation by its `jobId`. Turn off **Wait for Completion** on a generation to get the job ID back at once, then collect the model later with this operation, for example from a Wait node.

### Asset (free catalog)

- **Get Many**: search CC0 objects, rigged characters and animation clips by text, kind, category or tag. Supports Return All and Limit. **Simplify** returns the fields most workflows need: `id`, `title`, `kind`, `license`, `categories`, `tags`, `glbUrl`, `viewerUrl`, `thumbnailUrl` and `sizeBytes`.
- **Get**: one asset by ID, with its AR link.
- **Get Embed Code**: paste-ready code to show the asset on a web page with `<model-viewer>`, Three.js, the `<agent-3d>` web component or React. Pick **All Available** to get one item per framework.

**Options** take an API Base URL for a self-hosted three.ws.

### Waiting and timeouts

A generation waits for its model by default. It can take 15 minutes or more when the generator is busy, so the default timeouts are generous: 1200 seconds for Generate and Generate From Image, 600 for Rig and 1800 for Avatar > Generate. When the timeout passes, the model keeps rendering on three.ws, and the error names the job ID to collect with Job > Get. If three.ws answers "you're next" because the generator is momentarily full, the node waits out the short queue (up to three tries) instead of failing.

## Credentials

Making a model needs a free three.ws account, so every model has an owner who can publish or delete it. New models are unlisted until you publish them.

1. Sign in at [three.ws](https://three.ws) and open [Dashboard > API keys](https://three.ws/dashboard/api-keys).
2. Create a key and copy it.
3. In n8n, add a **three.ws API** credential and paste the key. n8n sends it as `Authorization: Bearer <key>`. The credential test reads your usage summary, which only a real key can do.

A request with no valid key fails with code `sign_in_required` and a message that links to the key page. Rate limits apply per account. The asset catalog and Inspect are free.

## Use it as an AI Agent tool

The node is marked usable as a tool. In an **AI Agent** node, add a tool, pick **three.ws**, choose the operation (for example Asset > Get Many, or Model > Generate), and let the model fill fields such as Query or Prompt. On self-hosted n8n, community nodes need `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true` in the environment before they appear as tools.

With **Retry On Fail** on, a retried Generate, Generate From Image, Rig or Avatar > Generate gets the job it already started instead of a second one. When an agent calls the tool directly (AI Agent version 2 does), this also covers repeat calls: the same request from the same tool node returns the same job for the rest of that execution. To get another model, the agent has to change the request.

## Install

In n8n, go to **Settings > Community Nodes > Install** and enter `n8n-nodes-three-ws`. On n8n Cloud, only nodes verified by n8n are available, so this node appears there only once n8n has verified it.

## Develop

```bash
corepack enable   # uses the pnpm version pinned in package.json
pnpm install
pnpm test         # replays recorded production responses (test/fixtures)
pnpm run lint     # n8n-node lint, strict mode
pnpm run build    # n8n-node build
THREE_WS_API_KEY=... DOCKER="sudo docker" pnpm run e2e          # run examples/three-ws-tour.workflow.json in real n8n
THREE_WS_API_KEY=... DOCKER="sudo docker" pnpm run e2e -- --ui  # same node and workflow, n8n UI on :5678
```

The dev tree is installed with pnpm because n8n's strict-mode lint rejects an `overrides` field in `package.json`, and n8n's own CLI pins packages with published advisories. `pnpm-workspace.yaml` lifts them past the advisories without touching `package.json`, and `.pnpmfile.cjs` keeps `n8n-workflow` on the zod 3 it was built for. Neither file ships.

Drop `DOCKER="sudo docker"` when your user can reach the Docker socket. `pnpm run e2e` packs the node exactly as npm would publish it, installs it where n8n keeps community nodes (`n8nio/n8n:2.49.8` by default, override with `N8N_IMAGE`), imports a credential from `THREE_WS_API_KEY` and the tour workflow, and runs it: catalog search, inspection with two rendered views, embed code, a generation that returns its job, and Job > Get.

The fixtures are real three.ws responses. `forge-draft-*.json` was recorded on 2026-11-04 and `rest-recorded.json` on 2026-11-28 with a signed-in account, with per-job manage tokens removed.

License: MIT.
