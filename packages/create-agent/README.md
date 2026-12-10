# @three-ws/create-agent

**One command from a sentence to a rigged 3D character you can put on your site.**

`@three-ws/create-agent` is a command line tool and Node.js library that turns a text description (or a public photo URL) into a rigged humanoid 3D model, then writes a ready-to-open project with a demo page and the `<agent-3d>` embed snippet. It is for developers and makers who want a character on a web page without opening a 3D tool. It needs Node.js `^22.20.0` or `>=24.5.0` (the `engines` range in `package.json`).

```bash
export THREE_WS_API_KEY=<your key>   # free, from https://three.ws/dashboard/api-keys
npm create @three-ws/agent "a friendly cartoon astronaut in a glossy white suit"
```

```
three.ws building "a friendly cartoon astronaut in a glossy white suit"
  a rigged humanoid, free lane

· sent to the three.ws forge
· generating the figure (15s)
· generating the figure, then the skeleton (60s)
✓ model ready
· downloading the model

Friendly Cartoon Astronaut is ready in 94s

  folder  a-friendly-cartoon-astronaut/
          index.html
          agent.json
          README.md
          agent.glb (3.4 MB)
  viewer  https://three.ws/viewer?src=…

  Paste this anywhere:

  <script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js"></script>

  <agent-3d body="https://three.ws/cdn/…/rigged.glb"
            name="Friendly Cartoon Astronaut"
            style="width:100%;max-width:420px;height:520px"></agent-3d>

  Open the demo:  npx serve a-friendly-cartoon-astronaut
```

Nothing to pay: the generation runs on the three.ws free lane, and the platform's own provider keys cover it. Making a model does need a free three.ws account, so every model has an owner who can publish or delete it (new models are unlisted until you publish them). Create an API key at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) and export it as `THREE_WS_API_KEY`, or pass `--api-key`. Without one the command stops before generating and says where to get a key.

## What you get

| File | What it is |
| --- | --- |
| `agent.glb` | The model, with a humanoid skeleton, so it can be posed and animated. Opens in Blender, Unity, Godot, or any glTF tool. |
| `index.html` | A working demo page. Double click it. |
| `agent.json` | The record: prompt, hosted URLs, backend, timing. |
| `README.md` | How to embed it and where to go next. |

## Options

```bash
npm create @three-ws/agent "a knight in worn steel armor" --out ./knight
npm create @three-ws/agent --photo https://example.com/me.jpg --name "Me"
npm create @three-ws/agent "a small ceramic frog figurine" --object
```

| Option | Meaning |
| --- | --- |
| `--photo <url>` | Build from a public https reference image instead of a description (alias `--image`) |
| `--out <dir>` | Where to write the project (default: a slug of the description; alias `-o`) |
| `--name <name>` | Display name (default: derived from the description) |
| `--object` | An object or prop (mesh only, free lane) instead of a rigged character (alias `--prop`) |
| `--no-download` | Keep the hosted model URL, skip writing `agent.glb` |
| `--json` | Print the result as JSON and nothing else |
| `--api-key <key>` | three.ws API key (default: the `THREE_WS_API_KEY` env var). The env var keeps the key out of your shell history. |
| `--origin <url>` | API origin (default `https://three.ws`) |
| `-h`, `--help` | Print usage and exit |

An unknown flag prints the usage text and exits with status 1. With no description and no `--photo`, the command prints usage and exits 1.

Describe **one full-body humanoid in a neutral standing pose** for the best rig. Lead with the subject, then materials and colours: the free lane conditions on roughly the first 77 characters, so front-load what matters.

## Programmatic use

```js
import { createAgent } from '@three-ws/create-agent';

const made = await createAgent({
	prompt: 'a friendly cartoon astronaut',
	out: './astro',
	apiKey: process.env.THREE_WS_API_KEY, // the default; shown for clarity
	onProgress: ({ message }) => console.log(message),
});

made.result.glbUrl; // hosted, durable
made.result.rigged; // true
made.dir; // absolute path to the project
```

| Export | What it does |
| --- | --- |
| `createAgent(opts)` | The whole pipeline: generate, scaffold, download |
| `callForge({ tool, args, ... })` | One forge call (`forge_avatar` or `forge_free`) |
| `downloadModel(url)` | Fetch the model bytes with a deadline |
| `projectFiles(...)`, `demoPage(...)`, `agentRecord(...)`, `readme(...)`, `embedSnippet(...)` | The scaffold, as pure functions |
| `slugify(text)`, `titleFrom(text)` | The folder name and display name derived from a description |
| `FORGE_ORIGIN`, `API_KEYS_URL`, `LOADER_URL` | The default API origin, the key page and the `<agent-3d>` script URL |
| `ForgeError` | Carries `code`, for example `sign_in_required`, `timeout`, `unreachable`, `no_model`, `tool_error`, `job_failed`, `rpc_error`, `no_input`, `short_prompt`, `bad_image`, `image_needs_rig`, `download_failed` or `http_<status>` |

Everything takes `{ fetchImpl, signal, origin }`, so it runs against a local three.ws, a proxy, or a test double.

## How long it takes

A rigged character is generation plus rigging, usually one to three minutes; rigging is the slow half. An `--object` is faster. Every call carries an explicit deadline (10 minutes) and reports real elapsed time, never an invented progress bar. If the deadline hits, the job may still finish: finished models land at <https://three.ws/creations>.

## FAQ

### How do I make a 3D character from a text prompt with one command?
Export `THREE_WS_API_KEY` and run `npm create @three-ws/agent "a friendly cartoon astronaut"`. It generates a rigged humanoid on the three.ws free lane and writes a folder with `agent.glb`, `index.html`, `agent.json` and a README. Expect one to three minutes.

### Does it cost anything, and do I need an account?
It costs nothing: generation runs on the free lane and the platform's own provider keys cover it. It does need a free three.ws account, so create an API key at three.ws/dashboard/api-keys. Without a key the command stops before any network call and prints where to get one.

### What does the "sign_in_required" error mean?
The studio endpoint rejected the request because no valid account key came with it. Set `THREE_WS_API_KEY` (or pass `--api-key`) to a key from three.ws/dashboard/api-keys and run again. The environment variable is safer because it keeps the key out of your shell history.

### Can I use my own photo instead of a description?
Yes. Pass `--photo https://example.com/me.jpg`, which must be a public https URL (anything else fails with `bad_image`). The tool sends it to the rigged-character pipeline, so it applies to characters only. Combining `--photo` with `--object` stops with `image_needs_rig` before any request is sent, because the object lane takes a text description only.

### How do I get a prop or object instead of a character?
Add `--object` (alias `--prop`). It calls the mesh-only free lane, which is faster and returns a model without a skeleton. Use the default mode when you need to pose or animate the result.

### How do I put the result on my own website?
Paste the printed snippet: a `<script type="module">` tag for `https://three.ws/agent-3d/latest/agent-3d.js` and an `<agent-3d body="..." name="...">` element. The `body` URL is the hosted model, so it works without copying `agent.glb`; host the local file yourself if you want to serve the model from your own domain.

### What happens if it times out?
Every call has a 10 minute deadline and then fails with a `timeout` error. The job may still finish on the server, and finished models appear at three.ws/creations. Run again, or use `--no-download` if you only need the hosted URL.

### Can I call it from code instead of the terminal?
Yes. `import { createAgent } from '@three-ws/create-agent'` runs the same pipeline and resolves with `{ dir, files, result, name, bytes }`. It reads `THREE_WS_API_KEY` by default, accepts `apiKey`, `fetchImpl`, `signal` and `onProgress`, and throws `ForgeError` with a `code` on failure.

## Related

- The full pipeline in a browser: <https://three.ws/create>
- `<agent-3d>` attribute reference: <https://three.ws/docs/web-component>
- Your agent's live status on a home screen or in a README: [@three-ws/agent-glance](../agent-glance)
- Docs: <https://three.ws/docs/create-agent>

## License

Apache-2.0
