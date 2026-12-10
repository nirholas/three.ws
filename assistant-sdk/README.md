# @three-ws/assistant

@three-ws/assistant is a JavaScript widget and npm package for website owners and front-end developers that adds a floating 3D avatar chatbot, which can also speak any line you give it aloud, to a page with one script tag or one `init()` call.

A 3D avatar assistant for any website, in one script tag. A floating launcher opens a real, animated 3D avatar in a panel, standing directly on your page (transparent), or against a color or gradient. It has two modes:

- **Chat**: a real chatbot. Replies stream into a speech bubble above the avatar's head and optionally speak aloud. Default answers come from the platform's free model chain (no key, no account). Visitors can switch to their own Groq or OpenRouter key in the widget settings; the key stays in their browser.
- **Speak**: the avatar says exactly what you type, out loud, with a speech bubble. No model involved, browser text-to-speech, zero cost.

The avatar, chat, and speech run inside an iframe hosted on three.ws (`/assistant-frame`), so your page never sees model keys and the frame never sees your DOM. This package is the small host-side loader.

- Live builder and demo: [three.ws/assistant](https://three.ws/assistant)
- Docs: [three.ws/docs/assistant-widget](https://three.ws/docs/assistant-widget)
- Generate an MCP-driven config from any agent: [`@three-ws/assistant-mcp`](https://www.npmjs.com/package/@three-ws/assistant-mcp)

## Install

### 1. One tag (no build)

```html
<script src="https://three.ws/assistant/v1.js" async
  data-avatar="/avatars/selfie-girl.glb"
  data-name="Atelier AI"
  data-greeting="Ask anything about Atelier."
  data-context="Atelier is a design studio for 3D artists."
  data-bg="transparent"
  data-accent="#f97316"></script>
```

### 2. npm

```bash
npm install @three-ws/assistant
```

```js
import ThreeAssistant from '@three-ws/assistant';

ThreeAssistant.init({
  avatar: '/avatars/selfie-girl.glb',
  name: 'Atelier AI',
  greeting: 'Ask anything about Atelier.',
  context: 'Atelier is a design studio for 3D artists.',
  bg: 'transparent',
});
```

## Options

Every option is a config key (npm) or a `data-*` attribute (one-tag). Unknown or invalid values are re-validated inside the frame and fall back to a safe default, so a bad value never breaks the page.

| Key / attribute | Values | Default | Description |
| --- | --- | --- | --- |
| `avatar` / `data-avatar` | avatar id, `/avatars/*.glb`, or a GLB URL | default mannequin | Which body to load. External URLs must be GLB/GLTF/VRM on an allow-listed host (three.ws, R2, Ready Player Me). |
| `agent` / `data-agent` | a three.ws agent id | none | Load that agent's avatar instead. |
| `bg` / `data-bg` | `transparent`, `#hex`, a preset (`ember`, `ocean`, `violet`, `forest`, `dusk`, `slate`), or `gradient:#a,#b,angle` | `transparent` | `transparent` floats the avatar over your page; anything else paints the panel. |
| `mode` / `data-mode` | `chat`, `speak`, `both` | `both` | `both` shows a Chat / Speak toggle. |
| `name` / `data-name` | text (60) | `Assistant` | Header title and chatbot persona name. |
| `greeting` / `data-greeting` | text (200) | mode default | First speech bubble on open. |
| `context` / `data-context` | text (500) | none | What the chatbot should know about your site. |
| `accent` / `data-accent` | `#hex` | `#f97316` | Launcher, send button, focus rings. |
| `position` / `data-position` | `right`, `left` | `right` | Launcher corner. |
| `voice` / `data-voice` | `false` | on | Start with voice muted. |
| `badge` / `data-badge` | `false` | on | Hide the three.ws attribution badge. |
| `open` / `data-open` | present | closed | Start with the panel open. |
| `origin` | URL | `https://three.ws` | Frame host (self-hosting only; npm config key). |
| `data-manual` | present | auto | One-tag only: do not auto-mount; call `ThreeAssistant.init()` yourself. |

## API

`window.ThreeAssistant` (one-tag) and the default export (npm) share the same API:

```js
ThreeAssistant.init(config);   // replaces any existing instance, returns the Assistant
ThreeAssistant.open();
ThreeAssistant.close();
ThreeAssistant.toggle();
ThreeAssistant.say('Welcome to the sale!'); // opens and speaks the line aloud
ThreeAssistant.setMode('speak');            // or 'chat' (only when mounted with mode 'both')
ThreeAssistant.destroy();
ThreeAssistant.instance;        // the live Assistant, or null
```

Named exports are also available for tree-shaking bundlers:

```js
import { init, say, createAssistant, VERSION } from '@three-ws/assistant';
```

`createAssistant({ origin })` returns an isolated API bound to a specific frame host, if you run more than one or self-host.

## Events

Listen once on `window` for the widget lifecycle:

```js
window.addEventListener('three-assistant', (e) => {
  // e.detail.type: 'ready' | 'open' | 'close' | 'message' | 'speak:start' | 'speak:end' | 'error'
  if (e.detail.type === 'message') {
    console.log(e.detail.payload.role, e.detail.payload.content);
  }
});
```

## How it works

The launcher and panel are plain DOM this package injects. The panel holds an `<iframe>` pointing at `https://three.ws/assistant-frame?<your config>`. Inside that frame: a Three.js avatar with idle, wave, and talking animations; a head-anchored speech bubble; streaming chat over the platform's free model chain (or the visitor's own key, sent browser-to-provider); and Web Speech text-to-speech. Config crosses to the frame as query params and is re-validated there, so a hostile embedding page cannot inject CSS or URLs. Host and frame talk over a tiny `postMessage` protocol on the `three-assistant` channel.

## Develop

```bash
npm install     # esbuild for the build, jsdom for the DOM tests
npm run build   # esbuild -> dist/assistant.mjs + dist/assistant.global.js
npm test        # node --test: the pure loader logic, plus the mounted widget under jsdom
npx serve .     # after build, open http://localhost:3000/examples/
```

Serve this package root, not `examples/`: the example page loads the build you
just made from `../dist/`, which a server rooted at `examples/` cannot reach.
The page talks to the live `three.ws` frame, so chat, voice, and the avatar all
work from `localhost` with no extra setup.

## FAQ

### How do I add a 3D avatar chatbot to my website?
Paste the one-tag snippet from the Install section before `</body>`: `<script src="https://three.ws/assistant/v1.js" async data-name="..." data-greeting="..."></script>`. In a bundled app run `npm install @three-ws/assistant` and call `ThreeAssistant.init({ ... })`. Both paths mount a floating launcher in the corner you choose with `position`.

### Does it need an API key or an account?
No. Chat replies come from the platform's free model chain by default, and Speak mode uses the browser's text-to-speech with no model at all. A visitor can optionally enter their own Groq or OpenRouter key in the widget settings, and that key is sent from their browser to the provider.

### Can the avatar speak a line I choose, without using an AI model?
Yes. Call `ThreeAssistant.say('Welcome to the sale!')`: it opens the panel and the avatar speaks the text aloud with a speech bubble, using Web Speech text-to-speech. Text is capped at 600 characters per call, and a call made before the frame is ready is queued and played once it loads. Set `mode: 'speak'` if you want the widget to be Speak-only.

### How do I teach the chatbot about my site?
Set the `context` option (or `data-context`) to a description of your business, and `name` and `greeting` to shape the persona. The `context` text (cut to 500 characters inside the frame) is passed to the chatbot as background about your site. There is no document upload in this package.

### Can I use my own avatar or a transparent background?
Yes. `avatar` takes an avatar id, an `/avatars/*.glb` path or a GLB URL on an allow-listed host, and `agent` loads a three.ws agent's avatar. `bg` defaults to `transparent`, so the avatar stands directly on your page. Any color, preset or `gradient:` value paints a panel instead.

### How do I react to what the widget does?
Listen for the `three-assistant` event on `window`. `e.detail.type` is one of `ready`, `open`, `close`, `message`, `speak:start`, `speak:end` or `error`, and `e.detail.payload` carries the data, for example the `role` and `content` of a chat message.

### The panel is blank or never loads. What should I check?
The avatar runs in an iframe served from `https://three.ws/assistant-frame`, so your Content-Security-Policy must allow that origin in `frame-src` (and the script origin in `script-src` for the one-tag build). If you self-host the frame, set the `origin` option to your host.

## License

Proprietary. Free to embed on any site via the published builds (the one-tag CDN script or this npm package). See [LICENSE](./LICENSE).
