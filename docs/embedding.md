# Embedding Guide

Embedding puts a live three.ws agent (a 3D avatar that can talk, gesture, and run skills) on any website or platform you control, from a one-line web component to a paste-a-link oEmbed. This guide covers every supported method and when to use each. To generate a ready-made snippet without reading further, publish a widget in Widget Studio at [three.ws/studio](https://three.ws/studio).

> **Audience:** Developers and no-code builders who want to add a three.ws agent to a website, app, or platform.

---

## Choosing your method

| Method | Complexity | Control | Best for |
|--------|-----------|---------|---------|
| [Web component](#web-component) | Low | Full JS API, CSS, events | Your own site; any modern framework |
| [iframe embed](#iframe-embed) | Very low | Limited (postMessage) | Third-party pages, CMS platforms, sandboxed contexts |
| [oEmbed (paste URL)](#oembed) | None | None | Notion, Ghost, Substack, WordPress |
| [Claude Artifact](#claude-artifact) | None | None | AI-generated interactive demos in Claude.ai |
| [Chat plugin](#chat-plugins-speraxos--lobechat) | None | Tool-driven | SperaxOS / LobeChat — the agent gets a body in the chat |

If you control the page, use the web component. If you're pasting into a CMS or embedding in a third-party context, use the iframe. If you just want to share a link and let the platform render it, paste the widget URL and let oEmbed do the rest.

---

## Web component

The `<agent-3d>` custom element is the recommended approach for any page where you can load external scripts.

### Basic setup

Load the hosted module (or install [`@three-ws/avatar`](https://www.npmjs.com/package/@three-ws/avatar) with npm and set `api-base="https://three.ws"` on the element; do not use the `three.ws` npm package for this element):

```html
<!-- 1. Load the library (pinned version + SRI) -->
<script
  type="module"
  src="https://three.ws/agent-3d/1.5.3/agent-3d.js"
  integrity="sha384-Kx2o1oxhJdGzON9574LO9bS1bQPng7vNq72jieKgr8bOYndg601OJnR9pwoSfkZ6"
  crossorigin="anonymous"
></script>

<!-- 2. Place the element -->
<agent-3d
  src="agent://base/42"
  style="width: 400px; height: 500px; display: block;"
></agent-3d>
```

That's the full install for most use cases. Everything else is optional.

### Source attributes

The element accepts several ways to point at an agent — pick one:

| Attribute | Example | Notes |
|-----------|---------|-------|
| `src` | `agent://base/42` | On-chain URI — the canonical form |
| `agent-id` + `chain-id` | `agent-id="42" chain-id="8453"` | Numeric token ID + chain ID |
| `agent-id` (CAIP-10) | `agent-id="eip155:8453:0xReg…:42"` | Fully qualified on-chain reference |
| `agent-id` (backend) | `agent-id="a1b2c3d4-e5f6-7890-abcd-ef1234567890"` | three.ws agent UUID |
| `manifest` | `ipfs://bafy.../manifest.json` | IPFS or HTTPS manifest URL |
| `body` | `https://three.ws/avatars/default.glb` | Bare GLB for an ad-hoc agent (viewer-only unless you also set `brain` and `key-proxy`) |

When multiple are set, priority is `src` > `agent-id` > `manifest` > `body`, except that `manifest` wins over a UUID `agent-id`.

**Ad-hoc agents talk too:** `body` (and a bare-GLB `src`) default to a silent
viewer. To give it a real conversation, set `brain` to a model id and `key-proxy`
to an endpoint on your own server. The element sends it Anthropic Messages API
requests; your endpoint adds the API key, so the key never reaches the page, and
returns the answer. Without `key-proxy` a bare GLB has no model to answer it.
Add `chat` for the chat box, and `instructions` for a system prompt:

```html
<agent-3d
  body="https://three.ws/avatars/realistic-female.glb"
  brain="claude-sonnet-4-6"
  key-proxy="https://your-site.com/api/llm"
  chat
  instructions="You are Maya, a friendly guide to this site."
></agent-3d>
```

To chat without a server of your own, embed a published agent by its three.ws id
(`agent-id="<uuid>"`) and add your domain to its [embed policy](#embed-policy);
three.ws then answers with a free model. Omit the `brain` attribute
entirely to keep a bare-GLB embed a pure, silent display
(see [Performance tips](#performance-tips)).

### Sizing

The element defaults to `width: 100%` and `height: 480px`. Set both in CSS to control its size.

```css
/* Fixed size */
agent-3d {
  width: 400px;
  height: 500px;
}

/* Responsive full-width */
agent-3d {
  width: 100%;
  height: 60vh;
}

/* 4:5 aspect ratio wrapper */
.agent-wrapper {
  position: relative;
  padding-top: 125%;
}
agent-3d {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
```

### Layout modes

All four modes run the same agent — only the layout differs.

**`inline`** (default) — flows with the document.

```html
<agent-3d src="agent://base/42" style="width: 100%; height: 480px"></agent-3d>
```

**`floating`** — fixed-position bubble; does not affect document flow. On screens under 480px wide it collapses to a pill that opens as a bottom sheet.

```html
<agent-3d
  src="agent://base/42"
  mode="floating"
  position="bottom-right"
  offset="24px 24px"
  width="320px"
  height="420px"
></agent-3d>
```

`position` accepts: `bottom-right` (default), `bottom-left`, `top-right`, `top-left`, `bottom-center`.

**`section`** — fills the width of its parent container, 480px tall by default. Ideal for hero sections.

```html
<section class="hero">
  <agent-3d src="..." mode="section"></agent-3d>
</section>
```

**`fullscreen`** — takes over the viewport. Trigger it programmatically, and set the mode back to `inline` to leave it.

```html
<button onclick="document.querySelector('agent-3d').setMode('fullscreen')">Meet the agent</button>
<agent-3d src="..." style="width: 100%; height: 480px"></agent-3d>
```

### Theming with CSS custom properties

All chrome lives inside the element's shadow DOM. The host page's CSS cannot leak in except through these custom properties:

```css
agent-3d {
  --agent-bubble-radius: 16px;
  --agent-accent: #3b82f6;
  --agent-surface: rgba(17, 24, 39, 0.9);
  --agent-on-surface: #f9fafb;
  --agent-chat-font: system-ui, sans-serif;
  --agent-mic-glow: #22c55e;
  --agent-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
}
```

### Poster

Set `poster` to an image URL to show it while the model loads:

```html
<agent-3d src="agent://base/42" poster="./leo.webp"></agent-3d>
```

### JavaScript API

```js
const el = document.querySelector('agent-3d');

// Conversation
await el.say('Hello!');
const reply = await el.ask('What can you help me with?');
el.clearConversation();

// Animations
await el.wave({ style: 'enthusiastic' });
await el.lookAt('user');
await el.play('clip-name');

// Skills
await el.installSkill('ipfs://bafy.../dance/');
el.uninstallSkill('dance');

// Layout
el.setMode('floating');
el.setPosition('bottom-right', '24px 24px');
el.setSize('320px', '420px');

// Lifecycle
el.pause();
el.destroy();
```

### Events

Most events bubble with `composed: true` (they cross shadow DOM boundaries). Listen for `agent:load-progress`, `skill:loaded`, and `skill:error` on the element itself.

```js
const el = document.querySelector('agent-3d');

el.addEventListener('agent:ready', e => {
  console.log('Agent loaded:', e.detail.agent);
});

el.addEventListener('brain:message', e => {
  console.log(`${e.detail.role}: ${e.detail.content}`);
});

el.addEventListener('voice:speech-start', e => {
  console.log('Agent speaking:', e.detail.text);
});
```

Key events: `agent:ready`, `agent:load-progress`, `agent:error`, `brain:message`, `brain:thinking`, `brain:stream`, `voice:speech-start`, `voice:speech-end`, `voice:transcript`, `voice:listen-start`, `skill:loaded`, `skill:tool-called`, `skill:purchased`.

### Performance and lazy loading

The element boots only when scrolled into the viewport (IntersectionObserver). Elements below the fold do not start their GL context until needed. Add `eager` to bypass this:

```html
<agent-3d src="..." eager></agent-3d>
```

The RAF loop pauses when the element is fully off-screen and resumes on re-entry. Rendering also pauses when the tab is hidden.

### CDN channels

| URL | Cache | Use when |
|-----|-------|---------|
| `/agent-3d/1.5.3/agent-3d.js` | immutable | **Production** — pin exact bytes |
| `/agent-3d/1.5/agent-3d.js` | 5 min | Follow patch releases automatically |
| `/agent-3d/1/agent-3d.js` | 5 min | Follow minor + patch releases |
| `/agent-3d/latest/agent-3d.js` | 5 min | Demos and prototypes only |

The current SRI hash for each release is at `/agent-3d/<version>/integrity.json`. A released version's bytes are frozen, so its hash never goes stale; the moving channels follow the current build and are not for SRI pinning ([details](./web-component.md#what-immutable-guarantees)). A UMD build (`agent-3d.umd.cjs`) is available at the same paths for non-ESM environments.

---

## iframe embed

For third-party pages, CMS platforms with strict CSP, or any context where you cannot load external scripts.

### Basic iframe

```html
<iframe
  src="https://three.ws/agent/{agent-id}/embed"
  width="400"
  height="500"
  frameborder="0"
  allow="camera; microphone; xr-spatial-tracking"
  title="three.ws"
></iframe>
```

The `allow` attribute controls browser feature access:
- `camera` — required for AR mode
- `microphone` — required for voice input
- `xr-spatial-tracking` — required for WebXR AR. Without this, `navigator.xr` is blocked inside the frame and the AR button will not appear even on supported mobile devices.

> See the [AR & WebXR guide](./ar.md) for the full platform compatibility matrix, USDZ pipeline details, and troubleshooting for embedded AR.

### Embed URL formats

| Content | URL |
|---------|-----|
| Backend agent | `/agent/{agent-id}/embed` or `/agent-embed.html?id={agent-id}` |
| On-chain agent | `/a/{chainId}/{agentId}/embed` |
| Widget (kiosk) | `/widget#widget={widget-id}&kiosk=true` (legacy `/app#widget=...` still works) |
| Model viewer only | `/#model={glb-url}` |

### postMessage protocol

The embed and host page communicate via `window.postMessage`. All messages carry an `agentId` so a host with multiple iframes can route deterministically.

**Host → iframe:**

```js
const iframe = document.getElementById('my-agent-iframe');
const agentId = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'; // must match the id in the iframe src

// Handshake — send once after iframe load
iframe.contentWindow.postMessage(
  { type: 'agent:hello', agentId },
  'https://three.ws'
);

// Trigger an action
iframe.contentWindow.postMessage(
  { type: 'agent:action', agentId, action: { type: 'speak', text: 'Hello!' } },
  'https://three.ws'
);

// Liveness probe
iframe.contentWindow.postMessage(
  { type: 'agent:ping', agentId, id: 'probe_1' },
  'https://three.ws'
);
```

**Iframe → host:**

```js
window.addEventListener('message', e => {
  // Always verify origin before trusting the message
  if (e.origin !== 'https://three.ws') return;

  const { type, agentId } = e.data;

  switch (type) {
    case 'agent:ready':
      console.log('Agent loaded:', e.data.name, 'capabilities:', e.data.capabilities);
      break;
    case 'agent:action':
      // Mirror of every action emitted inside the iframe
      console.log('Agent emitted:', e.data.action);
      break;
    case 'agent:resize':
      // Preferred iframe height in CSS pixels
      iframe.style.height = e.data.height + 'px';
      break;
    case 'agent:pong':
      console.log('Pong received for probe:', e.data.id);
      break;
    case 'agent:blocked':
      console.warn('Embed policy denied this host for agent:', agentId);
      break;
  }
});
```

The `agent:ready` message is sent once on init and again in response to any `agent:hello` you send.

### Avatar-only embed: facial emotion

The avatar-only embed (`/embed/avatar/<handle>`, `/a-embed.html`) speaks its own `v1.avatar.*` bridge. When a spoken line is animated by NVIDIA Audio2Face-3D, the face carries the line's feeling as well as its words: Audio2Face drives brows, eyes and cheeks from the emotion it is given, and the player carries that emotion on to head nods, tilt and gaze. The mapping is tuned per rig kind (ARKit blendshapes, VRM expressions, Oculus viseme rigs).

URL parameters set the embed-wide default:

| Parameter | Values | Default |
|-----------|--------|---------|
| `emotion` | `auto` (read the feeling from the line's text), `off` (neutral face), or an intent: `neutral`, `joy`, `celebration`, `curiosity`, `surprised`, `concern`, `empathy`, `sad`, `angry` | `auto` |
| `emotionStrength` | `0` to `1`: how strongly emotion reaches brows, eyes, cheeks and head. `0` is the same as `off` | `0.6` |
| `emotionUi` | `0` hides the small on-face emotion control | shown |

From the host page:

```js
const frame = document.getElementById('avatar-frame').contentWindow;

// One line with its own feeling. `emotion` is an intent, 'auto', 'off',
// or an Audio2Face channel map such as { joy: 0.8, amazement: 0.3 }.
// With 'auto', `emotionText` (if given) is read instead of `text`, so an
// agent can pass the reply it wrote while the audio says something shorter.
frame.postMessage(
  { type: 'v1.avatar.speak', audioUrl: 'https://example.com/line.wav', emotion: 'joy' },
  'https://three.ws'
);

// Change the embed-wide setting: on/off, strength and the default intent.
frame.postMessage({ type: 'v1.avatar.emotion', enabled: true, strength: 0.8, emotion: 'auto' }, 'https://three.ws');
```

The embed answers:

| Message | Payload | Meaning |
|---------|---------|---------|
| `v1.avatar.emotion:state` | `{ enabled, strength, emotion }` | The current setting, after any change |
| `v1.avatar.speak:a2f` | `{ frames, fps, emotion }` | Audio2Face took over the face for this line. `emotion` is `{ intent, dominant }` (the intent as resolved, the channel the face actually showed most) or `null` |

### Structured host protocol (Claude.ai / LobeHub)

Platforms like Claude.ai and LobeHub use the versioned `EMBED_HOST_PROTOCOL` envelope for richer bidirectional communication:

```json
{ "v": 1, "type": "<direction>.<category>", "id": "<optional>", "payload": { ... } }
```

Direction is `host.*` (platform → embed) or `embed.*` (embed → platform). Key types:

| Type | Direction | Purpose |
|------|-----------|---------|
| `host.hello` | host → embed | Introduce the host (name, version, userId) |
| `host.chat.message` | host → embed | Deliver a user or assistant turn |
| `host.action` | host → embed | Trigger `speak`, `emote.wave`, etc. |
| `host.theme` | host → embed | Switch `dark` / `light` |
| `embed.ready` | embed → host | Agent is live; reports capabilities |
| `embed.event` | embed → host | Lifecycle events (`agent.speaking`, `agent.idle`) |
| `embed.request` | embed → host | Ask host for data; host replies with `host.response` |

Unknown message types must be silently ignored on both sides. Messages missing `v: 1` or `type` are malformed and must be discarded.

---

## Embed policy

By default the allowlist of a three.ws agent is empty, so other websites cannot embed it. To choose which domains can embed yours, save a policy for the agent (the dashboard, or `PUT /api/agents/{id}/embed-policy`); the embed page reads it from `GET /api/agents/{id}/embed-policy`. A flat policy looks like this:

```json
{
  "mode": "allowlist",
  "hosts": ["yourwebsite.com", "*.yourwebsite.com"]
}
```

| `mode` | Behaviour |
|------|-----------|
| `allowlist` | Only listed hosts can embed |
| `denylist` | All hosts can embed except listed ones. The web component loads, but its chat answers only on hosts in an `allowlist` |

With no policy saved, the agent embeds only on three.ws itself. A saved policy may also switch the iframe surface off (`surfaces.iframe: false`), which blocks cross-origin framing regardless of `mode`; the flat `{ mode, hosts }` form above is accepted and normalized to `origins: { mode, hosts }`. Wildcard patterns (`*.example.com`) match all subdomains. When the iframe is blocked, it posts `{ type: 'agent:blocked', agentId }` to the parent and shows a link to open the agent directly on `three.ws`.

---

## Chat plugins (SperaxOS / LobeChat)

Give an agent a body inside an AI chat host. SperaxOS and LobeChat are the same plugin lineage, so three.ws ships one **standalone plugin** that targets both — a hosted iframe the platform frames in its chat panel, plus four LLM-callable tools. When the model calls a tool, the avatar speaks, gestures, or shifts its body language in real time.

### Install

Paste the manifest URL into the host's custom-plugin dialog:

| Host | Manifest URL |
|------|--------------|
| SperaxOS | `https://three.ws/.well-known/sperax-plugin.json` |
| LobeChat | `https://three.ws/.well-known/chat-plugin.json` |

Then set the one setting — your **Agent ID** (a UUID from the dashboard). No API key, no bundle to install.

### Tools the model can call

| Tool | Arguments | Effect |
|------|-----------|--------|
| `render_agent` | `{ agentId }` | Bind / swap the avatar to an agent |
| `speak` | `{ text, sentiment? }` | Speak aloud with emotional valence (`-1`…`1`) |
| `gesture` | `{ name: wave\|nod\|point\|shrug }` | Play a physical gesture |
| `emote` | `{ trigger, weight? }` | Blend an emotion into the Empathy Layer |

`render_agent` verifies the binding before it answers: a UUID `agentId` is looked up on the platform, so a typo in your plugin settings comes back as a `404 not_found` telling you to recopy the ID from the dashboard instead of a silent no-op. A resolved agent's name is returned as `agentName` and included in the model-facing message. Use the agent's UUID; `@handle` values are not supported.

### Protocol

The host renders the manifest's `ui.url` iframe and delivers the triggering call over postMessage. Channel names differ only by prefix — `speraxos:` on SperaxOS, `lobe-chat:` on LobeChat — and are otherwise identical:

```json
{
  "type": "speraxos:init-standalone-plugin",
  "payload": { "apiName": "speak", "arguments": "{\"text\":\"Hi\",\"sentiment\":0.4}" },
  "settings": { "agentId": "<uuid>" }
}
```

The iframe announces itself with `{ type: '<ns>:plugin-ready-for-render' }`, then parses `payload.apiName` + the JSON-string `payload.arguments` and drives the `<agent-3d>` element. In parallel, the host's gateway POSTs the arguments to the tool's endpoint (`/api/chat-plugin/{tool}`, with the user's settings in the `Sperax-Plugin-Settings` header) to get the concise result the model reads back.

Full setup, submission, and chain notes: [`/sperax/README.md`](https://three.ws/sperax/README.md).

---

## oEmbed

Many platforms support oEmbed — paste a URL and the platform auto-fetches a rich preview. No code required.

Supported platforms include: Notion, Substack, Ghost, WordPress, Medium, and any platform that implements the oEmbed spec.

### Steps

1. Publish your widget — make it public in Widget Studio.
2. Get the widget's public URL: `https://three.ws/w/{widget-id}`
3. Paste the URL directly into Notion, Substack, etc.
4. The platform fetches the oEmbed endpoint and renders a sandboxed iframe.

### oEmbed endpoint

```
GET https://three.ws/api/widgets/oembed?url={widget-url}
```

Optional parameters: `format=json|xml`, `maxwidth`, `maxheight`.

Returns a `type: rich` payload with an iframe HTML snippet. The iframe is sandboxed with `allow-scripts allow-same-origin allow-popups allow-forms`.

### oEmbed discovery

Widget pages include the oEmbed discovery link tag, so platforms that scan `<head>` find the endpoint automatically:

```html
<link rel="alternate" type="application/json+oembed"
  href="https://three.ws/api/widgets/oembed?url=https://three.ws/w/{id}"
  title="Widget name" />
```

---

## Claude Artifact

three.ws can be embedded inside Claude.ai artifacts for AI-generated interactive 3D demos.

### Using the artifact API

The simplest approach is the hosted artifact endpoint, which returns a complete self-contained HTML document:

```
GET https://three.ws/api/artifact?agent={agent-id}
```

| Parameter | Required | Notes |
|-----------|----------|-------|
| `agent` | one of | Agent ID from your dashboard |
| `model` | one of | HTTPS URL to a GLB file up to 6 MB, on three.ws or a supported storage host (viewer-only, no persona) |
| `theme` | no | `dark` (default) or `light` |
| `idle` | no | Animation clip name to play on idle |
| `bg` | no | Background hex color (without `#`) |

Exactly one of `agent` or `model` must be provided.

Paste the returned HTML into an artifact. Do not point an artifact's iframe at this URL: Claude's sandbox blocks frames from other sites.

---

## Framework integration

### React

Web components work natively in React, but you need to load the library script and listen to custom events correctly:

```jsx
import { useEffect, useRef } from 'react';

export function AgentEmbed({ agentId }) {
  const ref = useRef(null);

  useEffect(() => {
    const el = ref.current;
    const handleReady = e => console.log('Agent ready:', e.detail.agent);
    const handleMessage = e => console.log('Agent said:', e.detail.content);

    el.addEventListener('agent:ready', handleReady);
    el.addEventListener('brain:message', handleMessage);
    return () => {
      el.removeEventListener('agent:ready', handleReady);
      el.removeEventListener('brain:message', handleMessage);
    };
  }, []);

  return (
    <agent-3d
      ref={ref}
      src={`agent://base/${agentId}`}
      style={{ width: '400px', height: '500px', display: 'block' }}
    />
  );
}
```

Load the library script once in your app's `index.html` or root layout:

```html
<script type="module"
  src="https://three.ws/agent-3d/1.5.3/agent-3d.js"
  crossorigin="anonymous">
</script>
```

### Next.js

The web component requires browser APIs and cannot run during server-side rendering. Use `dynamic` with `ssr: false`:

```jsx
// components/AgentEmbed.jsx — the actual component
export function AgentEmbed({ agentId }) {
  return (
    <agent-3d
      src={`agent://base/${agentId}`}
      style={{ width: '400px', height: '500px', display: 'block' }}
    />
  );
}
```

```jsx
// In the page that uses it
import dynamic from 'next/dynamic';

const AgentEmbed = dynamic(
  () => import('../components/AgentEmbed').then(m => m.AgentEmbed),
  { ssr: false }
);
```

Also add the script tag to `pages/_document.js` or your root layout:

```jsx
<Script
  src="https://three.ws/agent-3d/1.5.3/agent-3d.js"
  type="module"
  strategy="beforeInteractive"
/>
```

### WordPress

Install the **three.ws Agent** plugin ([`integrations/wordpress/three-ws-agent/`](../integrations/wordpress/three-ws-agent)): a Gutenberg block (category: Embeds) with an inspector panel for On-chain URI, Agent ID, Chain ID, Model URL, Background and Framing, plus a `[three_ws_agent]` shortcode for the classic editor, widgets, and theme templates:

```
[three_ws_agent src="agent://base/42" background="dark" framing="portrait"]
```

Both render identical markup and enqueue the same SRI-pinned loader script, so there is no divergence between the block editor's preview and the published page. No build step and no npm. See the plugin's [README](../integrations/wordpress/three-ws-agent/README.md) for layout and local testing with the official Plugin Check tool.

### Squarespace

Add the script tag via Settings → Advanced → Code Injection → Header. Place the element in a Code block on any page.

### Framer

Install the **three.ws Agent** code component ([`integrations/framer/`](../integrations/framer)): paste `pinned-release.ts`, `Agent3DView.tsx`, and `Agent3D.tsx` into a Framer project's code file panel, then drag the component onto the canvas. Property controls expose On-chain URI, Agent ID, Chain ID, Model URL, Background, Framing, Poster and Autoplay, no code required after setup. See the component's [README](../integrations/framer/README.md).

### Webflow

Install the **three.ws Agent** Code Component ([`integrations/webflow/`](../integrations/webflow)) with `webflow devlink import` into a Webflow Workspace, then drag it from the Components panel in the Designer. The same On-chain URI / Agent ID / Chain ID / Model URL / Background / Framing / Poster / Autoplay props are exposed in the Properties panel. See the component's [README](../integrations/webflow/README.md).

For a quick embed with no library install, use an **Embed** block instead: load the script in Page Settings → Custom Code → `<head>`, then add an HTML Embed element anywhere on the page:

```html
<script type="module"
  src="https://three.ws/agent-3d/1.5.3/agent-3d.js">
</script>
```

```html
<agent-3d src="agent://base/42" style="width:100%;height:500px"></agent-3d>
```

### Shopify

Add the script tag to `theme.liquid` inside `<head>`, then use `<agent-3d>` directly in product page templates or section files.

Want a guide that *walks the storefront* (spotlighting sections, narrating, free-roaming) instead of a boxed embed? That's the tour SDK, not `<agent-3d>` (it needs host-DOM access an iframe/web component doesn't have). Follow the [3D store guide for Shopify tutorial](./tutorials/shopify-store-guide.md).

---

## Performance tips

**One embed per page:** Each `<agent-3d>` element owns a WebGL context. Most browsers cap total contexts at 8–16. If you have multiple embeds on one page, consider using iframes; `<agent-stage>` does not share a context between its agents.

**Static display (no chat):** Add `kiosk` to hide all UI chrome — chat input, controls, validator overlay. Faster initial render.

```html
<agent-3d src="agent://base/42" kiosk></agent-3d>
```

**Viewer-only (no LLM):** For bare-GLB embeds (`body` or a `.glb` `src`), simply omit the `brain` attribute; without it the LLM client never loads and the embed stays a silent display.

**Lazy loading:** The element is lazy by default (IntersectionObserver). Don't add `eager` unless the agent needs to be ready before it's visible (e.g., audio that should preload).

---

## Accessibility

**iframes:** Always include a `title` attribute.

```html
<iframe src="..." title="Coach Leo, your fitness guide"></iframe>
```

**Web component:** The canvas has an `aria-label` built from the manifest's `name` and `description`. Override it with the `alt` attribute. All buttons are keyboard-reachable.

**Reduced motion:** The element respects `prefers-reduced-motion` — floating mode transitions are disabled and an avatar without chat holds a still idle pose. With chat on, the idle animation keeps playing.

**Screen readers:** The 3D canvas is not screen-reader navigable. Provide fallback content for accessibility-sensitive contexts using the progressive enhancement pattern — any children of `<agent-3d>` are shown if JavaScript is unavailable:

```html
<agent-3d src="agent://base/42">
  <img src="./leo-poster.webp" alt="Coach Leo (three.ws, requires JavaScript)" />
</agent-3d>
```

---

## Analytics

The platform records widget impressions: the country and the referrer hostname, with no IP address, cookie or user ID. The widget's owner reads the totals from `/api/widgets/{id}/stats`. This covers impressions only: what a visitor types in a chat is sent to the AI provider that answers, and widget conversations can be kept as transcripts for the widget's owner.

---

## See also

- [Architecture Overview](architecture.md)
- [Agent System Overview](agent-system.md)
- [Web Component reference](web-component.md) — full attribute list
- [Widgets](widgets.md) — Widget Studio and widget types
- [specs/EMBED_SPEC.md](../specs/EMBED_SPEC.md) — authoritative web component spec
- [specs/EMBED_HOST_PROTOCOL.md](../specs/EMBED_HOST_PROTOCOL.md) — versioned postMessage protocol

---

## Runnable example

[`examples/`](https://github.com/nirholas/three.ws/tree/main/examples) Five single-file HTML embeds, with no build step: the bare avatar, the minimal page, the one-line demo, two agents in one scene, and the widget RPC bridge.
