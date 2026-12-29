# AR in ChatGPT

How a sentence typed into ChatGPT becomes a 3D model standing in your room. This document covers the whole pipeline: the free generation lane ChatGPT calls, the place-in-your-room link (`arUrl`) every generation carries, the device-aware launcher behind that link, the living-avatar handoff for rigged bodies, and how a shared link unfurls with a real render of the model.

Nothing here is ChatGPT-exclusive. ChatGPT is the first surface that ships the full flow, but every contract below is public and free, so any agent, MCP client, or plain HTTP caller with a free three.ws account gets the identical capability.

If you just want to try it, start with the tutorial: [Your first prompt to 3D in ChatGPT](https://three.ws/tutorials/first-prompt-to-3d).

---

## The one-link design

ChatGPT cannot run WebGL, ARKit, or ARCore. It can only print links. So the entire AR capability is compressed into a single URL that any chat surface can hand to the user:

```
https://three.ws/api/ar?src=<glbUrl>&title=<name>
https://three.ws/api/ar?src=<glbUrl>&title=<name>&kind=avatar   (rigged avatar)
```

- `src` (required): a public `https` `.glb`/`.gltf` URL, URL-encoded.
- `title` (optional): a human label. The launcher accepts up to 120 characters; the generation pipeline puts the user's prompt here, trimmed to 80, so the AR page arrives labeled.
- `kind=avatar` (optional): marks the model as a rigged agent body and unlocks the living-agent lane (below).

Every free generation endpoint returns this link as the `arUrl` field. ChatGPT's only job is to print it. Everything hard (device detection, format conversion, the AR session itself) happens on the three.ws side after the tap, which is why one URL works identically in ChatGPT, Claude, an email, or a text message.

---

## The two ChatGPT surfaces

The same free lane ships into ChatGPT twice, because ChatGPT has two integration models with different strengths.

### 1. The ChatGPT app (Apps SDK / MCP connector)

Three front doors serve the same free tools over one handler. Each lists its tools to anyone, but a tool that makes, rigs, refines or renders a model needs a free three.ws account (OAuth sign-in, or an API key from [/dashboard/api-keys](https://three.ws/dashboard/api-keys)). `https://three.ws/api/mcp-chatgpt` is the one ChatGPT lists: the eight 3D tools and the model viewer, with no catalog or persona tools and no `frameDomains`, because OpenAI's app guidelines reserve frame domains for embedding an essential third-party experience. `https://three.ws/api/mcp-studio` is the full surface for Claude and every other MCP host, and `https://three.ws/api/mcp-grok` serves the same full set to Grok and the xAI Responses API. The ChatGPT listing is six generation tools (`forge_free`, `text_to_avatar`, `mesh_forge`, `rig_mesh`, `forge_avatar`, `refine_model`), the `check_job` collector that picks up a generation which outran the tool call, and the read-only `look_at_model` tool that renders any public GLB from several angles. Every generation tool also accepts an optional `idempotency_key`, so a retried call returns the first call's job instead of generating twice, and every generation, rig and refinement result carries a signed run receipt (see [Run receipts](./run-receipts.md)). Full server documentation: [3D Studio MCP](./mcp-studio.md).

ChatGPT drops a tool call still open at 60 seconds, while a generation takes one to four minutes. So on `/api/mcp-chatgpt` every call answers inside a 40 second budget with either the finished model or a pending job, and the inline viewer widget collects that job itself (running the rig leg when an avatar's mesh lands first) and shows the model when it is ready. The assistant does not have to loop on `check_job`.

Every successful tool result carries `arUrl` in its `structuredContent` (next to the four plain links every model result now leads with for clients that render no widget: `viewer_url`, `glb_url`, `poster_png_url`, and `embed_html`), and the inline 3D widget renders it as a **View in your space** button next to the rotatable model. When the result is a rigged avatar the response additionally carries `irlUrl` and the button becomes **Bring it to life**. Refined versions (`refine_model`) each carry their own `arUrl`, so any point in the version lineage can be placed in the room.

### 2. The "three.ws 3D Studio" custom GPT (Actions)

Not every ChatGPT plan supports connectors, so the same lane also ships as a plain REST Actions surface for the custom GPT in the GPT Store. The REST contract it calls (making a model needs a free three.ws account, so send an API key from [the dashboard](https://three.ws/dashboard/api-keys)):

```bash
curl -s -X POST https://three.ws/api/3d/studio \
  -H "authorization: Bearer $THREE_WS_API_KEY" \
  -H 'content-type: application/json' \
  -d '{"prompt":"a small ceramic robot figurine"}'
```

Submit returns either the finished model or a job to poll:

```json
{ "status": "pending", "job": "…", "poll": "/api/3d/studio?job=…&title=a%20small%20ceramic%20robot%20figurine", "watchUrl": "https://three.ws/watch?job=…&title=…", "etaSeconds": 45, "format": "glb" }
```

```json
{
  "status": "done",
  "glbUrl": "https://three.ws/cdn/creations/…/model.glb",
  "viewerUrl": "https://three.ws/viewer?src=…",
  "arUrl": "https://three.ws/api/ar?src=…&title=a%20small%20ceramic%20robot%20figurine",
  "format": "glb"
}
```

Design decisions on this endpoint, all deliberate:

- **Minimal responses.** The payload carries model URLs and job state only. (The agent-facing twin, `POST /api/3d/generate`, returns the same core fields plus `free`/`upgrade`; see [the free 3D API](./3d-api.md).)
- **The full forge experience.** The request accepts an optional `tier` (`draft` | `standard` | `high`; High takes minutes through the poll loop). Because the forge paints a concept image before sculpting the mesh, pending and done states carry `previewImageUrl`, so ChatGPT shows the painted view the moment it exists while the 3D model is still generating.
- **The title-carrying poll.** ChatGPT Actions never resend context, so the submit response embeds the prompt in the poll URL as `&title=`. When the poll finally returns `done`, the `arUrl` and `viewerUrl` are labeled with the original prompt without the GPT doing anything except calling the poll path verbatim.
- **Timeout honesty.** Actions calls time out around 45 seconds; generation takes 20 to 60. The endpoint holds the request as long as it safely can and falls back to `pending` + poll rather than dying mid-request.
- **Safety before GPU.** Every prompt passes an age-13+ appropriateness gate before any generation work; refusals return `400 prompt_rejected` with a clear message.
- **An outage is an answer, not a 5xx.** When the poll finds the generation lane unavailable (`503`/`501`), it answers `200 { "status": "error", "job": "…", "error": "3D generation is temporarily unavailable…" }`, so the GPT can tell the user plainly instead of surfacing a transport failure.

The OpenAPI schema the GPT imports is served at [`https://three.ws/.well-known/3d-studio-openapi.yaml`](https://three.ws/.well-known/3d-studio-openapi.yaml) and describes `/api/ar` alongside the generation action.

---

## What happens when the link is tapped

`GET /api/ar` reads the request's User-Agent server-side (no client round-trip, no JS sniffing) and branches:

| Device | What the user gets |
|---|---|
| **iPhone / iPad** | A tiny interstitial carrying the model's real `og:image`/`og:title` (so a pasted link still unfurls; crawlers do not follow a bare redirect's JS) that refreshes straight into **`/ar/view?src=…&title=…`**. That page generates a real USDZ from the GLB on the device with three's `USDZExporter` and then offers Apple **Quick Look** with a genuine `ios-src`. A rigged GLB that carries its own animation, shown at its natural size, is baked with that motion ([packages/agent-3d/src/usdz-animated.js](../packages/agent-3d/src/usdz-animated.js)), so it moves in the room; anything else becomes a still model standing on the floor. |
| **Android** | The same interstitial into `/ar/view`, where one tap on **Place in your space** starts WebXR when Chrome has it, or opens Google **Scene Viewer** through an `intent://` URL that names the Google app package (Scene Viewer falls back to its 3D mode on a phone without ARCore) with a `browser_fallback_url` back to the WebGL viewer. It is never a `302` into the intent: Chrome refuses an `intent://` URL reached by a redirect or without a tap, which is exactly how a scanned QR code or pasted link arrives. |
| **Desktop** | The same interstitial into `/ar/view`, which shows the interactive WebGL viewer plus a QR code and a copyable link for your phone. There is no dead end: the link is safe to open anywhere. |

`/ar/view` also covers the awkward cases with designed notices instead of a dead button: inside Instagram and other in-app browsers the main button copies the link for Safari or Chrome, a phone without AR copies it for another phone, and a model over Scene Viewer's 15 MB limit shows a large-model warning. The page shows real load progress and the size the model will appear at.

Scene Viewer documents no meshopt decoder, so a Forge `.web.glb` display copy under `/cdn/forge/` is swapped for the full `.glb` written beside it before the intent is built.

Responses set `vary: user-agent` and `cache-control: no-store`, so a CDN never serves one device's launch page to another. Bad input (non-https, non-GLB, missing `src`) returns a designed error page, never a crash.

The deeper AR reference (WebXR sessions, USDZ pipeline details, optimization limits) is [AR & WebXR](./ar.md).

---

## Living avatars: `kind=avatar`

AR on three.ws is not a prop viewer; it is how agents cross into physical space. When the generated model is a rigged avatar (an agent's body), the pipeline appends `kind=avatar` to the `arUrl`, and the launcher changes behavior:

- `/ar/view` receives the handoff as `&irl=<irlUrl>` and leads with a **Bring it to life** button into [`/irl?avatar=<glbUrl>`](https://three.ws/irl), where the avatar walks, animates, and talks with the user through the camera, standing in their real room. See [IRL](./irl.md).
- Android lands on `/ar/view` like every other device, so the living path is always visible, with static placement still one tap away.

In ChatGPT this happens automatically: the avatar-producing tools (`text_to_avatar`, `rig_mesh`, `forge_avatar`) set the flag and return `irlUrl` alongside `arUrl`, and the inline widget swaps its button label accordingly.

---

## Sharing: links that unfurl with the model

A place-in-your-room link is built to be forwarded. When it is pasted into a chat app or social surface, the launch page's Open Graph tags make it unfurl with a real render of that exact model, not a bare URL:

- `og:title`: "Place `<title>` in your room"
- `og:image`: `https://three.ws/api/render/glb?glbUrl=<encoded GLB>&width=1200&height=630`

`GET /api/render/glb` is a public, URL-addressable GLB-to-PNG renderer: point any image tag at it with a public GLB URL and get a PNG back. It clamps dimensions to 64-2048, caps the GLB at 25 MB, accepts a `background` of `transparent` or any CSS color (markup or anything else that is not a color is rejected with `400 bad_request`), is SSRF-guarded and per-IP rate-limited, and is CDN-cached for a day.

---

## Using the same contract outside ChatGPT

Everything above is public plumbing:

- **Plain HTTP, free:** `POST /api/3d/generate` is the agent-facing twin of the studio endpoint, same lane, same `arUrl`. It needs a free account: send an API key as `Authorization: Bearer <key>`. Contract, states, and per-account limits: [the free 3D API](./3d-api.md).
- **Any MCP client:** the full connector at `/api/mcp-studio` works in Claude and every other MCP host, not just ChatGPT. Every generation it returns already carries `arUrl` (and `irlUrl` for rigged avatars) plus a [Spatial MCP](./spatial-mcp.md) artifact, so no extra tool call is needed to get the AR link. To build that link set for a GLB the connector did **not** generate, use the read-only `export_ar` tool on the separate [`/api/mcp-3d` server](https://three.ws/docs/mcp-3d-studio), which returns `arLaunchUrl`, `sceneViewerUrl`, `viewerUrl`, and `irlUrl`. That server is account- or payment-gated and is not part of the free connector.
- **By hand:** the `arUrl` format is stable. If you have a public GLB, you can construct `https://three.ws/api/ar?src=<encoded GLB>&title=<name>` yourself and it will route correctly on every device.

Making a model costs the user nothing but needs a free three.ws account: the connector asks the user to connect it (OAuth) the first time a generation is refused with `sign_in_required`, and the model is saved to their account, unlisted until they publish it. The router falls over to another engine when one is cold or throttled. When none can take it, the tool result says so in plain words with the real wait, and in a region the only working engine's licence excludes (the EU, the UK, South Korea) it says that and tells the assistant not to try again. Per-account rate limits apply and are documented per endpoint (see [Funding & limits](./mcp-studio.md#funding--limits)).

---

## See also

- [Your first prompt to 3D in ChatGPT](https://three.ws/tutorials/first-prompt-to-3d): the user-facing walkthrough of this whole flow
- [Place your 3D model in AR](https://three.ws/tutorials/view-in-ar): the on-site AR tutorial
- [3D Studio MCP](./mcp-studio.md): the free MCP server behind the ChatGPT app
- [The free 3D API](./3d-api.md): the free HTTP contract with `arUrl`
- [AR and WebXR reference](./ar.md): Quick Look, Scene Viewer, WebXR, and the USDZ pipeline in depth
- [IRL](./irl.md): the living-agent experience behind Bring it to life
