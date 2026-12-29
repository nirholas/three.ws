# Your first three.ws agent

The three.ws agent starter is a no-build web page template that puts a live, animated 3D agent
on a site with one script tag and one `<agent-3d>` element, for developers who want a working
embed to edit. Open the repository in GitHub Codespaces and the demo starts automatically.

## Start in Codespaces

Use **Code > Codespaces > Create codespace on main**. When the forwarded port opens, the page
shows a real `<agent-3d>` component using the production three.ws CDN.

For a local checkout (Node.js `^22.20.0` or `>=24.5.0`, the `engines` range in `package.json`):

```bash
npm ci
npm run dev
```

Open <http://localhost:4173>. `npm run dev` runs `serve` on port 4173; there is no bundler.

## Make the character yours

Run this in the terminal:

```bash
export THREE_WS_API_KEY=sk_live_...   # from https://three.ws/dashboard/api-keys
npm create @three-ws/agent "a friendly robot guide"
```

Making a model needs a three.ws account (a free one is enough), so set `THREE_WS_API_KEY` to a key
from [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) first. The command uses the
free generation lane, downloads the finished GLB, and creates a working page. The model is saved to
your account, unlisted until you share it. Replace the `body` URL in `index.html` with
the generated model URL or a path to the downloaded `agent.glb`.

## The whole integration

```html
<script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js"></script>
<agent-3d body="https://three.ws/avatars/default.glb" name="Nova"></agent-3d>
```

`app.js` adds two real interactions: it finds a wave in the live animation catalog and calls
`playClip()`, and it calls `speak()` for a talking gesture.

## Verify

```bash
npm test
```

Continue with [LEARN.md](./LEARN.md), then explore the
[web component API](https://three.ws/docs/web-component) and the
[visual creator](https://three.ws/create).

## FAQ

### How do I run the three.ws agent starter locally?
Run `npm ci` and `npm run dev`, then open <http://localhost:4173>. It needs Node.js `^22.20.0` or `>=24.5.0`. There is no build step: `index.html` loads the component from the three.ws CDN and `app.js` wires the buttons.

### Does the starter need an API key or an account?
No. The demo page loads a default avatar and the live animation catalog from three.ws with no key. You only need a free three.ws account and `THREE_WS_API_KEY` when you generate your own character with `npm create @three-ws/agent`.

### How do I replace the default character with my own?
Generate one with `npm create @three-ws/agent "a friendly robot guide"`, then change the `body` attribute on the `<agent-3d>` element in `index.html` to the generated model URL or to the path of the downloaded `agent.glb`. Reload the page and the new model appears.

### Which script do I need to add the component to an existing site?
Add `<script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js"></script>` and an `<agent-3d body="..." name="..."></agent-3d>` element. That is the whole integration shown in the section above, and it works in plain HTML with no framework.

### What do the Wave and Speak buttons call?
Wave fetches the three.ws animation catalog (`/animations/manifest.json`), finds a clip whose name contains "wave" and calls `playClip()` on the element. Speak calls `speak()` for the built-in talking gesture. If the catalog has no wave clip, the Wave button falls back to speaking a greeting.

### How do I check that I did not break the starter?
Run `npm test`. It runs `scripts/check.mjs`, which confirms the required files exist, `index.html` still loads the component script and has the wave control, `app.js` waits for the component, and the dev container forwards port 4173.

### Does it work in GitHub Codespaces?
Yes. The dev container (`.devcontainer/devcontainer.json`) uses a Node 22 image, runs `npm ci` after creation, starts `npm run dev` on every start, and forwards port 4173 so the browser opens on the demo.

## License

Apache-2.0
