<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" alt="three.ws" width="88" height="88"></a>
</p>

<h1 align="center">@three-ws/scene-mcp</h1>

<p align="center"><strong>Speak 3D worlds into being: turn one sentence into a placed diorama from any AI agent.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@three-ws/scene-mcp"><img alt="npm" src="https://img.shields.io/npm/v/@three-ws/scene-mcp?logo=npm&color=cb3837"></a>
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/scene-mcp?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/scene-mcp?color=339933&logo=node.js">
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.nirholas"><img alt="MCP Registry" src="https://img.shields.io/badge/MCP%20Registry-io.github.nirholas-0ea5e9"></a>
  <a href="https://three.ws"><img alt="three.ws" src="https://img.shields.io/badge/built%20by-three.ws-000"></a>
</p>

---

> `@three-ws/scene-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server that lets AI assistants and agents turn a sentence into a 3D scene, using the three.ws **diorama** pipeline over stdio, with <!-- mcp-count:scene-mcp.tools -->5<!-- /mcp-count --> tools. Describe a world in a sentence and `compose_scene` returns a placed plan (mood, palette, ground, and a set of single-object forge prompts), ready to build into an orbitable 3D scene. `build_world` collapses the whole pipeline (compose → forge every object → merge) into one call for agents with no browser to drive it. `export_scene` merges an already-forged diorama into one glTF 2.0 binary (every object a named, selectable node, plus ground and mood-tuned lighting), ready to open in Scene Studio. Browse saved worlds with `get_scene` and `list_scenes`.

This is the companion to the three.ws avatar one-liner: avatars give you a *character*; scenes give you a *world*. Every call hits the three.ws `/api/diorama` endpoint. Composing, building and exporting a world needs a free three.ws account: set `THREE_WS_API_KEY` to a key from [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys). Browsing saved worlds (`get_scene`, `list_scenes`) needs no key. No signer, no payment.

## Install

```bash
npm install @three-ws/scene-mcp
```

Or run with `npx` (no install):

```bash
npx @three-ws/scene-mcp
```

## Quick start

**Claude Code**, one line:

```bash
claude mcp add scene -e THREE_WS_API_KEY=sk_live_... -- npx -y @three-ws/scene-mcp
```

**Claude Desktop / Cursor** (`claude_desktop_config.json` or `mcp.json`):

```json
{
	"mcpServers": {
		"scene": {
			"command": "npx",
			"args": ["-y", "@three-ws/scene-mcp"],
			"env": { "THREE_WS_API_KEY": "sk_live_..." }
		}
	}
}
```

Inspect the surface with the MCP Inspector:

```bash
npx -y @modelcontextprotocol/inspector npx @three-ws/scene-mcp
```

## Tools

| Tool            | Type        | What it does                                                                                                       |
| --------------- | ----------- | ----------------------------------------------------------------------------------------------------------------- |
| `compose_scene` | generative  | One sentence → a diorama plan: title, mood, palette, ground, and 2-8 placed single-object forge prompts.           |
| `build_world`   | generative  | One sentence → a fully forged, exported 3D world in one call: compose → forge every object (free lane) → merge into one GLB. No browser needed; can take a couple of minutes. |
| `export_scene`  | generative  | Merge an already-forged diorama (objects with real `glbUrl`s) into one glTF 2.0 binary (named, selectable nodes plus ground and mood-tuned lighting), ready for Scene Studio. |
| `get_scene`     | read-only   | Fetch a saved world by id (with GLB URLs) and its orbitable viewer URL.                                            |
| `list_scenes`   | read-only   | Browse the recent or featured diorama gallery.                                                                     |

`compose_scene` returns only the *plan*: no meshes are forged and nothing is saved. Forge each object via `/api/forge`, then either call `export_scene` yourself or `POST /api/diorama {action:"save"}` to mint a shareable permalink at `https://three.ws/diorama?id=…`. `build_world` does the compose-forge-export sequence for you in a single tool call. Both `build_world` and `export_scene` degrade gracefully on partial failure: objects that never forge are skipped and named in the response's `skipped` array; the rest of the world still exports.

### Input parameters

**`compose_scene`**: `prompt` (required, 3-1024 chars: one sentence describing the world).

**`build_world`**: `prompt` (required, 3-1024 chars: one sentence describing the world).

**`export_scene`**: `diorama` (required: the diorama object returned by `compose_scene`/`get_scene`, with each object to include carrying `status:"ready"` and a real `glbUrl`).

**`get_scene`**: `id` (required: the diorama id returned at save time).

**`list_scenes`**: `list` (`recent` | `featured`, default `recent`), `limit` (1-50, default 24).

## Example

```jsonc
// compose_scene
> { "prompt": "a lonely lighthouse on a stormy cliff at dusk" }
{
  "ok": true,
  "diorama": {
    "title": "Beacon at Dusk",
    "mood": "dusk",
    "ground": "stone",
    "island": "craggy",
    "palette": { "sky": ["#2b2350", "#c76b4a"], "ground": "#5b5560", "fog": "#3a3550", "accent": "#ffb27a" },
    "objects": [
      { "id": "obj-0", "label": "lighthouse", "prompt": "white-and-red striped stone lighthouse", "position": [0, 0, 0], "scale": 2.2, "rotationY": 0, "status": "pending", "glbUrl": null }
    ]
  },
  "object_count": 1,
  "viewer_base": "https://three.ws/diorama"
}
```

```jsonc
// build_world: the whole pipeline in one call
> { "prompt": "a neon alley with a food cart and two streetlights" }
{
  "ok": true,
  "diorama": { "title": "Neon Alley", "mood": "night", /* ...forged objects with real glbUrl values... */ },
  "object_count": 4,
  "ready_count": 4,
  "glb_url": "https://storage.googleapis.com/.../scene-neon-alley.glb",
  "scene_studio_url": "https://three.ws/scene?model=https%3A%2F%2Fstorage.googleapis.com%2F...%2Fscene-neon-alley.glb",
  "exported_count": 4,
  "skipped": []
}
```

## Requirements

- **Node.js `^22.20.0` or `>=24.5.0`** (the `engines` range in `package.json`).
- Network access to `https://three.ws` (or your own `THREE_WS_BASE`).
- A free three.ws account's API key for `compose_scene`, `build_world` and `export_scene`. Without one they answer `sign_in_required` before sending anything.

### Environment variables

| Variable              | Required | Default            |
| --------------------- | -------- | ------------------ |
| `THREE_WS_API_KEY`    | to make worlds | none. Create one at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys). |
| `THREE_WS_BASE`       | no       | `https://three.ws` |
| `THREE_WS_TIMEOUT_MS` | no       | `45000`            |

## FAQ

### How do I add scene-mcp to Claude Code, Claude Desktop or Cursor?
In Claude Code run `claude mcp add scene -e THREE_WS_API_KEY=sk_live_... -- npx -y @three-ws/scene-mcp`. In Claude Desktop or Cursor add a `scene` entry under `mcpServers` with `command: "npx"`, `args: ["-y", "@three-ws/scene-mcp"]` and your key in `env`. The server runs over stdio.

### Do I need an account or API key, and does it cost anything?
Making a world (`compose_scene`, `build_world`, `export_scene`) needs a free three.ws account, with its API key in `THREE_WS_API_KEY`. Without one those tools return `sign_in_required` before sending a request. `get_scene` and `list_scenes` need no key. The server has no signer and makes no payment.

### What is the difference between compose_scene and build_world?
`compose_scene` returns only a plan: title, mood, palette, ground and 2 to 8 placed single-object prompts. Nothing is forged or saved, so you can review or edit it. `build_world` runs the whole pipeline server-side in one call: compose, forge every object on the free text-to-3D lane, and merge them into one GLB.

### What do I get back, and how do I open it?
`build_world` and `export_scene` return a `glb_url` for one glTF 2.0 binary in which every object is a named, selectable node, plus a `scene_studio_url` that opens it in three.ws Scene Studio. Saved worlds have a viewer link of the form `https://three.ws/diorama?id=...`. Objects that fail to forge are skipped and listed in `skipped`, and the rest of the world still exports.

### Why did build_world take a long time or time out?
It chains an LLM plan with a 3D forge per object, so it can take a couple of minutes. The tool asks for a 300 second timeout on that call, while other calls use `THREE_WS_TIMEOUT_MS` (default 45000). If a call returns `timeout`, raise `THREE_WS_TIMEOUT_MS` or split the work: run `compose_scene`, forge the objects yourself, then call `export_scene`.

### Can I browse worlds other people saved?
Yes. `list_scenes` returns the recent or featured diorama gallery (1 to 50 entries), and `get_scene` fetches one by id with its GLB URLs and viewer link. Neither needs an API key.

### What does `sign_in_required` mean?
Either `THREE_WS_API_KEY` is not set, or three.ws refused the key it was given. Create a new key in the three.ws dashboard, set it in the server's `env`, and restart your MCP client.

## Links

- Homepage: https://three.ws
- Changelog: https://three.ws/changelog
- Issues: https://github.com/nirholas/three.ws/issues
- License: Apache-2.0, see [LICENSE](./LICENSE)

---

<p align="center">
  <sub>
    Part of the <a href="https://three.ws">three.ws</a> SDK suite: 3D AI agents, on-chain identity, and agent payments.<br/>
    <a href="https://three.ws">Website</a> · <a href="https://three.ws/changelog">Changelog</a> · <a href="https://github.com/nirholas/three.ws">GitHub</a>
  </sub>
</p>
