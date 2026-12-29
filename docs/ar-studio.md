# AR Studio: place many models in your real space, together

AR Studio turns your camera view into an infinite canvas. Place as many 3D models and avatars as you like into the room around you, drawn from your own forges, the community gallery, a pasted GLB link, or brand-new ones forged from a text prompt without leaving the scene. It scales from full WebXR immersive AR down to camera passthrough down to a desktop 3D preview, and it can go multiplayer: open a shared room and everyone in it builds the same scene live. Share an arrangement with a link, or hand it to your phone with a QR code.

Page: [/ar/studio](https://three.ws/ar/studio)
API: `POST /api/forge` (in-view text-to-3D) · `GET /api/forge-gallery` (your and community models) · `GET /api/objects/library` (the CC0 prop library) · `POST /api/forge-scene-objects` (scene from a photo).

## Why it exists

The older "View in AR" flow (see [AR and WebXR](./ar.md)) shows one model at a time in a native viewer. AR Studio is the composition tool: a persistent, multi-model scene you arrange in real space and can build with other people at once. It is free to use without an account (generating a model in place needs a free three.ws account), and it degrades gracefully so it works on a laptop, a phone browser, or a full AR headset. It is where a forge result, a marketplace avatar, and a prompt-conjured prop can all stand in your living room together.

This doc covers what is unique to AR Studio. For the underlying `POST /api/forge` free lane, the `<agent-3d>` "View in AR" methods, the USDZ/Quick Look pipeline, and model-optimization limits, see [AR and WebXR](./ar.md).

## How it works

The reusable part of the studio is the [`3d-ar-studio`](https://www.npmjs.com/package/3d-ar-studio) package at [`packages/ar-studio`](../packages/ar-studio). The hosted page imports it directly and adds the three.ws parts (the forge, gallery and Objects tray, the HUD):

| Concern | Module (all under `packages/ar-studio/src/studio/`) |
|---|---|
| Scene math, serialization, the `#s=` share hash, share URLs | `scene-math.js` |
| Shared logical frame and room codes | `coords.js` |
| WebXR multi-placement with one anchor per model | `multi-place.js` (with `anchor-lifecycle.js`, `depth-occlusion.js`, `estimated-lighting.js`, `pinch.js`) |
| Colyseus room client, timeout and single-retry reconnect | `net.js` (wire schema in `schemas.js`) |

The package's share-URL helpers take the full URL of the page that hosts the studio (`https://three.ws/ar/studio`), which is what lets a third-party embed build links against its own page.

### Model sources

Adding a model checks the URL (https or site-relative only), enforces a 20-model cap, and drops it on the floor in front of the camera. The "Add models" tray has six tabs:

- **Recent forges**: kept in your browser, shared with `/ar` so one forge history opens in two doors.
- **Yours**: `GET /api/forge-gallery?limit=24` with an `x-forge-client` header (your anonymous browser id). Signed in, it also lists every model on your account, so one made on another device is there too. Forge cards are titled with the first clause of the prompt they were generated from, with the whole prompt as the tooltip; a poster that fails to load falls back to the cube mark a poster-less item uses.
- **Community**: `GET /api/forge-gallery?scope=community&limit=24`.
- **Objects**: `GET /api/objects/library`, the CC0 prop library behind [/objects](https://three.ws/objects). The whole manifest is fetched once, so the tab's search box filters name and category client-side with no further requests, and renders matches 60 at a time.
- **GLB link**: paste any https `.glb`: a forge result, a viewer share link's `src`, or your own hosting.
- **From a photo**: choose a photo, use what the camera sees, or paste a public https photo link, and each object in it is rebuilt as its own 3D model, laid out the way it sat in the picture. The endpoint is `/api/forge-scene-objects`.
  - **Asked before it is offered.** Opening the tab calls `GET /api/forge-scene-objects?status`, which says whether the feature is available and how many objects one scene can hold. When it is off, the tab says so and offers the ready-made objects instead; a comprehensively sanctioned territory gets its own "not available in your region" state, and a probe that could not answer offers Check again.
  - **Progress.** A run shows its real stage, the elapsed time, and the objects found. It polls `GET /api/forge-scene-objects?job=<id>` every 4 seconds for up to 20 minutes and rides out a few failed status checks in a row.
  - **Leave and come back.** The running job is saved in local storage; reopen the page within the 20 minutes and the wait picks back up without resubmitting or charging again.
  - **Every outcome has a sentence.** A photo with nothing to lift out reads "Nothing found to lift out of this photo", not an error. A failed start or job carries a code, a plain sentence and whether to offer Try again. A failure hands the allowance back; only a photo that could not be read keeps the charge.
  - **Placed and downloadable.** Each object lands as its own placement (`<scene.glb>#node=object_03`), so the arrangement arrives intact and every piece can be selected and moved alone. The photo tab offers each scene as one GLB, and a selected object downloads alone, re-centred on its footprint.

Both gallery reads and the objects manifest answer with `Access-Control-Allow-Origin: *`: they are public, keyless, read-only feeds, and the standalone studio (npm `3d-ar-studio`) offers them as its Community and Objects tabs from whatever origin a developer embedded it on. Rate limiting, not origin, is the control.

A seventh source is the **in-view forge**: the dock form calls `POST /api/forge` with `{ prompt, backend: 'nvidia' }` (the free TRELLIS draft lane), polls `GET /api/forge?job=<id>` until the GLB is ready, remembers it, and drops it into the scene. An eighth is deep links: repeatable `?src=` (paired with `?title=`) and `?forge=<prompt>` boot content on open.

### Device-capability ladder

Best available mode wins. The dock's AR button picks the AR mode on load and stays hidden when none applies:

1. **WebXR immersive AR**: offered only when `navigator.xr.isSessionSupported('immersive-ar')` resolves true. The button reads **Immersive**. The session requests `hit-test` (required) plus `anchors`, `local-floor`, `depth-sensing`, and `light-estimation`, with a DOM-overlay HUD. Each placed model gets an `XRAnchor`, and an always-armed reticle does tap-to-place. This is the only mode that keeps the whole multi-model scene in the page.
2. **The device's own AR viewer**, one model at a time, when there is no immersive session. The button reads **Place in AR** and hands the selected model (or the last one placed) to the platform viewer: on iPhone and iPad, AR Quick Look, after the GLB is fetched and converted to USDZ on the device through three's `USDZExporter`, with each stage reported in the status line ("Fetching the model…", "Preparing it for AR…", "Opening AR…"); on Android, Scene Viewer with the GLB URL directly. A device with neither is told to open the scene on a phone and offered the QR code.
3. **Camera passthrough**: `getUserMedia({ video: { facingMode: { ideal: 'environment' } } })` becomes the background layer, with gyroscope world-lock look (DeviceOrientation, iOS permission-gated) and live light matching. Offered when `getUserMedia` exists, and available alongside mode 2.
4. **Desktop 3D preview**: always available: a grid floor with distance fog (removed the moment the camera becomes the backdrop), drag-look, and a "Phone" QR handoff on non-touch devices. Until you aim the camera yourself, the preview re-frames on the models you add so a model dropped on the floor never lands out of view.

If WebGL is missing, the page never loads the module and shows a fallback linking to `/ar` and `/viewer`.

### Gestures

Tap to select (tap empty space to deselect), drag to move a model you own along the floor, drag empty space to look around, pinch to resize (clamped 0.25x to 4x), and twist with two fingers to rotate. A selection toolbar offers rotate (+45 degrees), duplicate, and remove; desktop keyboard shortcuts nudge with arrows, rotate with R, duplicate with D, and remove with Delete (all undoable).

### Shared live rooms

Rooms run on a multiplayer server and are joined by a 6-character room code. "Create a room" seeds the current scene as the starting point; joining via a `?room=CODE` link does not seed. Model transforms travel in a shared logical frame (east/north metres, yaw degrees) so every device maps them onto its own floor. Edits are owner-gated (you can only move your own models), models stay when their author leaves, and the server enforces per-room and per-owner caps plus a rate limit. A presence pill shows "N here, M models."

### Share via `#s=` hash

The full arrangement (every model's source and transform) is serialized to JSON, base64url-encoded, and put in the URL fragment as `#s=<hash>`. A shared link carries both a plain `?src=` list (reopens the same models, capped to 4) and the `#s=` hash (carries the exact arrangement), falling back to the `?src=` list if the hash would exceed ~1500 chars. On open, a `#s=` hash is treated as a full document and replaces the working scene; malformed input degrades to an empty scene rather than throwing. The QR modal encodes this URL so your phone opens straight into camera AR with your models placed.

## Walkthrough

1. Open [/ar/studio](https://three.ws/ar/studio). On the empty card, choose Start camera, Browse models, or Forge one.
2. Add models: open the tray and pick from Recent, Yours, Community, or the CC0 Objects library, or paste a GLB link. Or type a prompt in the dock ("a neon bonsai tree") and press Forge to generate one in place.
3. Arrange: drag to move, pinch to resize, twist to rotate. On a phone, tap Start camera to see them in your room; on a headset, tap the Immersive button for full AR.
4. Go multiplayer: create a room and share the code (or the link). Others join and see and place models live.
5. Share: use the QR button to continue on your phone, or copy the scene URL (it carries the arrangement in `#s=`).

## Examples

AR Studio uses two HTTP endpoints: the free forge lane and the gallery. Generating a model needs a three.ws account: the page sends your session cookie, and from a script you send an API key from [/dashboard/api-keys](https://three.ws/dashboard/api-keys) as a bearer (an anonymous `POST` answers `401 sign_in_required`). Polling and the gallery stay open. Your browser id goes in `x-forge-client`.

```bash
# Forge a model from a prompt (the in-view forge; free TRELLIS draft lane).
curl -X POST 'https://three.ws/api/forge' \
  -H "authorization: Bearer $THREE_WS_API_KEY" \
  -H 'content-type: application/json' \
  -H 'x-forge-client: <ANON_CLIENT_ID>' \
  -d '{ "prompt": "a neon bonsai tree", "backend": "nvidia" }'
# -> { "job_id": "…", "status": "queued" }   (or { "status": "done", "glb_url": "…" })

# Poll the forge job until the GLB is ready.
curl -H 'x-forge-client: <ANON_CLIENT_ID>' 'https://three.ws/api/forge?job=<JOB_ID>'
# -> { "status": "done", "glb_url": "https://…/model.glb" }

# List your forge gallery (Yours tab) or the community showcase.
curl -H 'x-forge-client: <ANON_CLIENT_ID>' 'https://three.ws/api/forge-gallery?limit=24'
curl 'https://three.ws/api/forge-gallery?scope=community&limit=24'
# -> { "creations": [ { "glb_url": "…", "prompt": "…", "preview_image_url": "…" } ] }
```

You can also hand-build a share link: append `?src=<https glb url>&title=<name>` (repeatable) to `https://three.ws/ar/studio` to open with those models placed.

## States and limits

- **Free, and an account only to generate.** Arranging, rooms and the galleries need no sign-in, no wallet and no payment. Identity is a per-browser id (`forge:cid`), shared with `/forge` and `/creations`; it scopes the Yours tab (together with your account when you are signed in) and keys room ownership. Generating a model in the dock needs a free three.ws account: signed out, the forge chip shows "Sign in to make a 3D model". A model you generate is saved to your account and stays unlisted until you publish it.
- **Placement caps.** 20 models per local scene; the shared room enforces its own per-room and per-owner caps and a per-client rate limit.
- **Camera and motion.** Camera denial (`NotAllowedError`) shows "Camera permission is blocked... then try again"; no `getUserMedia` disables the camera button but keeps the 3D preview. Denied motion falls back to drag-look.
- **XR unsupported.** With no immersive session the button becomes Place in AR (Quick Look or Scene Viewer) or stays hidden; a failed XR start shows "Camera mode still works." A failed native handoff shows "Could not open AR for this model" with a Try again action. Lost tracking prompts you to move to a brighter, more textured spot.
- **Rooms offline.** If the multiplayer server is unreachable or refuses the handshake, the studio drops back to single-player with "Shared rooms are offline right now, you can still build solo." and the room modal stays on its create/join panel. Departing authors' models remain until the room empties.
- **Persistence.** Your own placed models are saved to local storage; `#s=` links replace the working scene. Photo capture composites the camera and WebGL layers to a PNG.
- **Forge failures.** `503`/unconfigured shows "The generator is offline"; `429` shows a busy message with a retry hint.

## Related

- [AR and WebXR](./ar.md): the single-model "View in AR" system, `/ar` AR Forge, the `POST /api/forge` free lane in depth, the USDZ/Quick Look pipeline, and model-optimization limits.
- [Selfie to Avatar](./selfie-to-avatar.md) and [Avatar pipeline](./avatar-pipeline.md): where the models you place come from.
- Pages: [/ar/studio](https://three.ws/ar/studio), [/ar](https://three.ws/ar), [/viewer](https://three.ws/viewer).
