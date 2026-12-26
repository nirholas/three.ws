# Forge Workflows: chain 3D tools into one run

Forge Workflows is a visual node editor for the Forge toolchain. You place nodes on a canvas (a prompt or a photo, a generator, processing steps such as Auto-rig or Remesh, and an output such as Export), wire them together, and press **Run**. Every node calls the same production endpoint the rest of three.ws uses, so a workflow is a repeatable recipe for real work, not a simulation.

Page: [/forge/workflows](https://three.ws/forge/workflows)

## Why it exists

[Forge](./forge.md) is one box: type or drop something in, get a model out. Creators who make game props, rigged characters or printable parts repeat the same three or four steps after that, by hand, every time. Forge Workflows turns those steps into a graph you build once, save as a file, share, and run again on a new prompt or a batch of photos. A failed step does not throw away the rest: re-run from the node that failed and every finished step before it is reused.

[Workbench](./workbench.md) covers a related need with a fixed photo pipeline and a large viewport for in-browser mesh edits. Forge Workflows is the free-form graph: any order, branches, batches, and several outputs from one run.

## Quick start

1. Open [/forge/workflows](https://three.ws/forge/workflows). An empty canvas offers the templates below.
2. Pick **Text to rigged character**. Five nodes appear: Text prompt, Generate 3D, Auto-rig, Preview and Export.
3. Edit the prompt in the inspector on the right, or keep the default.
4. Press **Run** or <kbd>Ctrl</kbd>+<kbd>Enter</kbd> (<kbd>Cmd</kbd>+<kbd>Enter</kbd> on a Mac). Each card shows its state and live progress. When the run finishes, Preview shows the rigged model and Export downloads `rigged-character.glb`.

You can also link straight to a template: `/forge/workflows?template=text-rig-export`.

## Templates

| Template | Id | Chain | Needs |
|---|---|---|---|
| Photo to 3D | `image-preview` | Image → Generate 3D → Preview | A photo and a sign-in |
| Text to rigged character | `text-rig-export` | Text prompt → Generate 3D → Auto-rig → Preview and Export | A prompt and a sign-in |
| Batch photos to library | `batch-save` | For Each (photos) → Generate 3D → Preview and Save | Photos and a sign-in |
| Photo to game asset | `image-gameready` | Image → Generate 3D → Remesh → Game-ready → Preview and Export | A photo, a sign-in and $THREE |
| Model to turntable video | `model-turntable-video` | Load 3D (the sample fox) → Video | Nothing; runs on your device |
| Words to model, with a tuned reference | `text-image-model` | Text prompt → Text to image → Upscale 2x → Generate 3D (From: Photo, the prompt as its hint) → Preview | A prompt and a sign-in |

A template is a starting point. Loading one replaces the canvas (undo brings the previous graph back), and every node stays editable.

## Nodes

Ports are typed: **text**, **image** and **mesh**. A link can only join an output to an input of the same type, and the editor highlights the inputs that fit while you drag.

| Node | Takes | Gives | Calls | What it does |
|---|---|---|---|---|
| Text prompt | | text | Nothing (local) | A prompt of up to 1000 characters. |
| Image | | image | `POST /api/forge-upload` | One PNG, JPEG or WebP photo up to 8 MB, uploaded once to three.ws storage so the workflow file stays portable. Needs a signed-in account; a signed-out run gets a sign-in action. |
| Load 3D | | mesh | `POST /api/scene-glb-upload` when you upload | A public https `.glb` link, or a GLB file you upload (up to 200 MB). |
| For Each | | text or image | Nothing (local) | Repeats everything downstream once per item: up to 12 photos or 50 prompts (one per line). |
| Generate 3D | text, or image plus an optional text hint | mesh | `POST /api/forge`, then `GET /api/forge?job=` and `?progress=` | Text or photo to a textured GLB. The **Engine** list comes from the live catalog (`/api/forge?catalog=1`) with health from `/api/forge?health=1`; **Auto** picks the best free engine. **Quality** is Draft, Standard, or High for $THREE holders. In photo mode the list also offers **Your GPU (Modly)**. |
| Remesh | mesh | mesh | `POST /api/forge-remesh` | Repair, simplify or convert to triangles, quads or low-poly at a target face count. Triangle mode on a GLB keeps the UVs, materials, textures and rig, and keeps a model that is already light as it is (see [Forge](./forge.md#optimize-on-the-server-smaller-never-worse)). Triangles with Repair and simplify or Simplify only run on the API server itself, so they work even when the remesh worker is down; quads, low-poly, Repair only and Convert only need the worker. |
| Auto-rig | mesh | mesh | `POST /api/forge?action=rig` | Adds a humanoid skeleton and skin weights. |
| Segment | mesh | mesh | `POST /api/forge-segment` | Splits the model into parts (auto, connected pieces or sharp creases). |
| Stylize | mesh | mesh | `POST /api/forge-stylize` | Voxel, brick, Voronoi or low-poly restyle. |
| Game-ready | mesh | mesh | `POST /api/forge-gameready` | Retopology to a poly budget and a texture bake, delivered as an engine package (Unity, Unreal, Godot or glTF; see [Game-Ready export](./forge-gameready.md)). The card links the zip first, then the FBX when the engine uses one. The node offers an engine and quads or triangles; the Artist mesh (LATO.2) option is on the Game-ready panel in [Forge](./forge.md), not in this node. |
| Preview | mesh | | Nothing (local) | An inline 3D viewer on the card. Generate 3D and Auto-rig cards also link to the model page when the engine saved one. |
| Export | mesh | | Nothing for GLB; the browser converts STL, OBJ and PLY | Downloads the model as GLB, FBX (from Game-ready), STL, OBJ or PLY. |
| Save | mesh | | `POST /api/avatars/from-forge` or `POST /api/creations` | Saves to your library (sign-in required) or publishes to the public creations gallery. |
| Video | mesh | | Nothing on your device; `POST /api/v1/models/hero-clip` for Grok; `POST /api/scene-upload` when you press Save | Renders a camera move around the model (Turntable, Orbit and rise, Push in, Reveal) to a video. By default it renders on your device, frame exact and free; **Engine: Grok cinematic** makes a Grok Imagine Video clip from a real render of the model. See [Video](#video). |
| Text to image | text | image | `POST /api/forge-image` (`op: generate`) | Draws a reference picture from the prompt on the free image engines (the same ladder Forge uses), or on Grok Imagine when **Engine** is Grok and three.ws has it. **Shape** sets the aspect; a non-zero **Seed** redraws a close match on engines that take one. |
| Edit image | image, text (the instruction) | image | `POST /api/forge-image` (`op: edit`) | Grok applies the instruction to the image. Needs Grok. |
| Inpaint | image, text (what goes there) | image | `POST /api/forge-upload` for the mask, then `POST /api/forge-image` (`op: inpaint`) | Paint the area to change in the inspector. Grok redraws the image, and only the painted area of its answer is blended back with a feather that stays inside the mask, so every pixel outside it is identical to the input. Needs Grok. |
| Upscale | image | image | `POST /api/forge-image` (`op: upscale`) | 2x or 4x, up to 4096 px on the long edge. A Lanczos resize with light sharpening, labelled **Resize (not AI)** on the card: it adds no detail (see [Image steps](#image-steps)). |
| Guided image | image (Guide), image (Subject, optional), text | image | `POST /api/forge-image` (`op: guided`) | A new image in the style or pose of the guide. With a subject connected, Grok redraws that subject to match the guide. Needs Grok. |

Making or changing a model or an image needs a free three.ws account, so Image, the five Image-group nodes, Generate 3D, Remesh, Auto-rig, Segment, Stylize, Game-ready and a Load 3D file upload all need you signed in; a signed-out run stops at the first of them with a sign-in action. Text prompt, For Each, Load 3D from a link, Preview and Export run without one. New models are saved unlisted until you publish them.

Processing workers download the model themselves, so a model that only exists in the browser (made on your GPU, or behind an over-long link) is uploaded to three.ws storage first. The card shows "Uploading the model" while that happens.

### Image steps

The Image group (Text to image, Edit image, Inpaint, Upscale, Guided image) lets a graph make and tune its own reference picture before **Generate 3D** turns it into a model: set Generate 3D's **From** to Photo and connect an image step to its Image input. An image step passes on the same thing an uploaded photo does, so Generate 3D sends the identical request either way. Each card shows the picture (click it for full size), its size, the engine that made it, and **Download image**.

- **One endpoint.** Every image step is one `POST /api/forge-image` on your own per-account allowance (60 steps an hour). It never goes through the paid `/api/v1/ai/image` funnel. The free image engines pace the whole service (roughly one picture per 45 seconds when only the keyless engine is up); a stated wait shows as a countdown on the card and is retried once on its own, like Generate 3D.
- **Grok.** Edit image, Inpaint and Guided image need Grok Imagine. They run on your own xAI key, saved under Provider keys at `/dashboard/account` (xAI bills it to you), or, while Grok is tested in house, on the three.ws key for internal accounts only (`xaiKeyFor` in `api/_lib/xai-access.js`). Anyone else gets `503 image_unavailable` with where to save a key, before any allowance is spent, and a saved key xAI refuses answers `422 xai_key_refused`. The page asks `GET /api/forge-image?access=1` whether Grok runs for you (`{ grok, key: "byok" | "platform" | null, message }`, never cached) and uses that in place of the public catalog's `grok_image` flag; a saved workflow run headless is judged the same way for its owner. When Grok does not serve you, the palette marks these three **Offline** and preflight blocks them with where to save a key, before anything is spent. Text to image with **Engine** set to Grok draws on the free engines when no key serves you, and says so on the card.
- **Inpaint masks.** The painter in the inspector draws over the image arriving on the node's Image input (an uploaded photo at once, a made image after its step has run). Brush and Erase, a size slider (keyboard operable; <kbd>[</kbd> and <kbd>]</kbd> while the canvas has focus), <kbd>E</kbd> to switch between Brush and Erase, Undo (<kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>Z</kbd> on the canvas), Clear, and touch drawing. The mask is stored in the workflow as a small black-and-white PNG (white = change here), so a saved or exported workflow keeps it; it is uploaded once when the step runs.
- **AI label.** Every picture a model draws carries the machine-readable "made by AI" mark ([AI safety](./ai-safety.md)). Upscale keeps the mark on an image that had it and adds none to your own photo.
- **Upscale is a resize, on purpose.** An AI super-resolution model was measured on 2026-12-19 on this repo's server stack (onnxruntime-node, CPU): Real-ESRGAN General x4v3 (BSD-3-Clause, Qualcomm AI Hub ONNX export, 4.8 MB, fixed 128 px tiles) cost 0.74 CPU-seconds per tile and Swin2SR lightweight x2 (Apache-2.0, `Xenova/swin2SR-lightweight-x2-64`, 8 MB) 1.9 CPU-seconds per tile, so one 1024 px image is about 75 CPU-seconds even with the faster model (about 190 s of wall time on 4 threads of an AMD EPYC under load). The production host has 2 OCPU shared with the whole site, so the step ships as a labelled Lanczos resize and an AI upscaler waits for a GPU host or a budget decision.
- **Agents.** The same steps run headless: a saved workflow run through `POST /api/workflows/<id>/run` (or the `run_workflow` MCP tool) executes these nodes on the server (a provider wait becomes a pending step retried on a later check; after five busy answers in a row, or twenty pacing waits, the step stops and says why), and any signed-in caller or API key can call `POST /api/forge-image` directly (`op`, `prompt`, `image_url`, `mask_url`, `guide_url`, `scale`, `provider`, `aspect_ratio`, `seed`; answers `{ image_url, engine, engine_label, model, width, height, notice? }`, or `invalid_input`, `rate_limited` with `retry_after` (and `queued: true` when a provider is pacing), `image_unavailable`, `xai_key_refused`, `content_refused`). One Grok edit on its own is `POST /api/forge-image-edit { instruction, image_urls, aspect_ratio? }`.
- **Proving Grok live.** With `GROK_API_KEY` set on the server and an API key from an internal (admin) account, or any account with its own xAI key saved, one command proves the Grok steps end to end (one paid edit): `curl -s https://three.ws/api/forge-image -H "authorization: Bearer $THREEWS_API_KEY" -H 'content-type: application/json' -d '{"op":"edit","prompt":"make the lantern glass blue","image_url":"https://three.ws/og-image.png"}'` answers `200` with `"engine":"grok"`. Without the key the same call answers `503 image_unavailable`, and xAI itself answers a keyless request with `401 unauthenticated:no-credentials` (checked 2026-12-19).

### Video

The Video node turns a model into a short clip with one of four camera moves: **Turntable** (one seamless revolution that loops), **Orbit and rise** (one full orbit that climbs from eye level to a high three-quarter view), **Push in** (a straight dolly from a wide frame to a close three-quarter view) and **Reveal** (rises from below the horizon into the hero angle).

- **Your device (the default).** The clip is rendered in your browser by the same renderer and encoder as Forge's **Reel** button (`src/forge-reel.js`): every frame is drawn at a fixed 30 fps timestep, so a slow machine writes the same file as a fast one. Before the first frame the move is framed to the model: the renderer measures the model's on-screen box across the whole move and sets one distance at which it fills about 78% of the frame at its widest angle, so nothing crops and a turntable never breathes in and out. Lengths are 4, 8 or 12 seconds, in 16:9, 1:1 or 9:16. The output is an MP4 (H.264 where the browser has an encoder, otherwise HEVC, VP9 or AV1 in MP4), or a real-time WebM recording on a browser without WebCodecs; the card names the format, the frame count, the size and the file size. The card shows real frame progress ("Rendering frame 48 of 120"), then a player, **Download** and **Save to three.ws**. Nothing is uploaded until you press Save, which stores the clip through `POST /api/scene-upload` (sign-in required) and links it.
- **Grok cinematic.** A real render of the model becomes the first frame of a Grok Imagine Video clip through the [hero clip](./hero-clips.md) endpoint, in 4, 6, 8 or 10 seconds. A model that only exists in the browser is uploaded first, like the other server steps. Moves map to hero-clip presets: Turntable to `turntable`, Push in to `hero_push_in`, Reveal to `product_reveal`; Grok has no orbit-and-rise move, so that one asks for the turntable and the card says so. The card shows the job's state while Grok works, then the stored clip, **Download MP4** and **Open clip page**. Clips count toward your daily hero-clip limit.
- **When Grok cannot take the clip.** If three.ws has no Grok video key or your account is outside the team while Grok video is in internal testing (both `503 clips_unavailable`), the video service is down, or you are signed out (`401`), the node renders the same move on your device at the length you picked and the card says "Grok video is not available here; rendered on your device" (or asks you to sign in). A refusal of the clip itself (content policy, a busy service) fails the step with the reason and Retry.
- **Headless runs and agents.** A saved workflow run by API or MCP renders Video steps set to Grok cinematic on the server; a step set to your device is refused at preflight, because its encoder runs in a browser. Agents can also call the 3D Studio MCP tool `render_model_video` ([3D Studio MCP](./mcp-3d-studio.md)).
- **Proving Grok live.** With `GROK_API_KEY` set on the server and an API key from an internal (admin) account, one command starts a real clip (one paid generation): `curl -s https://three.ws/api/v1/models/hero-clip -H "authorization: Bearer $THREEWS_API_KEY" -H 'content-type: application/json' -d '{"glb_url":"https://three.ws/avatars/fox.glb","preset":"turntable","duration":4,"tier":"lite"}'` answers `202` with a `poll_url`; `GET` that URL with the same header until `status` is `done`. Without the key the same call answers `503 clips_unavailable` with the turntable fallback.

### Your GPU (Modly)

[Modly](./modly.md) is a free desktop app that runs open image-to-3D models on your own graphics card. Pick **Your GPU (Modly)** as the Generate 3D engine and press **Connect Modly** in the inspector. The page only contacts `localhost` after that click, so the browser's local network permission prompt appears when you expect it, never on page load. The inspector then lists the models installed in Modly. A Modly step costs nothing and never leaves your computer until a later step needs the model on a server.

## Running

### Preflight

Before anything runs, the graph is checked and every problem is listed on the node it belongs to, in plain words:

- a required input with nothing connected ("Auto-rig needs a mesh connected to Model");
- a link between ports of different types;
- a loop of links (repeat steps with For Each instead);
- a node with a missing setting, such as an empty prompt or no photo;
- a processing step (Remesh, Auto-rig, Segment, Stylize or Game-ready) whose worker this site does not have right now (a Remesh set to Triangles with Repair and simplify or Simplify only runs without one, and the message on any other Remesh setting says to pick those), read from the live catalog's tools map (`GET /api/forge?catalog=1`, the same map the main Forge page uses to hide those tools). Remove the step, or link the next step to the one before it, and the rest runs. This is checked before the run, so a graph never spends a generation only to stop at a step that could not work. When the catalog cannot be read, every step stays runnable and the endpoint's own answer is shown;
- a For Each nested inside another, or a node fed by two For Each nodes;
- warnings that do not block a run, such as a For Each with nothing after it.

**Run** stays disabled while there are blocking problems. Click an issue to jump to its node.

### States

Every node card carries one of these states:

| State | Meaning |
|---|---|
| Pending | Waiting for the steps before it. |
| Running | Working now. The bar shows real progress from the server; when the server only knows an estimate, the percentage is marked with `~`, and once a job passes its estimate the card says "taking longer than usual" instead of guessing. |
| Done | Finished. "Served from cache" means the result was reused from an earlier run. |
| Failed | The step failed. The card says why in the same words the main Forge page uses, and what to do: retry, sign in, switch engine, or wait out a stated time. |
| Skipped | Not run, because a step before it failed. The card and the result panel name that step ("Skipped: Generate 3D failed. Retry it and this step runs next."), and **Show Generate 3D** jumps to it. |
| Cancelled | You pressed Cancel (or <kbd>Esc</kbd>) while it was pending or running. |

Branches are independent: if Auto-rig fails, an Export wired straight to Generate 3D still runs.

### When an engine refuses a step

Every step calls the same endpoints as the main Forge page, so a refusal reads the same in both places. The wording comes from the shared throttle classifier (`src/forge-throttle.js`) and the shared copy table (`src/forge-errors.js`):

- **A place in line for the image step.** When the shared image step is saturated, a text prompt is given a place in line instead of a job. The step keeps it, the same way the main Forge page does: the card shows the position and the server's own wait ("You're next in line. Starts in about 25 seconds."), the page checks in as often as the server asks, and the generation is submitted again the moment it is your turn. A place that lapses because check-ins stopped reaching Forge is rejoined up to three times. Cancel gives the place to the next person.
- **The provider is pacing requests** (an upstream 429, the free engines at capacity). This is never blamed on you. When the provider states a wait of 180 seconds or less, the step waits it out once on its own, with a live countdown on the card ("Engine busy. Retrying automatically in 42s"). If it is still refused after that one retry, the card says so and offers Retry. Longer waits are left to you.
- **Your own allowance** says so, says nothing was charged, and shows when it resets. It never retries on its own. Signed out, it also offers Sign in.
- **The paid daily cap** points at midnight UTC and at the free engines, which stay open.
- **An engine that is offline** names the engines that can take the request ("Set the Generate step's Engine to TRELLIS (self-host) or TripoSG, or Auto") and offers no countdown, because waiting would hit the same refusal.
- **An offline rig worker** reads the same on the Auto-rig step: the worker cannot be reached, retrying will not help until it is back, and your model is unchanged. No countdown or automatic retry is offered.
- **A free engine at capacity that the server can route around** suggests switching engine instead of waiting.
- **Credits, $THREE holder perks, keys and unusable photos** keep their own sentence and button.
- Server text that names a host, a vendor or a stack frame is never shown. A job that fails with such text says "The engine stopped before it finished" instead.

The Retry button states any wait in readable units ("Retry (wait ~2:05)").

### Re-running and the cache

Each finished step is cached for as long as the tab is open, keyed by its settings and everything upstream of it.

- **Run** reuses every step whose inputs and settings have not changed, so editing only the Export file name and pressing Run does not regenerate the model.
- **Retry** on a failed card re-runs from that node and reuses everything before it.
- When a run ends with a failure, the message names the step, the reason and the one next step. That is usually **Retry failed**, which becomes the main toolbar button. When a retry would only be refused again, the failed card's own button leads instead: **Sign in**, or **Generate on your computer instead** when no free engine can take the job.
- **Cancel** stops the run where it is. Pressing **Run** again resumes it: finished steps are reused, and only the cancelled and pending ones run.
- **Run fresh** ignores the cache and runs every step again.
- Changing a setting invalidates that node and everything downstream of it.

### For Each

For Each follows the loop semantics of Modly's workflow runner. Everything downstream of a For Each runs once per item, in order, and each item's chain is independent: if item 2 of 5 fails, items 3 to 5 still run, the card shows `3/5`-style counts, and Retry re-runs only the item that failed. Steps that are not downstream of the loop run once. Loops cannot be nested.

## Saving and sharing

- **Autosave.** The current graph is saved in this browser as you edit (`localStorage`, key `forge-workflows:v1:current`). If storage is blocked, the editor still works and the header says the graph is not being saved.
- **Export** downloads the graph as a `.json` file. **Import** loads one. Run results are not part of the file.
- **Save to account** stores the graph on your three.ws account so it opens on any device and runs headless by id. See [Save to your account](#save-to-your-account).

The file format:

```json
{
  "kind": "three.ws/forge-workflow",
  "version": 1,
  "name": "Text to rigged character",
  "nodes": [
    { "id": "t_prompt", "type": "prompt", "x": 40, "y": 120, "params": { "text": "a friendly cartoon robot" } },
    { "id": "t_gen", "type": "generate", "x": 320, "y": 120, "params": { "mode": "text", "engine": "auto", "tier": "draft" } },
    { "id": "t_exp", "type": "export", "x": 600, "y": 120, "params": { "format": "glb", "filename": "robot" } }
  ],
  "edges": [
    { "id": "e1", "from": { "node": "t_prompt", "port": "text" }, "to": { "node": "t_gen", "port": "prompt" } },
    { "id": "e2", "from": { "node": "t_gen", "port": "mesh" }, "to": { "node": "t_exp", "port": "mesh" } }
  ]
}
```

Import validates the file: it must have this `kind`, a `version` no newer than the page understands, unique node ids of at most 80 characters, known node types, and at most 200 nodes and 600 links. Links to nodes that are not in the file are dropped, and preflight flags any link to a port a node does not have. Settings missing from a node take their defaults, so an older file keeps loading.

A file is data, never code. Fields the format does not define are dropped (on the file, on each node, on each link), settings outside a node's declared list are dropped, every setting is coerced to its declared type and range (a bad choice falls back to the default, a photo URL must be `https:`), positions are clamped, the name is cut to 120 characters, and a link id that is oversized or not a string is replaced with a fresh one.

## Save to your account

Press **Save to account** in the toolbar. Signed out, the panel offers **Sign in** and **Create a free account**, and your graph stays saved in this browser meanwhile. Signed in, it saves the canvas and shows the workflow id.

- **Who can open it.** Private (only you, the default), Unlisted (anyone with the link can open a copy) or Public. Only the owner can run a saved workflow or change it, whatever the setting.
- **Unsaved changes.** The toolbar button gets a green dot when the canvas matches the saved copy and an amber one when it has edits that are only in this browser. **Save changes** updates the same workflow; runs always use the saved version.
- **Your saved workflows.** The panel lists them, newest change first, with **Open** (loads it onto the canvas, undoable) and **Delete** (asks once more). An account holds up to 200; a save past that is refused with a message that says to delete one.
- **Link to one.** `/forge/workflows?workflow=<id>` opens a saved workflow. For its owner it opens linked, so the next save updates it; anyone else gets a copy they can save to their own account.
- **When a save fails** the panel says why and how to recover: an ended session offers Sign in, a full account says to delete one, anything else offers **Try again**. The graph is never lost, because it is still saved in the browser.

Loading a template, importing a file or clearing the canvas unlinks it, so the next save makes a new workflow instead of overwriting the old one.

The endpoint behind the panel is `/api/workflows` (session or an API key; writes need `avatars:write`):

| Request | Does |
|---|---|
| `GET /api/workflows?mine=1` | Your saved workflows, newest change first. |
| `GET /api/workflows?id=<id>` | One workflow: yours, or anyone's that is unlisted or public. Includes `mine` and `inputs` (its input nodes). |
| `POST /api/workflows` `{ "graph", "name", "visibility", "id"? }` | Save (201) or, with your own `id`, replace (200). The graph is screened exactly like an imported file. |
| `DELETE /api/workflows?id=<id>` | Delete one of yours. |

## Run by API

A saved workflow runs on the server with no browser open. The panel's **Run by API** section shows these commands with the real id and your saved inputs filled in, each with a copy button. Use an API key from [Account, API keys](https://three.ws/dashboard/api-keys); new keys carry `avatars:write`, which running needs.

```bash
curl -X POST https://three.ws/api/workflows/<workflow_id>/run \
  -H "Authorization: Bearer $THREE_WS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"inputs":{"t_prompt":{"text":"a brass lantern"}}}'
```

`inputs` is optional. Keys are input node ids (the panel and `GET /api/workflows?id=` list them): `{ "text" }` for a Text prompt, `{ "image_urls": [...] }` for an Image (https links), `{ "glb_url" }` for Load 3D, and `{ "text" }` (one prompt per line) or `{ "image_urls" }` for For Each. Each value is screened like a typed setting; anything left out uses what is saved.

Answers:

- **202** with the run: `run_id`, `status` (`running`, `done`, `failed`, `cancelled`), `steps` (each with `node`, `label`, `state`, `progress`, `message`, `outputs`, and on failure `error` with its `code`, `message` and `actions`), `outputs` (every result link: `kind` `glb`, `file` or `link`, `url`, `filename` or `title`), `poll_url`, `cancel_url` and `next_poll_seconds`. A short workflow can already be `done` here.
- **422** `preflight_failed` with `issues`: the same sentences the page shows on the canvas, such as a step whose worker this site does not have.
- **429** `too_many_runs` when three of your runs are still going. **404** when the workflow is not yours.

Then poll until the status is final:

```bash
curl https://three.ws/api/workflows/runs/<run_id> \
  -H "Authorization: Bearer $THREE_WS_API_KEY"
```

Each check moves the run forward for a few seconds: it collects finished GPU jobs and starts the next steps, and answers with the same shape. A read-only key sees the run without moving it. `POST /api/workflows/runs/<run_id>/cancel` stops it.

How a headless run behaves:

- **Same steps, checks and allowance as the page.** It replays the page's own runner and preflight, calls the same endpoints, and each step that makes or edits a model counts against your account's allowance exactly as on the page.
- **Nothing is done twice.** A finished step is kept by its settings and inputs, a submitted job is collected rather than resubmitted (each submit carries an idempotency key), and a run that stops halfway (a deploy, a crash) resumes from the last finished step on the next check. Two checks at once cannot both work on the same run.
- **A failed step is not retried on its own.** Its message says why and what to change; run the workflow again after the fix and only what is left runs.
- **Not on the server:** "Your GPU (Modly)" runs only in a browser next to Modly, and the Video node's own engine renders on your device (its Grok engine runs headless). Preflight names either one instead of starting.

Live check (no generation, no edit call): `node scripts/workflow-run-live-check.mjs` saves Load 3D (the live sample fox), Preview and Export, runs it through the real handler on a throwaway database with every step call going to three.ws, checks the output link, and shows the live catalog's refusal of a quad Remesh step. With a deployed endpoint and a key: `THREE_WS_API_KEY=sk_live_... node scripts/workflow-run-live-check.mjs --base https://three.ws --workflow <id>`.

## Run from MCP

Three tools run saved workflows on the free 3D Studio servers (`/api/mcp-studio`, `/api/mcp-grok`) and the 3D MCP server (`/api/mcp-3d`, no per-call price). All three need a signed-in account; one implementation serves every server.

| Tool | Does |
|---|---|
| `list_workflows` | Your saved workflows with their ids, step counts and input nodes. |
| `run_workflow` | `{ "workflow_id", "inputs"? }`: starts a run and moves it as far as it gets in about 20 seconds. Answers with the run (as above) and a text summary with every output link, or the preflight issues. |
| `workflow_run_status` | `{ "run_id" }`: moves the run forward and answers with its state. Call it after `next_poll_seconds` until it is done. |

```json
{ "name": "run_workflow", "arguments": { "workflow_id": "<workflow_id>", "inputs": { "t_prompt": { "text": "a brass lantern" } } } }
```

**From Grok.** With three.ws connected to Grok (see [Grok](./grok.md)), ask: "Run my saved three.ws workflow `<workflow_id>` and give me the output links when it is done." Grok calls `run_workflow`, then `workflow_run_status` until the run is done, and answers with the links. Over the xAI Responses API the same thing is one request with a remote MCP tool pointed at `https://three.ws/api/mcp-grok`, the three.ws key in its `headers` as `Authorization: Bearer <key>`, and `allowed_tools` set to the three tools:

```bash
THREE_WS_API_KEY=sk_live_... npm run e2e:xai-mcp -- --workflow <workflow_id> --inputs '{"t_prompt":{"text":"a brass lantern"}}'
```

It passes when Grok called `run_workflow`, the run reached `done`, and the answer repeats an output link the server returned. Without an xAI key it sends the exact request with no credentials (and without the three.ws key) and stops at xAI's documented answer, recorded 2026-12-19:

```
xAI answered HTTP 401: {"code":"unauthenticated:no-credentials","error":"No credentials presented."}
PASSED (no key): the endpoint, the auth header slot and the body shape reach xAI and stop at its documented 401.
```

**Internal check with a real Grok model, nothing exposed.** The remote MCP request above needs the tools deployed at a public URL, because xAI's cloud calls it. `scripts/grok-workflow-local-e2e.mjs` keeps every three.ws side on the machine running it: it saves a Load 3D (the live sample fox), Preview and Export workflow to a throwaway database, gives Grok the three tools as client-side functions through the Responses API, and runs each call Grok makes through the real `/api/mcp-grok` dispatcher as a throwaway signed-in account. The run spends no generation and no edit call; only the Grok turns are paid. Internal use only: run it on your own machine with the key in its environment, never on a shared host.

```bash
node --env-file=$HOME/.config/xai/env scripts/grok-workflow-local-e2e.mjs            # live, about $0.01 on grok-4.7
node scripts/grok-workflow-local-e2e.mjs --dry-run                                    # print the request, send nothing
```

Each live run writes an evidence file to `reports/grok-workflow-local-e2e/` (gitignored, or `--evidence <path>`): every xAI response with its id, model, timestamp and usage as xAI returned them, every tool call with the server's answer, and the verdict. The response ids are what xAI can confirm on its side.

Recorded 2026-12-19 on grok-4.7: Grok called `list_workflows`, then `run_workflow` once; the run finished in that call, and the answer was "Your **Fox to GLB** workflow finished successfully. Download: https://three.ws/avatars/fox.glb". Three turns, 6,996 input and 333 output tokens, $0.0083.

## Keyboard

| Keys | Action |
|---|---|
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>Enter</kbd> | Run the workflow |
| <kbd>Esc</kbd> | Cancel a run, or clear the selection |
| <kbd>Delete</kbd> / <kbd>Backspace</kbd> | Remove the selected nodes or link |
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>Z</kbd> | Undo |
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> or <kbd>Ctrl</kbd>+<kbd>Y</kbd> | Redo |
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>D</kbd> | Duplicate the selection |
| Arrow keys | Nudge the selected nodes (hold <kbd>Shift</kbd> for bigger steps) |
| <kbd>Ctrl</kbd>+scroll | Zoom at the pointer |
| Two-finger pinch | Zoom at the fingers on a touch screen (drag with two fingers to pan) |

Nodes are reachable with <kbd>Tab</kbd>, and the palette works by click as well as by drag. Ports are wired from the keyboard in the inspector: select a node and each input under **Inputs** lists the outputs that fit it. A palette step whose worker this site does not have is marked **Offline** and cannot be added.

## On a tablet

Between 761px and 1024px wide the palette becomes a scrolling strip above the canvas, so the canvas keeps the full width. In landscape the settings panel sits beside the canvas; in portrait it moves below it. Pinch to zoom and drag nodes with a finger.

## On a phone

At 760px wide or less the canvas gives way to a read-only list of the steps in run order, with a **Workflow** picker at the top for switching templates. Each step shows its state and progress, the inputs a run needs (the prompt, the photos, the For Each list, a Load 3D link) stay editable, and a **Run workflow** button sits at the bottom. Open a template link such as `/forge/workflows?template=image-preview` on a phone to run it with your camera roll. Building and rewiring graphs needs a wider screen.

## Lineage

The For Each loop semantics, the typed-port model and the idea of a local-GPU generator node are adapted from [Modly](https://github.com/lightningpixel/modly) (MIT License, Copyright (c) 2026 Lightning Pixel). The modules that carry that design state the attribution in their headers. The editor itself is written for three.ws in plain JavaScript with an SVG link layer. Existing node-editor libraries were evaluated first: Drawflow has had no release since 2024 and has no typed sockets or undo, Rete v2 needs a framework renderer plugin, LiteGraph draws to a canvas with no accessibility tree, and BaklavaJS is built on Vue. None fit a vanilla Vite page that must be keyboard and screen-reader friendly.

## Code map

| File | Role |
|---|---|
| `pages/forge-workflows.html` | The page shell. |
| `src/forge-workflows/main.js` | Boot, toolbar, autosave, keyboard, phone layout. |
| `src/forge-workflows/account.js` | Save to account, the Run by API examples, the saved list and `?workflow=<id>`. |
| `api/workflows.js`, `api/_lib/forge-workflows-store.js` | Saved workflows (list, read, save, delete) and the run routes; tables `forge_workflows` and `forge_workflow_runs`. |
| `api/_lib/workflow-runner/runs.js`, `advance.js`, `server-executors.js` | Headless runs: input overrides, server preflight, the leased advance that replays the page runner, and each node's server-side calls. |
| `api/_lib/workflow-runner/agent-tools.js` | `list_workflows`, `run_workflow` and `workflow_run_status`, shared by every MCP server that lists them. |
| `src/forge-workflows/graph.js` | Pure graph model: preflight, topological order, For Each plan, serialization. |
| `src/forge-workflows/runner.js` | Scheduler: states, progress, cancel, cache, re-run from a node. |
| `src/forge-workflows/node-types.js` | The node registry (ports, settings, checks). |
| `src/forge-workflows/executors.js` | The network side of each node. |
| `src/forge-workflows/line.js` | Keeps a Generate step's place in line for the image step and resubmits on its turn, using the main page's `src/forge-line-wait.js`. |
| `src/forge-workflows/errors.js` | Turns an endpoint refusal into the step's message, wait and buttons, using the main page's shared copy. |
| `src/shared/node-canvas/view.js` | Zoom limits, zoom-around-a-point, fit-to-box, the wire curve and the two-finger pinch math, shared with the Scene Studio material canvas. |
| `src/forge-workflows/editor.js` | Canvas, nodes, links, pan, zoom and pinch. |
| `src/forge-workflows/inspector.js` | The settings panel. |
| `src/forge-workflows/results.js` | Preview viewer, video player, result links and card actions (Save on a rendered video). |
| `src/forge-workflows/ui.js` | Small DOM helpers shared by the editor, inspector and page. |
| `src/forge-workflows/templates.js` | The templates. |
| `src/forge-workflows/image-nodes.js`, `src/forge-workflows/image-executors.js`, `src/forge-workflows/mask-painter.js` | The Image nodes: definitions and the request and result mapping shared with the headless runner, the page executors, and the Inpaint mask painter. |
| `api/forge-image.js`, `api/_lib/forge-image-steps.js`, `api/forge-image-edit.js` | The image-step endpoint (ladder, Grok, inpaint composite, resize) and the shared Grok edit endpoint. |
| `api/_lib/workflow-runner/image-steps.js` | The Image nodes in headless runs. |
| `src/forge-workflows/video.js` | The Video node's moves, lengths, Grok preset mapping, hero-clip request and fallback rules, shared by the page executor and the headless runner. |
| `src/forge-reel.js` (`renderReelVideo`) | Renders one camera move of a model to a video in the browser, for the Video node; the Reel dialog on /forge uses the same encoder. |
| `tests/forge-workflows-video.test.js`, `tests/forge-reel-presets.test.js` | The Video node's settings, Grok mapping and request body, the 503 and 401 fallbacks, the deferred upload, and the camera paths. |
| `tests/forge-workflows-image-nodes.test.js`, `tests/api/forge-image.test.js`, `tests/api/forge-image-edit.test.js` | The Image nodes' requests, outputs, cards and headless runs; every image op on real pixels, including the unmasked-pixels-identical inpaint check. |
| `tests/forge-workflows-graph.test.js`, `tests/forge-workflows-runner.test.js`, `tests/forge-workflows-errors.test.js`, `tests/forge-workflows-viewport.test.js`, `tests/forge-workflows-line.test.js`, `tests/forge-workflows-gameready.test.js`, `tests/forge-workflows-save-auth.test.js` | Unit tests for the graph, preflight (including steps the server cannot run) and import screening, the runner (skip reasons, throttle waits, cancel and resume), the refusal wording, pinch zoom, keeping a place in line, the Game-ready engine package, and sign-in on a signed-out save. |
| `tests/api/workflows-store.test.js`, `tests/api/workflow-runs.test.js`, `tests/mcp-workflows.test.js` | Saving and visibility, headless runs (preflight, inputs, resume after a crash, leases, cancel, owner-only), and the MCP tools on every server. |
| `scripts/forge-workflows-account-check.mjs`, `scripts/workflow-run-live-check.mjs` | Browser check of the account panel against a dev server, and the live run check above. |
| `tests/e2e/forge-workflows-phone.spec.js` | Browser check of the phone step list (`E2E_PORT=4149 npx playwright test tests/e2e/forge-workflows-phone.spec.js` against a running dev server). |

Related: [Forge](./forge.md), [Workbench](./workbench.md), [Modly](./modly.md), [How Forge works](./how-forge-works.md).
