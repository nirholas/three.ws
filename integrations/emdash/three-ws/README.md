# three.ws 3D Forge for EmDash

A sandboxed [EmDash](https://github.com/emdash-cms/emdash) CMS plugin that turns a text description into a textured 3D model (GLB) with three.ws Forge. Editors generate models from an admin page, embed them with a paste-ready iframe, and get each model's preview render in the media library. AI assistants can do the same through three MCP tools.

- Registry slug: `three-ws`. Publisher: `three.ws`. License: MIT.
- Runs in EmDash's plugin sandbox (a Cloudflare Worker Loader isolate, or workerd under Node).
- Talks only to `three.ws` and asks for two capabilities: `network:request` and `media:write`.

## What it does

1. **Admin page "3D models"** (`/models`): saves the API key (stored encrypted), offers a generate form with a prompt and a quality tier, shows stats, and lists models with their status. Each model has a details view with the preview render, an embed snippet, an "Open 3D viewer" link and the GLB download.
2. **Dashboard widget "3D models"**: counts ready and generating models and shows the newest preview.
3. **Background polling**: when the plugin activates it registers a recurring `poll-forge` cron task (`* * * * *`). Each tick advances the models that are due, oldest first. A tick returns immediately when nothing is in flight.
4. **Preview import**: when a model finishes, its preview render (PNG, JPEG or WebP from the three.ws CDN) is uploaded to the media library. The GLB stays on three.ws, because EmDash's media library accepts images, video, audio and PDF but not 3D models.
5. **JSON routes and MCP tools**:
   - route `models/create`, tool `generate_3d_model`: needs the `media:upload` permission (contributor and up). Marked `destructive` because it spends the connected account's quota.
   - route `models/get`, tool `get_3d_model`: needs `media:read`.
   - route `models/list`, tool `list_3d_models`: needs `media:read`.

   Every response is `{ ok: true, model | models }` or `{ ok: false, error, message }`. The error codes are `invalid_input`, `not_connected` and `not_found`.

## How it talks to Forge

The client lives in `src/forge.ts`.

- It submits with `POST https://three.ws/api/forge` using `{ prompt, tier, path: "image", aspect_ratio: "1:1" }`, a Bearer API key, `x-forge-client: emdash` and `Idempotency-Key: emdash-<model id>`.
- It polls with `GET /api/forge?job=<id>` and the same `x-forge-client` header. Without that header three.ws cannot match the stored creation and answers with a short-lived provider link instead of the permanent `three.ws/cdn` URL.
- Every answer is classified as done, pending, retry or fatal:
  - **Retry:** busy lanes, rate limits, gateway errors and timeouts are retried later. The retry reuses the same idempotency key, so it collects the first request's result and never starts a second generation.
  - **Quota:** a daily quota refusal waits until `reset_at`.
  - **Fatal:** a rejected key or a failed generation fails the model.
- A `done` answer with `durable: false` is re-polled up to three times, giving three.ws time to copy the mesh into permanent storage.
- Each model record is written with compare-and-set, so a cron tick and an editor pressing "Check progress" never overwrite each other.

The plugin is built for the sandbox limits: 30 subrequests per invocation and a 30-second wall clock on Cloudflare.

- **Call budget:** a cron sweep spends at most 28 bridge calls.
- **No cancellation:** `AbortSignal` does not cross the sandbox bridge, so every fetch is raced against a deadline. Submits are capped at 20s and polls at 10s.

## Develop

```bash
cd integrations/emdash/three-ws
npm install
npm run validate     # manifest schema
npm run typecheck
npm test             # validate + vitest through the real sandbox runtime
npm run build        # dist/plugin.mjs, dist/index.mjs, dist/manifest.json
npm run bundle       # the registry tarball
```

The suite has two files:

- `tests/forge.test.ts` covers the pure pieces: answer classification, deadlines, embed escaping and state transitions.
- `tests/plugin.test.ts` loads the plugin into `@emdash-cms/plugin-test`'s runtime host, so storage, settings, media, cron and HTTP all cross the production bridge. The host answers `three.ws` with the response shapes the live API returns.

To run it against your own EmDash site, use `npm run dev`, or install the built package as a sandboxed plugin.

## Settings

- `apiKey` (secret): a three.ws API key from [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys). EmDash encrypts secret settings, so the site needs `EMDASH_ENCRYPTION_KEY` set.
- `defaultTier` (select): `draft`, `standard` or `high`. Defaults to `draft`.
- `importPreview` (boolean): whether to import each preview render into the media library. On by default.

## Files

- `emdash-plugin.jsonc`: the manifest, covering the trust contract, storage, admin pages, widget, settings and listing sections.
- `docs/*.md`: the registry listing sections (description, installation, FAQ, security).
- `src/plugin.ts`: the entry point, which wires up the hooks, routes and MCP tools.
- `src/forge.ts`: the Forge API client and embed helpers.
- `src/models.ts`: the model lifecycle (submit, poll, finalize, preview import, cron sweep).
- `src/operations.ts`: the route and MCP operations with zod input schemas.
- `src/admin.ts`: the Block Kit admin page and dashboard widget.

Publishing to the EmDash plugin registry is an owner step. See [../SUBMITTING.md](../SUBMITTING.md).
