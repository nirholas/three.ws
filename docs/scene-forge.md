# Scene Forge

Describe a scene in a sentence, or drop in a photo, and get a live, interactive 3D scene. A model writes it as a Three.js script, and Google's [three-live](https://github.com/google/three-live) compiler checks it before anyone sees it. Every scene you see has compiled and exported. You get a GLB for the web, a USDZ for iPhone AR, a play link that carries the whole scene, and a scene page where you can refine it in words, edit it with AI or by hand, simulate its physics and play it step by step.

- **Page:** [three.ws/scene-forge](https://three.ws/scene-forge), with each scene at `/scene-forge/<id>`
- **Player:** `/scene-forge/play#s=z:...` (the scene lives in the link) or `/scene-forge/play?scene=<id>`
- **API:** `POST /api/scene-forge` and `GET /api/scene-forge` (below)
- **MCP:** twelve tools on the [3D Studio server](./mcp-3d-studio.md), from `scene_forge_generate` to the `three_live_gym_*` loop
- **Compiler:** [workers/three-live](../workers/three-live/README.md), Google's `three-live-cli` in a sandboxed Cloud Run service

## How a scene is made

1. **Write.** A coding model writes a three-live scene script: plain Three.js against the predefined `THREE`, `scene` and `camera` globals, with interactivity, physics and XR traits declared on `userData`. The writer is the CAD Forge model ladder ([`api/_lib/cad/writer.js`](../api/_lib/cad/writer.js)), billed under the tool name `scene-forge`. Its system prompt is Google's scene guide ([`api/_lib/scene-forge/three-live-guide.md`](../api/_lib/scene-forge/three-live-guide.md)).
2. **Compile.** The [three-live worker](../workers/three-live/README.md) validates the script in a sandbox. When it is valid, one CLI session renders a four-view contact sheet and a hero frame, exports GLB and USDZ, and encodes a play link. The contact sheet is the compiler's annotated debug view (reference grid, bounding boxes, node names). The hero frame is a clean render from the scene's own camera with no grid, labels or overlays, because it is the gallery thumbnail and the share image.
3. **Repair.** If the compiler rejects the script, its real TL diagnostics (code, message, node) go back to the model, which rewrites it. This repeats up to three times inside a 270-second budget.
4. **Polish.** A script that compiles but draws a flawed scene (meshes off screen, floating, unlit, overlapping: codes TL2xx and TL301 to TL306) gets one polish round. The first build stays the answer if the polish does not improve it. Contrast hints (TL6xx) and info notes appear on the page but never cost a round.
5. **Save.** The script, the compiler's scene summary, its diagnostics and the five files are stored, and the scene gets a permanent page.

The page streams each stage as it happens, including how many diagnostics a repair is addressing. If the model ladder or the compiler is unreachable, you get a clear 503 and no scene. A scene is never made up.

**From a photo:** `from_image` runs three-live's own image reconstruction (`three_live_from_image`), which asks a vision model to lay the photo out as a scene script. That script then goes through the same compile and save steps.

## The scene page

`/scene-forge/<id>` runs the compiled scene in the `<three-live>` element with every plugin loaded: the domain kits (architecture, electronics, industrial, mechanical, science), procedural geometry, animation, CAD and the AI editing plugin.

- **Live or sheet.** Switch between the running scene and the compiler's annotated four-view contact sheet. Tap a mesh to see its name.
- **Downloads.** GLB, USDZ, the script (`.js`), the hero image and the contact sheet. The USDZ is wired as the element's `ios-src`, so **View in AR** opens Quick Look on iPhone, Scene Viewer on Android and WebXR elsewhere.
- **Share.** Copy the link, show a QR code, use the system share sheet, or open the standalone player.
- **Refine in words.** "Make the table round and add a second lamp" generates a child scene from this one. Each refinement is linked to its parent (shown as lineage on both pages).
- **AI edit.** Describe a change and three-live's `editScene` rewrites the script in the browser through the [AI proxy](#ai-proxy). The edit runs live right away. **Undo** steps back through your edits, and **Save** stores the result as a new version.
- **Code.** The full script in an editor (Tab indents, Ctrl+Enter runs, Ctrl+S saves). **Run** reloads the live view, **Validate** runs the compiler and refreshes the diagnostics, metrics and node list, and **Save as version** compiles and saves it as a child scene. **Revert** restores the saved script.
- **Diagnostics, metrics and nodes.** The compiler's TL findings sorted by severity, the mesh, vertex, material and light counts, and every named node with its XR traits and interactivity events.
- **Simulate.** Runs the physics for up to 60 seconds with an optional action (tap, push, impulse, move character) on a node you pick. You get the score, objectives, events, how far each body moved and a filmstrip.
- **Play (gym).** Starts a closed-loop episode on the scene and steps it 30 ticks (half a second) per press, rendering each observation. The panel offers what the scene supports ([src/scene-forge/gym-plan.js](../src/scene-forge/gym-plan.js)): a character is walked with the direction pad (`moveCharacter`), a node with an `onSelect` behavior gets a Tap button (`select`), and Advance 0.5 s steps any scene with no action so its physics can be watched. The gym accepts only `select`, `explode`, `sendEvent`, `damage`, `heal` and `moveCharacter`; `push` and `impulse` are simulator actions.

The home page has the prompt form, the photo intake (file picker, drag and drop, or paste; PNG, JPEG or WebP up to 12 MB), example prompts and a searchable gallery of recent scenes.

## The player

`/scene-forge/play` is a full-screen player for sharing. A link made by the compiler (`#s=z:<deflated base64>`) carries the entire script, so it works even if the scene was never saved. `?scene=<id>` opens a saved scene and adds its USDZ for Quick Look AR. On a headset browser, **Enter VR** reopens the scene in Google's `<xr-live>` WebXR player with hand tracking and locomotion. **Remix** carries the script into the Scene Forge editor, where you can save it as your own scene, linked to the original.

Damaged links, links with no scene, unknown ids and scripts that fail at runtime each get their own explanation and a way forward.

## Sandboxing

Scene scripts are untrusted: they come from a model or from whoever wrote the link. Two layers apply.

- **In the browser:** the element runs with `sandbox="iframe"`, which loads `/three/live/three-live-sandbox.html` (copied from the `three-live` package at build time by [scripts/copy-three-decoders.mjs](../scripts/copy-three-decoders.mjs)) in an opaque-origin iframe. The script runs in a blob worker inside it. The page keeps its strict policy. Only that one file gets a policy with `'unsafe-eval'` (a dedicated route in `vercel.json`), and it has no network, image, font or frame access. The element's `capabilities` attribute grants scripts, the AI plugin and same-origin network only.
- **On the server:** the worker runs each CLI call in QuickJS with loop and memory quotas, inside fresh network, PID, IPC, UTS and mount namespaces, as an unprivileged uid with no capabilities, under `prlimit`, with a clean environment. See [workers/three-live/README.md](../workers/three-live/README.md#isolation).

## HTTP API

All writes are `POST /api/scene-forge` with a JSON body and an `action`.

- `generate`: `{ prompt, parentId?, stream? }` writes and compiles a scene. With `parentId` it refines that scene. Answers `201 { scene, attempts }`.
- `from_image`: `{ image: "data:image/png;base64,...", prompt?, stream? }` reconstructs a scene from a photo. Same answer.
- `compile`: `{ code, parentId?, prompt? }` compiles and saves a hand-written script with no model. Answers `{ ok: true, scene }`, or `{ ok: false, stage, validation, error }` with the diagnostics when the compiler rejects it. The title comes from the script's `// title:` line, else the parent's title plus "(edited)", else the first words of `prompt`, else the scene's three largest named meshes on screen (floors, walls and generated `Node_3` style names are skipped).
- `tool`: `{ name, arguments }` runs one read-only compiler tool on a script: `three_live_validate`, `three_live_render`, `three_live_sim` or `three_live_link`.
- `gym_reset`: `{ sceneId | code, includeFrame? }` starts an episode and answers `{ sessionId, observation, frame }`.
- `gym_step`: `{ sessionId, actions, ticks?, includeFrame? }` advances it and answers `{ observation, frame, steps }`. `actions` may be empty to let physics run.
- `gym_close`: `{ sessionId }` ends it.

With `stream: true`, `generate` and `from_image` answer `text/event-stream`: `stage` events (`writing`, `building`, `repairing`, `polishing`, `built`, `saving`), then one `done` with `{ scene, attempts }` or one `error` with `{ status, error, message }`.

Reads:

- `GET /api/scene-forge?id=<uuid>` returns `{ scene, lineage: { parent, children } }`.
- `GET /api/scene-forge?id=<uuid>&format=js` downloads the script.
- `GET /api/scene-forge?list=recent&q=&limit=` returns `{ scenes, available }`, newest first. `available` is false when the compiler is not configured, and the page then says so instead of offering a form that cannot work.

A scene record carries `id`, `parentId`, `source` (`prompt`, `image`, `code` or `refine`), `title`, `summary`, `prompt`, `code`, `stats` (nodes with their events and traits, mesh, node, vertex, index, material and light counts, world bounds, execution time), `diagnostics`, `files` (`js`, `glb`, `usdz`, `hero`, `sheet`), `createdAt`, `views`, `url` and `playUrl`.

```bash
curl -sN https://three.ws/api/scene-forge \
  -H 'content-type: application/json' -H 'accept: text/event-stream' \
  -d '{"action":"generate","prompt":"A seesaw with two balls that roll off when you tap it","stream":true}'
```

Limits per IP: generation and photo reconstruction share 12 per 10 minutes plus a global hourly bucket (`SCENE_FORGE_GLOBAL_HOURLY`, default 400). Compiles are 60 per 10 minutes, and compiler tools and gym calls are 120 per 10 minutes. The AI proxy allows 30 chat turns per 10 minutes and 24 image calls per hour.

## MCP tools

On the [3D Studio server](./mcp-3d-studio.md) (`/api/mcp-3d`):

- `scene_forge_generate(prompt, parent_id?)`: the full write, compile and repair loop. Returns the saved scene with its page, play link and files.
- `scene_forge_compile(code, parent_id?, prompt?)`: save a script the agent wrote itself.
- `three_live_validate`: diagnostics, node summary and execution time for a script.
- `three_live_render`: a quad contact sheet or a single view, a filmstrip or a turntable, optionally against a reference image.
- `three_live_convert`: GLB or USDZ.
- `three_live_sim`: timed actions over up to 60 simulated seconds, with the score, objectives, events, body motion and an optional filmstrip.
- `three_live_link`: a play link, optionally as a QR code.
- `three_live_gym_reset`, `three_live_gym_step`, `three_live_gym_close`: closed-loop episodes where an agent observes, acts and observes again. Sessions live in Postgres between steps, so the worker stays stateless.
- `three_live_from_image`: a photo to a scene script.
- `three_live_bake_textures`: generates AI textures for materials that declare `userData.xr.material.prompt` and returns a texture pack.

Tool results include rendered images inline. Generated files are stored and returned as URLs.

## AI proxy

three-live speaks two OpenAI wire formats: chat completions and image generations. [`/api/scene-forge/ai/chat/completions`](../api/scene-forge/ai/[op].js) and `/api/scene-forge/ai/images/generations` implement them on the platform's own model ladders, so neither the browser nor the worker holds a provider key:

- Text turns use the CAD writer ladder.
- Turns that include images use the vision chain.
- Image requests use the text-to-image ladder.

The caller's `model` field is ignored. The reply names the model that actually answered.

Two callers are allowed. The worker authenticates with `Authorization: Bearer $SCENE_FORGE_AI_KEY` for `from_image` and `bake_textures`. The `<three-live>` element on three.ws pages calls same-origin, checked by `Origin`, under per-IP limits, for AI editing. Any other caller gets a 403 in the OpenAI error envelope.

## Configuration

API (`three-ws-api`):

- `GCP_THREE_LIVE_URL`: the worker's URL. Without it, Scene Forge reports itself unavailable.
- `THREE_LIVE_WORKER_TOKEN`: shared bearer secret for the worker.
- `SCENE_FORGE_AI_KEY`: the key the worker presents to the AI proxy.
- `SCENE_FORGE_GLOBAL_HOURLY` (optional): the global generation bucket.
- Storage and database: the usual `DATABASE_URL` and object storage (`S3_*` or R2). The `scene_forge_scenes` and `scene_forge_gym_sessions` tables are created on first use.

Worker (`workers/three-live`):

- `THREE_LIVE_WORKER_TOKEN`: must match the API.
- `THREE_LIVE_AI_ENDPOINT` and `THREE_LIVE_AI_IMAGE_ENDPOINT`: the two proxy URLs above, on the public origin.
- `THREE_LIVE_AI_KEY`: equal to the API's `SCENE_FORGE_AI_KEY`.

Deploy the worker before the API image that carries Scene Forge. Its build and deploy steps are in [workers/three-live/README.md](../workers/three-live/README.md).

### Re-render stored heroes

Scenes saved before 2026-12-02 carry the debug view as their hero. After a worker deploy that changes how the hero is rendered, rebuild the stored ones from their scripts:

```bash
npm run scene-forge:rehero -- --prod-env             # dry run: lists every scene and its current hero
npm run scene-forge:rehero -- --prod-env --apply     # rebuild them all
npm run scene-forge:rehero -- <scene-id> --prod-env --apply
```

Each frame is uploaded under a content-addressed key (`scene-forge/<id>/hero-<sha>.png`), so no edge cache serves a stale image at the new URL, and the script fetches it back before pointing the row at it. Scenes still titled "Hand-written scene" get a title from their prompt or their named meshes. Writes to the GCS fallback bucket are signed as your own `gcloud` account (run `gcloud auth login` first), and the script asks gcloud for a fresh token before the cached one expires, so a long run is not cut off partway. `--prod-env` reads the database, storage and worker settings from the `three-ws-api` Cloud Run service into memory only. To rebuild with a local worker before its change is deployed, set `GCP_THREE_LIVE_URL=http://localhost:8787 THREE_LIVE_WORKER_TOKEN=dev-token` in the shell and that worker is used instead. Writes that land in the GCS fallback bucket (while R2 refuses its credential) are signed with `gcloud auth print-access-token`, because a developer VM's metadata identity cannot write to storage.

## Run it locally

The real pages against the real handlers and the real compiler, with no cloud resources:

1. **Compiler.** Build and run the worker:

   ```bash
   docker build -t three-live-worker:dev -f workers/three-live/Dockerfile .
   docker run --rm --privileged -p 8787:8080 -e THREE_LIVE_WORKER_TOKEN=dev-token three-live-worker:dev
   ```

2. **Object storage.** Any S3-compatible server works. For example, [s3rver](https://github.com/jamhall/s3rver):

   ```bash
   npx s3rver -d ./.s3data -p 9100 --configure-bucket three-ws-local --allow-mismatched-signatures -s
   ```

3. **API.** Run the production server on an isolated in-memory Postgres ([`scripts/lib/isolated-db.mjs`](../scripts/lib/isolated-db.mjs)) with `PORT=8090`, `GCP_THREE_LIVE_URL=http://localhost:8787`, `THREE_LIVE_WORKER_TOKEN=dev-token`, any `SCENE_FORGE_AI_KEY`, `PUBLIC_APP_ORIGIN=http://localhost:3047` and `S3_ENDPOINT`, `S3_BUCKET`, `S3_PUBLIC_DOMAIN`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` pointing at the storage server. The model ladder uses whatever provider keys your `.env` already has. A small entry file is enough:

   ```js
   process.env.DATABASE_URL ||= 'postgres://isolated.invalid/scene-forge-local';
   const { useIsolatedDb } = await import('./scripts/lib/isolated-db.mjs');
   await useIsolatedDb();
   await import('./server/index.mjs');
   ```

4. **Pages.** `DEV_API_PROXY=http://localhost:8090 npx vite --port 3047`. Vite forwards `/api` and `/cdn` (stored files) to the API.

5. **Browser check.** Drives both pages in headless Chromium with the production CSP from `vercel.json` applied to every document:

   ```bash
   node scripts/scene-forge-browser-check.mjs --base http://localhost:3047
   node scripts/scene-forge-browser-check.mjs --base http://localhost:3047 --phone
   node scripts/scene-forge-browser-check.mjs --base http://localhost:3047 --generate "A small table with three stacked blocks that fall under physics and a button that turns a lamp on when tapped"
   ```

   It covers the player (play link, saved scene, empty and damaged links) and the editor (home and gallery, the live scene with kits and AI editing, validate, simulate, a gym episode, save as version, QR, the play link and the not-found page). With `--generate` it also runs a real streamed generation from the home form. It prints a JSON report and exits 1 on any console error, CSP violation or failed check. It needs at least one saved scene, so generate or compile one first.

Tests: [tests/scene-forge.test.js](../tests/scene-forge.test.js) (prompt helpers, the forge loop, service input checks, gym observations and the AI proxy), [tests/mcp3d-scene-forge.test.js](../tests/mcp3d-scene-forge.test.js) (MCP tools), [tests/scene-forge-gym-plan.test.js](../tests/scene-forge-gym-plan.test.js) (which gym actions the panel sends), and the worker's own suite against the real binary (`workers/three-live/test`).

## Credits

three-live and xr-live are by Google LLC, licensed under Apache 2.0. Scene Forge uses the `three-live-cli` 1.5.1 release in the worker and the `three-live` and `xr-live` browser bundles on the pages, unmodified. See [NOTICE](../NOTICE) and the [open-source credits](https://three.ws/open-source).
