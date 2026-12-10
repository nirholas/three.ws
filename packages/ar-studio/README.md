# 3D AR Studio

<!-- three.ws:badges -->
[![GitHub stars](https://img.shields.io/github/stars/nirholas/3D-AR-Studio?style=flat&logo=github)](https://github.com/nirholas/3D-AR-Studio/stargazers) [![License](https://img.shields.io/github/license/nirholas/3D-AR-Studio?style=flat)](https://github.com/nirholas/3D-AR-Studio/blob/HEAD/LICENSE) [![Last commit](https://img.shields.io/github/last-commit/nirholas/3D-AR-Studio?style=flat)](https://github.com/nirholas/3D-AR-Studio/commits) [![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat)](https://github.com/nirholas/3D-AR-Studio/pulls)
<!-- /three.ws:badges -->


**Drop a full augmented-reality studio into any web page.**

3D AR Studio (`3d-ar-studio`) is a JavaScript library, `<ar-studio>` web component and MCP server for web developers and AI agents that places multiple 3D models in a person's real room through the phone camera, using WebXR, AR Quick Look or Scene Viewer depending on the device.

Place as many 3D models as you like in your real room through the camera, describe a new one
and watch it appear, arrange everything by hand, then share the whole scene as a link, a QR
code, or a live room someone else can build in with you.

[**Live demo**](https://nirholas.github.io/3D-AR-Studio/) · [npm](https://www.npmjs.com/package/3d-ar-studio) · [MCP server](#mcp-server)

```html
<script type="module" src="https://unpkg.com/3d-ar-studio/dist/ar-studio.min.js"></script>
<ar-studio></ar-studio>
```

That is a working AR studio. No build step, no API key, no account. It comes wired to a free
library of a few hundred public-domain models; point it at your own catalogue with one option
when you are ready. Text-to-3D runs on the free three.ws lane, which makes models for a three.ws
account: pass a key as `generate: { apiKey }` (or the `api-key` attribute) to turn Generate on,
see [`generate`](#options) below.

---

> **Source of truth.** This package lives in the three.ws monorepo at [`packages/ar-studio`](https://github.com/nirholas/three.ws/tree/main/packages/ar-studio) and is mirrored one-way to [nirholas/3D-AR-Studio](https://github.com/nirholas/3D-AR-Studio). The hosted studio at [three.ws/ar/studio](https://three.ws/ar/studio) imports these same modules, so a fix here is a fix there. Send pull requests against the monorepo.

## Why this exists

Every web-AR drop-in places exactly one model and then hands off to a native viewer, which
ends the session. This one keeps the whole scene in your page:

- **Many models, one room.** Place, drag, pinch-resize, twist-rotate and duplicate as many
  models as you want in a single live camera view.
- **Generate without leaving the camera.** Type "a brass desk lamp" into the dock. The
  generation runs behind the live view and the finished model drops into the room.
- **Real WebXR where it exists.** An always-armed hit-test reticle, one `XRAnchor` per placed
  model, real-world light estimation, and depth occlusion so models hide behind your furniture.
- **Real ARKit and ARCore everywhere else.** iPhones have no WebXR, so tapping **Place in your
  space** opens Apple's AR Quick Look for real: true plane detection, true scale, true
  occlusion, the system's own "View in AR" sheet. The model is converted to USDZ on the device
  (a real conversion via three.js's `USDZExporter`, no server involved) and, because it is
  exported from the copy already standing in your scene, it arrives at the size you pinched it
  to and in the pose it was in, stood on the floor rather than hanging at the height it happened
  to be modelled at. Android without WebXR gets Scene Viewer. Desktop gets a grid
  preview and a QR hand-off to a phone.
- **Scenes are links.** Models, positions, rotations and scales round-trip through the URL.
  Compose on a laptop, scan the QR, it reopens exactly on your phone.
- **Build together, live.** Open a room, share a six-character code, and every add and move
  syncs to everyone in it.
- **Characters actually move.** Any humanoid GLB with no baked animation gets an idle clip
  retargeted onto its own skeleton. No rig allow-list, no T-poses.
- **Agents can drive it.** A bundled MCP server lets Claude, ChatGPT or your own agent
  generate a model, compose an arrangement, and hand a person one link that opens it in
  their room.

The rendering ladder, anchor lifecycle, retargeting pipeline, scene format and shared-room
protocol are extracted from the AR surfaces running in production on
[three.ws](https://three.ws), and generalized so they work on your site with your models.

---

## Install

```bash
npm i 3d-ar-studio three
```

`three` is a peer dependency, so you keep one copy of it and pick the version. The CDN bundle
(`dist/ar-studio.min.js`) has three.js inside it and needs nothing else.

```js
import { createArStudio } from '3d-ar-studio'

const studio = createArStudio('#stage', {
  branding: { title: 'Acme AR', accent: '#00b894' },
})

studio.on('add', ({ placement }) => console.log('placed', placement.title))
```

The studio fills its host element absolutely, so give the host a height (any positioned box
with a real height works; a `<div>` with no height gets a sensible `70vh` default rather than
rendering invisibly).

### Scaffold a deployable page

```bash
npx 3d-ar-studio create my-ar-site     # a folder you can publish as-is
cd my-ar-site
npx 3d-ar-studio dev                   # look at it locally
npx 3d-ar-studio deploy                # push it and turn on GitHub Pages
```

`deploy` prints every `git` and `gh` command before it runs it. It needs
[git](https://git-scm.com) and the [GitHub CLI](https://cli.github.com); without them it tells
you the three manual steps instead of failing silently.

Templates: `static` (one HTML file, no build), `vite`, `react`.

Both `3d-ar-studio` and `ar-studio` run the CLI. The MCP server is a separate
binary in its own package, so `npx 3d-ar-studio-mcp` resolves cleanly: see
[MCP server](#mcp-server).

---

## Your own models

The tray is filled from three.ws by default: a few hundred public-domain (CC0) props, free for
commercial use, served with open CORS. Swap in your own with the `assets` option.

**A JSON file anywhere.** Five common shapes are read without reshaping:

```js
createArStudio(el, { assets: 'https://cdn.acme.com/models.json' })
```

```jsonc
// Any of these work:
[ { "url": "https://cdn.acme.com/chair.glb", "name": "Aero chair" } ]
{ "items":     [ … ] }
{ "objects":   [ … ] }   // three.ws object library
{ "creations": [ … ] }   // three.ws forge gallery
{ "models":    [ … ] }
```

Per entry, the model URL is read from the first present of `src`, `url`, `glb`, `glb_url`,
`glbUrl`, `file` or `model`; the label from `title`, `label`, `name` or `prompt`; and the
thumbnail from `poster`, `thumb`, `thumbnail`, `image` or `preview_image_url`. Anything that
is not an https (or site-relative) URL is dropped rather than handed to the loader.

**A list you hold in code:**

```js
import { staticSource } from '3d-ar-studio/sources'

createArStudio(el, {
  assets: staticSource({
    label: 'Our furniture',
    items: [{ src: 'https://cdn.acme.com/chair.glb', title: 'Aero chair', poster: '…' }],
  }),
})
```

**Several tabs at once, in the order you want them:**

```js
createArStudio(el, { assets: ['recent', myCatalogue, 'objects', 'link'] })
```

Built-in keys: `'three.ws'` (the default set), `'recent'`, `'objects'`, `'community'`, `'link'`.

**Anything else.** A source is an object with a `list()`:

```js
createArStudio(el, {
  assets: {
    id: 'search',
    label: 'Search',
    searchable: true,
    async list() {
      const rows = await fetch('/api/models').then((r) => r.json())
      return rows.map((m) => ({ src: m.glb, title: m.name, poster: m.thumb }))
    },
  },
})
```

Throwing from `list()` is fine: the tray renders a designed error state with a Retry button.

**Your users can retarget it too**, without touching your code: `?assets=https://…/manifest.json`
on the page URL. Only https URLs are accepted, and every model source is re-validated before it
reaches the loader, so a hostile link can add a catalogue but can never smuggle a
`javascript:` or `data:` model into the scene. Set `allowUrlOverride: false` to switch that off.

### CORS

Models are loaded by the browser, so the host serving your `.glb` files has to allow
cross-origin requests (`access-control-allow-origin`). If a model fails to load, that is
almost always why, and the studio says so in the status line rather than failing silently.

---

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `assets` | `'three.ws'` | Where models come from: a preset key, a manifest URL, a source object, or an array of them. |
| `generate` | hidden until set up | `{ enabled, endpoint, apiKey, headers, kind, tier, timeoutMs, pollMs }`. The default three.ws connector makes models only for a three.ws account, so Generate appears once `apiKey` (a key from [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys)) or an `Authorization` header is set. A key in a public page is readable by anyone, so on a public site point `endpoint` at a route on your own server that adds the key; any MCP server exposing a compatible generate tool works. |
| `rooms` | enabled | `{ enabled, server }`. Point `server` at your own Colyseus deployment to host shared rooms yourself. |
| `animations` | three.ws idle clip | `{ enabled, manifestUrl, clip }`. The clip retargeted onto humanoid models that ship no animation. |
| `lighting` | `'studio'` HDRI | `{ preset, urls }`. `preset: null` uses procedural lighting only and downloads no HDRI. |
| `branding` |: | `{ title, accent, backHref, backLabel }`. |
| `shareBaseUrl` | this page | Where share links and QR codes point. |
| `origin` | `https://three.ws` | Origin for the hosted "View in your space" launcher and viewer links. |
| `persistKey` | `'ar-studio:scene:v1'` | localStorage key for the saved scene. Change it to run two studios on one origin. |
| `persist` | `true` | Restore the last scene on load. |
| `maxPlacements` | `20` | Cap on simultaneous models. Keeps low-end phones interactive. |
| `fullscreen` | auto | Render as a fixed full-screen layer. Defaults to true only when mounted on `document.body`. |
| `allowUrlOverride` | `true` | Honour `?assets=`, `?src=`, `?room=` and `?forge=` on the hosting page's URL. |
| `onEvent` | `null` | Called with `(event, detail)` for every notable action. Wire it to your analytics. |

### URL parameters

| Parameter | Effect |
| --- | --- |
| `?assets=<https url>` | Swap the catalogue. |
| `?src=<glb>&title=<name>` | Load models into the scene. Repeatable. |
| `#s=<payload>` | Reopen a full arrangement, transforms included. Written by `shareUrl()`. |
| `?room=<code>` | Join a shared room. |
| `?forge=<prompt>` | Start a generation on load. |

### Methods

```js
await studio.addModel({ src, title })        // place a model
studio.clear()                               // remove everything; returns what was there
studio.getScene()                            // [{ src, title, x, z, yaw, scale }]
await studio.setScene(items)                 // replace the arrangement
studio.shareUrl()                            // a link that reopens it exactly
await studio.generate('a brass desk lamp')   // text to 3D, into the room
studio.viewInYourSpace(src, title)           // open the hosted launch page for one model
await studio.startCamera()                   // needs a user gesture on iOS
await studio.enterAR()                       // best AR path for this device
studio.openArSheet()                         // the "Place in your space" hand-off sheet
studio.closeArSheet()
await studio.placeInYourSpace()              // straight to the native viewer, no sheet
await studio.toggleImmersive()               // enter or leave WebXR specifically
await studio.openRoom()                      // returns the room code
studio.destroy()                             // releases camera, socket and GPU context
```

### Events

`studio.on(name, fn)` returns an unsubscribe function. The same events also fire as
`ar-studio:<name>` DOM events on the mounted element.

| Event | Detail |
| --- | --- |
| `add` | `{ placement, remote }` |
| `remove` | `{ src, title }` |
| `select` | `{ placement }` (null when deselected) |
| `clear` | `{ items }` |
| `generate` | `{ model }` |
| `generate-error` | `{ error, prompt }` |
| `camera` | `{ active }` |
| `xr` | `{ active }` |
| `native-ar` | `{ src, title, viewer }` where viewer is `quicklook`, `sceneviewer` or `none` |
| `native-ar-error` | `{ error, src }` |
| `ar-sheet` | `{ open }` when the hand-off sheet opens or closes |
| `room` | `{ status, code }` |
| `share` | `{ url }` |

---

## Web component

```html
<ar-studio
  assets="https://cdn.acme.com/models.json"
  title="Acme AR"
  accent="#00b894"
  generate="true"
  api-key="sk_live_..."
  rooms="true"
></ar-studio>
```

`api-key` turns Generate on against the three.ws lane; leave it out to offer only the model
library. It is readable in the page source, so prefer your own `endpoint` on a public site.

`element.studio` is the live instance. Importing `3d-ar-studio/auto` (what the CDN bundle
does) registers the element for you.

---

## Keyboard and accessibility

Every control is a real button with an accessible name, the source tabs implement the full
ARIA tablist contract, and each dialog takes and returns focus.

| Key | Action |
| --- | --- |
| Arrows | Nudge the selected model, camera-relative. Hold Shift for fine steps. |
| `R` | Rotate 45°. |
| `D` | Duplicate. |
| Delete / Backspace | Remove, with an undo in the status line. |
| Escape | Close the open panel, or deselect. |

`prefers-reduced-motion` removes the spawn-in animation and every transition.

---

## MCP server

```bash
npx 3d-ar-studio-mcp
```

```json
{
  "mcpServers": {
    "3d-ar-studio": {
      "command": "npx",
      "args": ["-y", "3d-ar-studio-mcp"],
      "env": { "THREE_WS_API_KEY": "sk_live_..." }
    }
  }
}
```

Searching, composing and AR links need no key. `generate_3d_model` makes the model on three.ws, which needs a free three.ws account: create an API key at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) and set it as `THREE_WS_API_KEY` in the server's `env`.

| Tool | What it does |
| --- | --- |
| `generate_3d_model` | Turn a text prompt into a textured GLB. Returns the model plus links that open it in AR. |
| `check_generation` | Collect a generation that was still rendering when the first call returned. |
| `search_models` | Search the free CC0 library (or any catalogue you configure) by name, category and tag. |
| `compose_ar_scene` | Arrange several models into one scene and return a single link that reopens it exactly. |
| `export_ar` | Turn any GLB URL into a device-aware "View in your space" link. |
| `create_ar_page` | Emit a complete, self-contained HTML page embedding the studio, ready to commit. |

| Environment variable | Default | What it changes |
| --- | --- | --- |
| `AR_STUDIO_PAGE_URL` | the hosted demo | The page `compose_ar_scene` links to. Set it to your own deployment. |
| `AR_STUDIO_ASSETS` | the free CC0 library | Catalogue `search_models` searches. |
| `THREE_WS_API_KEY` | none | A three.ws API key, sent as a bearer on generation. Making a model on three.ws needs one. |
| `AR_STUDIO_MCP_ENDPOINT` | three.ws 3D Studio | The MCP endpoint used for generation. |
| `AR_STUDIO_ORIGIN` | `https://three.ws` | Origin for hosted AR launch and viewer links. |

A session looks like this:

```
> Put a mid-century lamp and a potted fern in my living room.

  generate_3d_model  { prompt: "a brass mid-century desk lamp" }   → lamp.glb
  search_models      { query: "potted plant" }                     → fern.glb
  compose_ar_scene   { models: [{ src: lamp.glb, x: 0,   z: -1.4 },
                                { src: fern.glb, x: 0.9, z: -1.2 }] }

  → one link; open it on a phone and both objects stand in the room.
```

---

## Device support

| Device | Path | What you get |
| --- | --- | --- |
| Android Chrome | WebXR `immersive-ar` | The whole scene in the room: hit-test placement, per-model anchors, light estimation, depth occlusion. |
| iOS Safari | AR Quick Look | One model at a time in Apple's own viewer, with real ARKit tracking, scale and occlusion. The model is converted to USDZ on the device. Camera passthrough with gyro world-lock composes the multi-model scene in-page alongside it. |
| Android without WebXR | Scene Viewer | One model at a time through ARCore, with a browser fallback if ARCore is missing. |
| Desktop | Preview | Grid floor, drag-look, QR hand-off to a phone. |
| Headsets | WebXR | Same as Android Chrome. |

The **AR** button in the top bar always takes the best path the device has, labels itself so it
never promises the wrong one, and acts on the selected model (or the last one placed).

Camera and WebXR both need a secure context: `https://` or `localhost`.

### Placing one model in someone's real room

On a device with WebXR the AR button goes straight into an immersive session. Everywhere else
it opens the **hand-off sheet**: which model is going, a picker when the scene holds more than
one, and a single primary button that opens the device's own AR viewer.

The sheet exists for one specific reason, and it is worth knowing about if you are building
your own UI on top of this package:

> **iOS opens AR Quick Look only while the page still holds the user gesture that asked for
> it.** Converting a GLB to USDZ takes a second or two. Start the conversion inside the tap
> handler and by the time the `<a rel="ar">` is clicked the gesture has expired, Safari
> silently declines, and the button looks broken. That is the single most common reason a
> "View in AR" button does nothing on an iPhone.

There is a second trap right behind it, and it is worse because the failure looks like success:

> **Safari decides whether a URL is an AR asset from its file extension.** A `blob:` URL has no
> path, so it has no extension. Hand one to `<a rel="ar">` with no filename and Safari still
> opens Quick Look, but as a generic 3D preview: the viewer comes up in **Object** mode with AR
> unavailable. Setting `download="something.usdz"` on the anchor gives Safari the name it
> sniffs, and Quick Look enters AR. `openQuickLook()` does this for you.

So the package splits preparing from opening, and never does them in one tap:

```js
import { prepareNativeAr, isQuickLookReady } from '3d-ar-studio';

// Ahead of the tap: convert, cache, and keep the result.
const handoff = await prepareNativeAr({
  src: 'https://example.com/chair.glb',
  title: 'Chair',
  key: 'chair@1.0',            // cache identity; include the scale if you bake one in
});

// Inside the tap, synchronously. No await between the click and open().
button.addEventListener('click', () => handoff?.open());
```

`prepareNativeAr` resolves to `null` on a device with no native AR viewer, `{ viewer:
'quicklook' }` on iOS with a `blob:` USDZ ready to open, and `{ viewer: 'sceneviewer' }` on
Android, where nothing needs converting at all. Conversions are cached (four at a time,
least-recently-used, object URLs revoked on eviction); `isQuickLookReady(key)`,
`releaseQuickLook(key)` and `clearQuickLookCache()` let you drive that cache yourself.

The studio warms the cache in the background for whichever model the button would send, which
is why the second tap of the day is instant. `placeInYourSpace()` still exists and still does
both halves in one call: reach for it when the USDZ is already cached, or when you are calling
it from your own already-prepared button.

Exporting from the live scene rather than refetching the GLB is deliberate too: no second
download, no second CORS round trip, and the person gets the pose and the size they are
looking at. `objectToUsdzBlob(object3D)` is exported if you want that for your own three.js
scene.

### Why a model hangs in the air instead of resting on your floor

The third trap, and the one that survives both of the others:

> **AR Quick Look anchors the scene's ORIGIN to the plane it detects, and never looks at the
> geometry.** A GLB authored around its bounding-box centre arrives half-buried; one authored
> around a distant scene origin arrives floating across the room at whatever height it was
> modelled at. Both read as broken tracking, and no anchoring property fixes either: the
> content has to be moved.

Every export from this package is therefore stood on `y = 0` with its footprint centred over
the origin before it is written. `groundOnFloor()` is exported if you want to do that to your
own scene.

Two smaller ones ride along with it:

> **`USDZExporter` walks `scene.children` and writes each node's LOCAL matrix**, so the
> transform on the object you hand it is never written at all. Set a scale on the root and the
> file comes out at the original size with no warning. `usdzExportRoot()` wraps content in an
> identity root plus a `Model` stage node, and every placement this package applies rides on
> the stage, which does get written.

> **USDZ is metres** (`metersPerUnit = 1`). A 75 cm prop authored in centimetres arrives 75 m
> tall, too large for any plane ARKit found indoors, and swims around the viewer. Pass
> `{ fit: true }` to `sceneToUsdzBlob()` (`glbUrlToUsdzBlob()` already does) to normalize a
> model straight off the network. Anything already within 2x of a believable real-world size
> is left exactly as authored.

And the one that looks most like broken tracking of all:

> **Quick Look does not place a model until ARKit has found a plane big enough to hold it.**
> Until then it hangs aligned to the camera and travels with the phone. Past a certain size
> there is no such plane in an ordinary room, so it never lands at all. Every export is capped
> at `MAX_AR_FOOTPRINT_M` (2.5 m) and `MAX_AR_HEIGHT_M` (2.5 m) by `clampToPlaceableSize()`.
> A ceiling, not a normalizer: furniture, people and props go through untouched.

### The camera is one client at a time

The studio releases its `getUserMedia` passthrough on the way into the device's AR viewer and
restarts it when you come back. Leave the page's stream running and ARKit starts against a
camera another process is already holding: the model appears, and then world tracking and
plane detection never converge, so it drifts with the phone instead of settling. If you drive
the hand-off yourself from your own camera UI, stop your tracks before you call `open()`.

Passthrough itself is a gyroscope over a video feed: it turns with you, and that is all. It has
no plane detection and no positional tracking, so it will never hold a model to a spot on a
real floor. On iOS that is what Quick Look is for, and the studio's status line says so.

---

## Development

```bash
npm install
npm test                 # 80 unit tests, no browser needed
npm run build            # dist/ bundles
npm run build:site       # docs/ (the GitHub Pages site)
npm run test:browser     # end-to-end checks in a real browser (needs Playwright)
npm run inspect          # MCP Inspector against the local server
```

The published site is committed under `docs/` and served by GitHub Pages from the `main`
branch. There is no CI workflow: `npm run build && npm run build:site`, commit, push.

---

## FAQ

### Does 3D AR Studio work on iPhone?

Yes, through Apple's AR Quick Look, because iOS Safari has no WebXR. Tapping **Place in your space** converts the model to USDZ on the device and opens it with real ARKit tracking, one model at a time. The in-page multi-model scene stays available alongside it with camera passthrough, but passthrough has no plane detection.

### Do I need an API key or an account to use it?

Not to run the studio, browse the free CC0 model library, arrange models or share scenes. Only text-to-3D generation needs a free three.ws account: pass its key as `generate: { apiKey }` (or the `api-key` attribute), or set `THREE_WS_API_KEY` for the MCP server. A key placed in a public page is readable by anyone, so on a public site point `generate.endpoint` at a route on your own server.

### How do I add it to Claude Desktop, Cursor or another MCP client?

Add an `mcpServers` entry that runs `npx -y 3d-ar-studio-mcp`, as shown in the MCP server section, and optionally set `THREE_WS_API_KEY` in its `env`. It exposes six tools: `generate_3d_model`, `check_generation`, `search_models`, `compose_ar_scene`, `export_ar` and `create_ar_page`. Everything except `generate_3d_model` works without a key.

### Why does my "View in AR" button do nothing on an iPhone?

iOS only opens Quick Look while the page still holds the tap that asked for it, and converting a GLB to USDZ takes longer than that. Call `prepareNativeAr()` ahead of the tap to convert and cache the file, then call `handoff.open()` synchronously inside the click handler, as in the code above. The bundled studio does this for you.

### Why do my own models fail to load?

Almost always CORS. The browser loads each `.glb` directly, so the host serving it must send an `access-control-allow-origin` header that allows your page. Model URLs must also be https or site-relative, and the studio reports the failure in its status line.

### Can I use my own model catalogue instead of the built-in library?

Yes. Set the `assets` option to a JSON manifest URL, a list you hold in code with `staticSource()`, or a custom source object with a `list()` function, or combine several as tabs. Visitors can also override it with `?assets=<https url>` unless you set `allowUrlOverride: false`.

### Is it free to use, and under what licence?

The package is Apache-2.0 and the default model library is CC0, so it is free to use in commercial projects. The default generation and animation endpoints are hosted by three.ws, and every one of them is a URL option you can change.

## Licence and credits

Apache-2.0.

The bundle includes [three.js](https://threejs.org) (MIT) and
[colyseus.js](https://colyseus.io) (MIT). The default model library is CC0 content from
[Poly Haven](https://polyhaven.com), and the default generation and animation lanes are hosted
by [three.ws](https://three.ws). None of them is required: every one is a URL you can change.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/3D-AR-Studio&type=Date)](https://www.star-history.com/#nirholas/3D-AR-Studio&Date)

<!-- three.ws:growth -->
## Support the project

If 3D-AR-Studio saves you time, **[star it on GitHub](https://github.com/nirholas/3D-AR-Studio)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=3D-AR-Studio%3A%20Drop%20a%20full%20augmented-reality%20studio%20into%20any%20web%20page&url=https%3A%2F%2Fgithub.com%2Fnirholas%2F3D-AR-Studio) · [Share on Bluesky](https://bsky.app/intent/compose?text=3D-AR-Studio%3A%20Drop%20a%20full%20augmented-reality%20studio%20into%20any%20web%20page%20https%3A%2F%2Fgithub.com%2Fnirholas%2F3D-AR-Studio) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2F3D-AR-Studio) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2F3D-AR-Studio&t=3D-AR-Studio%3A%20Drop%20a%20full%20augmented-reality%20studio%20into%20any%20web%20page) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2F3D-AR-Studio&title=3D-AR-Studio%3A%20Drop%20a%20full%20augmented-reality%20studio%20into%20any%20web%20page)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/3D-AR-Studio` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/3D-AR-Studio/issues) or [start a discussion](https://github.com/nirholas/3D-AR-Studio/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/3D-AR-Studio)](https://github.com/nirholas/3D-AR-Studio/graphs/contributors)

<!-- /three.ws:growth -->
