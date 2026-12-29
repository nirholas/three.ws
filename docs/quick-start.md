# Quick Start — three.ws

Get a live three.ws agent on your page in under 10 minutes.

---

## Prerequisites

- **Browser:** Chrome 90+, Firefox 89+, or Safari 15+ (WebGL 2.0 required)
- **A 3D model:** GLB/glTF file. No model yet? Use the sample avatar below.

---

## Option A — CDN Drop-In (zero build step)

The fastest path. No npm, no bundler, no build step.

```html
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>My three.ws</title>
  <style>
    agent-3d { width: 400px; height: 500px; display: block; }
  </style>
</head>
<body>
  <script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js"></script>
  <agent-3d body="https://three.ws/avatars/michelle.glb"></agent-3d>
</body>
</html>
```

**What each part does:**

- `<script type="module">` — loads the self-contained ES module bundle. It registers the `<agent-3d>` custom element and bundles Three.js, so no other dependencies are required.
- `body="..."` — the URL of your GLB file. This is the 3D model the agent displays.
- The `width` and `height` CSS on `agent-3d` control the canvas size. The element is `display: block` by default at full container width.

**Lazy loading:** The component uses `IntersectionObserver` internally. The 3D scene doesn't boot until the element scrolls into view, so placing it below the fold has zero impact on initial page load. Add `eager` if you want it to start loading immediately:

```html
<agent-3d eager body="https://three.ws/avatars/default.glb"></agent-3d>
```

---

## Option B — npm Install

For projects that have a build step (Vite, Webpack, Create React App, Next.js, etc.):

```bash
npm install @three-ws/avatar three
```

Set `api-base="https://three.ws"` on the element when you use the npm package. Without it, agent, chat, and animation requests go to your own site.

### Plain JS / Vite

```js
import '@three-ws/avatar'; // registers <agent-3d> as a side effect

// The custom element is now available in HTML, or create it programmatically:
const agent = document.createElement('agent-3d');
agent.setAttribute('body', 'https://three.ws/avatars/default.glb');
agent.setAttribute('api-base', 'https://three.ws');
agent.style.cssText = 'width:400px;height:500px;display:block';
document.body.appendChild(agent);
```

### React / Next.js

```jsx
import '@three-ws/avatar';

export function AgentWidget() {
  return (
    <agent-3d
      body="https://three.ws/avatars/default.glb"
      api-base="https://three.ws"
      style={{ width: '400px', height: '500px', display: 'block' }}
    />
  );
}
```

React passes unknown attributes to native elements as-is, so all `<agent-3d>` attributes work without wrappers. In Next.js App Router, mark the importing module as a client component (`'use client'`) and load the package in the browser only: replace the import at the top with `useEffect(() => { import('@three-ws/avatar'); }, [])`, because the package needs browser APIs as soon as it is imported.

> Other published SDKs you may want alongside `@three-ws/avatar`:
>
> - `@three-ws/agent-ui` — an avatar overlay that reacts to the buttons, inputs, and navigation on your page
> - `@three-ws/sdk` — chat panel, on-chain registration, and `.well-known` manifests for your own agent
> - `@three-ws/solana-agent` — Solana wallets (keypair or browser), transfers, swaps, and x402 payments
> - `@three-ws/mcp-server` — MCP server you point Claude Desktop, Cursor, or Claude Code at

---

## Loading Your Own Model

### Accepted formats

| Format | Notes |
|--------|-------|
| **GLB** (binary glTF) | Recommended. Single file, no external dependencies. |
| **glTF 2.0** (JSON + assets) | Supported; all referenced files must be accessible. |
| **Draco-compressed meshes** | Supported — decoder loads automatically on first use. |
| **KTX2 compressed textures** | Supported — reduces GPU memory on compatible hardware. |

GLB is the best choice for embeds: one file, no CORS complexity, maximum compatibility.

### Pointing at a local file

```html
<!-- Relative path — works when serving from the same origin -->
<agent-3d body="./models/my-character.glb"></agent-3d>

<!-- Absolute URL — the server must send permissive CORS headers -->
<agent-3d body="https://three.ws/avatars/michelle.glb"></agent-3d>
```

See the [CORS gotcha](#cors) below if your GLB is on a different domain.

---

## Adding an AI Brain

The `brain` attribute turns the 3D viewer into a conversational agent. The free model runs behind the three.ws proxy, which answers for a saved agent: save one at [three.ws/create](https://three.ws/create) (free) and put its ID in `key-proxy`:

```html
<agent-3d
  body="https://three.ws/avatars/default.glb"
  brain="free"
  instructions="You are a friendly product guide. Help visitors find what they need."
  mode="inline"
  key-proxy="https://three.ws/api/llm/anthropic?agent=YOUR_AGENT_ID"
  chat
></agent-3d>
```

**Attribute reference:**

| Attribute | What it does |
|-----------|--------------|
| `brain` | `free` runs the free default model (`google/gemma-4-31b-it:free`). A model ID also works, if the `key-proxy` serves it: Claude ones such as `claude-opus-5`, `claude-sonnet-5` or `claude-haiku-4-5-20251001`, or free ones such as `google/gemma-4-31b-it:free` or `nvidia/nemotron-3.5-super-vl:free`. Through the three.ws proxy, a paid model runs only when the owner of the agent has set it. An agent loaded by `agent-id` ignores this attribute. Omit, or set `none`, for a viewer-only display with no AI. |
| `instructions` | System prompt for the agent's personality and role. |
| `mode` | Layout mode: `inline` (flows with page content), `floating` (fixed bubble in a corner), `fullscreen`, or `section`. Default: `inline`. |
| `key-proxy` | The server that answers. Either the three.ws proxy with the ID of an agent you own (add your domain to its allowlist under [API & Embed](https://three.ws/dashboard/api)), or your own endpoint that adds your LLM API key and forwards the request. Needed when you load a bare `body`; an agent loaded by its UUID in `agent-id` uses the platform proxy. |
| `chat` | Shows the chat input and microphone button. |
| `sign-language` | The avatar signs every reply in ASL fingerspelling plus its sign vocabulary (any value except `off`/`false` enables it; works at boot or toggled at runtime). See the [sign language guide](sign-language.md). |

The chat input and microphone button appear when `chat` is set, or when an agent is loaded by `agent-id`. The agent can play animations, look at the camera, and respond to voice input.

### Loading a named agent by ID

If you've registered an agent on the platform, load it by its UUID instead:

```html
<agent-3d agent-id="a1b2c3d4-e5f6-7890-abcd-ef1234567890"></agent-3d>
```

The element fetches the agent manifest — which includes the model URL, instructions, skills, and memory configuration — from the API. No other attributes needed with the hosted script; with the npm package, also set `api-base="https://three.ws"`.

---

## Using a Pre-Built Widget

The fastest path to an embeddable 3D experience is an iframe widget. Build one in [Widget Studio](https://three.ws/studio), then embed the snippet:

```html
<iframe
  src="https://three.ws/widget#widget=wdgt_YOUR_ID&kiosk=true"
  width="600"
  height="600"
  style="border:0;border-radius:12px;max-width:100%"
  allow="autoplay; xr-spatial-tracking; clipboard-write"
  loading="lazy"
></iframe>
```

### Widget types

| Type | Best for |
|------|----------|
| `turntable` | Hero banners, product showcases. Auto-rotate, no UI chrome. |
| `animation-gallery` | Showcasing a rigged avatar's full animation library. |
| `talking-agent` | Embodied chat — your agent on your site. |
| `passport` | On-chain identity card backed by ERC-8004. |
| `hotspot-tour` | Annotated 3D scenes with clickable points of interest. |

For the full widget API including `postMessage` events, see the [Widget docs](./widgets.md).

---

## First Steps After Loading

Once your agent is running:

1. **Orbit the model** — click and drag to rotate. Scroll to zoom. Right-click to pan.
2. **Play animations** — if your GLB has animation clips, open the Animations tab in the GUI panel (top-right corner in the app). Click any clip to play it.
3. **Edit materials** — the Material editor lets you adjust roughness, metalness, and color without touching code.
4. **Talk to the agent** — type in the chat input at the bottom, or click the microphone button and speak (HTTPS required for mic access).
5. **Link a wallet** — click the identity card to connect a wallet and create an on-chain identity for the agent.

---

## Common Gotchas

### CORS

If your GLB is hosted on a different origin than your page, the server must send:

```
Access-Control-Allow-Origin: *
```

Without this, the browser will block the fetch and the viewer will show a load error. Solutions:
- Serve GLBs from the same origin as your page.
- Use a CDN that sends permissive CORS headers (Cloudflare R2, AWS S3 with a CORS rule).
- Use the platform's hosted storage — uploads via the Studio are CORS-configured automatically.

### File size

GLB files over ~50MB will load slowly on typical connections. Use [Draco compression](https://github.com/google/draco) to shrink geometry by 10–15×:

```bash
# Via the glTF-Transform CLI
npx --yes @gltf-transform/cli draco input.glb output.glb
```

### HTTPS for voice

The browser's `getUserMedia` API (microphone access for push-to-talk) requires HTTPS. Localhost is exempt. If you're testing voice on a remote server, you must serve over HTTPS.

### CSP (Content Security Policy)

If your page has a strict `Content-Security-Policy`, the script embed needs:

```
script-src 'self' https://three.ws;
connect-src 'self' https://three.ws;
```

(Also allow whatever origin hosts your GLB files in `connect-src` if it differs.)

If you're embedding inside a sandboxed iframe, make sure the parent grants `allow-scripts allow-same-origin`. For sandboxed environments where the script embed won't work, use the iframe widget instead — it runs in its own browsing context and is unaffected by the parent CSP.

### Model doesn't appear

- Open the browser console. A CORS or 404 error will be logged with the URL.
- Confirm the file is valid GLB by dragging it into [the app](https://three.ws/) — it runs the full glTF-Validator.
- Very large or complex scenes may exceed mobile GPU limits. Test with a simpler model first.

---

## Next Steps

- [Embedding Guide](./embedding.md) — deep dive on attributes, events, and the JS API
- [Widget Types](./widgets.md) — full reference for iframe embeds and postMessage
- [Agent System](./agent-system.md) — how the brain, memory, and skills layers work
- [REST API](./api-reference.md) and [JavaScript API](https://three.ws/docs/js-api) — backend and in-browser surfaces
- [SDK Reference](./sdk.md) — `@three-ws/sdk`, `@three-ws/agent-ui`, `@three-ws/avatar`, `@three-ws/solana-agent`
