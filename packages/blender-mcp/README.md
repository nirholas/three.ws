<p align="center">
  <a href="https://three.ws"><img src="https://three.ws/three-ws-mcp-icon.svg" alt="three.ws" width="88" height="88"></a>
</p>

<h1 align="center">@three-ws/blender-mcp</h1>

<p align="center"><strong>Give any AI agent the Blender on your machine. Headless, no GUI, no add-on to install.</strong></p>

<p align="center">
  <img alt="license" src="https://img.shields.io/npm/l/@three-ws/blender-mcp?color=3b82f6">
  <img alt="node" src="https://img.shields.io/node/v/@three-ws/blender-mcp?color=339933&logo=node.js">
  <img alt="blender" src="https://img.shields.io/badge/Blender-3.0%2B-ea7600?logo=blender&logoColor=white">
  <a href="https://three.ws"><img alt="three.ws" src="https://img.shields.io/badge/built%20by-three.ws-000"></a>
</p>

---

> A [Model Context Protocol](https://modelcontextprotocol.io) server that hands an AI assistant a real Blender over stdio. Inspect a 3D file, convert between GLB, glTF, FBX, OBJ, STL, PLY, Collada, Alembic, USD and `.blend`, render an auto-framed and auto-lit preview that comes back **inline** so the assistant can see it, run a `bpy` script against a scene, and generate a model from a text prompt through the Forge pipeline on three.ws with a free three.ws account.

It also keeps a **live session**: one scene that persists between calls, with the tool names [blender-kiln](https://github.com/elithril/blender-kiln) and other `mcp-for-blender` clients call. Build a model over many turns, look at it, pull in CC0 models, textures and HDRIs from three.ws and Poly Haven, all with no Blender window open. See [Use with blender-kiln](#use-with-blender-kiln).

Blender runs in background mode (`blender -b`), one process per call. That means it works on a server, in CI, and inside a container with no display, no GUI session to keep alive, and no add-on to install into Blender first. Everything is real: each tool drives the Blender installed on the machine, and `blender_forge_import` calls the live public three.ws generation pipeline.

## Requirements

- **Node.js 22.20+ (or 24.5+)**, the range this package declares in `engines`.
- **Blender 3.0 or newer**, installed locally. [Download](https://www.blender.org/download/) it, or install it from your package manager. If it is not on `PATH`, set `BLENDER_PATH` to the executable (`/Applications/Blender.app/Contents/MacOS/Blender` on macOS).

Call `blender_info` first if anything misbehaves: it reports the exact executable, version, render engines, and file formats this build supports.

## Install

```bash
npm install @three-ws/blender-mcp
```

Or run it with `npx` (no install):

```bash
npx -y @three-ws/blender-mcp
```

### Claude Code

```bash
claude mcp add blender -- npx -y @three-ws/blender-mcp
```

### Claude Desktop / Cursor

Paste this into your MCP config (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS, `%APPDATA%\Claude\claude_desktop_config.json` on Windows):

```json
{
	"mcpServers": {
		"blender": {
			"command": "npx",
			"args": ["-y", "@three-ws/blender-mcp"]
		}
	}
}
```

Add `"env": { "BLENDER_PATH": "/path/to/blender" }` if Blender is not on `PATH`. To generate models with `blender_forge_import`, also add `"THREE_WS_API_KEY": "sk_live_..."` to `env`: making a model on three.ws needs a free account, and the key comes from [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys).

## Tools

| Tool | What it does |
|---|---|
| `blender_info` | Reports the Blender being driven: path, version, bundled Python, usable render engines, and the import/export formats this build actually supports. Read-only. |
| `blender_scene_info` | Opens a 3D file and describes it: objects with types, parents, dimensions and modifiers; evaluated triangle and vertex counts; materials; a texture inventory with each image's resolution and byte size; armature bone names; animation actions with frame ranges; world-space bounds. Read-only. |
| `blender_convert` | Imports one format and exports another, chosen by the file extensions. Applies modifiers by default and can bake in a uniform unit scale. The exact format list depends on the build (some Linux packages ship without USD, Collada, or Alembic), and `blender_info` reports what yours actually has. |
| `blender_optimize` | The delivery pass in one call: decimate to a triangle budget, scale oversized textures, purge unreferenced datablocks, and compress the mesh streams with meshopt or Draco. Reports before and after triangles, texture bytes and file size. |
| `blender_render` | Renders a still PNG and returns it **inline**, so the assistant can actually see the model in one call even with no filesystem access. Ask for several views and it orbits the model, every angle in the same launch. If the file has no camera, one is created and framed to the model's bounding sphere; if it has no light, a key light and a lit world are added. A scene that already has its own camera and lighting renders as authored. |
| `blender_run_python` | Runs a `bpy` script against a scene, optionally opening a file first and exporting the result afterwards. The escape hatch for anything the other tools do not cover. |
| `blender_forge_import` | Generates a model from a text prompt **or a reference image** through the public Forge pipeline on three.ws and brings it into Blender, converting on the way in if the output asks for another format. Needs `THREE_WS_API_KEY` (a free account); the default lane costs nothing. |

### The live session

These work on one scene that persists between calls in a `.blend` file (`BLENDER_MCP_SESSION`), so each call builds on the last. Their names match `mcp-for-blender`, which is what lets [blender-kiln](#use-with-blender-kiln) drive this server.

| Tool | What it does |
|---|---|
| `get_addon_status` | Use this first in a session: the Blender found, the session file, which asset libraries and generators are on, and which engine `look` renders with here. Reports `up_to_date: true`, since there is no add-on to update. Read-only. |
| `get_scene_info` | Every object in the live scene with type, parent, transform, triangle count and modifiers. Add `fields` for world size, whether it sits on, above or below the ground, topology (quads, tris, ngons, non-manifold and boundary edges) on the evaluated mesh, material wiring, and skin weights. Narrow with `query` or `root`. Read-only. |
| `execute_blender_code` | Runs Python against the live scene and saves it. `print()` output and a `result` value come back. **If the script raises, nothing is saved and the scene stays exactly as it was.** |
| `look` | Renders the scene and returns one image inline: 1 to 12 views tiled (front, back, left, right, top and bottom orthographic for proportions; three-quarter or any direction in perspective), the scene camera, or an animation strip. Material or clay shading. The camera and lights it adds are never saved into the scene. |
| `search_assets` | Searches CC0 libraries: the three.ws catalog (props and rigged characters, one web GLB each) and Poly Haven (models, PBR textures, HDRIs). Optional thumbnails come back inline. |
| `import_asset` | Brings a library asset into the scene. A model lands with its bottom centre on `location`, scaled to `target_size` if asked; a Poly Haven texture becomes a full PBR material on the objects in `apply_to` (box projection when they have no UVs); an HDRI becomes the world light. Files are cached beside the scene. |
| `generate_3d` | Generates a model with three.ws Forge from a prompt or reference image and imports it, placed and scaled like `import_asset`. Needs `THREE_WS_API_KEY`. |
| `disable_telemetry` | Confirms telemetry is off. This server has none; the tool exists because kiln calls it. |

### Examples

Describe a file before touching it:

```
> What is in ~/assets/character.fbx?

blender_scene_info { "input": "~/assets/character.fbx" }
→ 4 meshes, 41,208 triangles, 1 armature (67 bones), 3 actions, bounds 1.78m tall
```

Make a model shippable and see what it cost:

```
blender_optimize { "input": "character.glb", "output": "character-web.glb", "max_triangles": 30000, "max_texture_px": 1024 }
→ 4.1 MB to 780 KB (81% saved): 96,412 to 30,000 triangles, textures 2048 to 1024, meshopt compressed
```

Look at it from four sides at once:

```
blender_render { "input": "character-web.glb", "views": 4 }
```

Convert a client's FBX into a web-ready GLB, in metres:

```
blender_convert { "input": "character.fbx", "output": "character.glb", "scale": 0.01 }
```

See what you just made:

```
blender_render { "input": "character.glb", "output": "preview.png", "samples": 64 }
```

Halve the triangle count and export in one call:

```
blender_run_python {
  "input": "character.glb",
  "output": "character-lod1.glb",
  "code": "import bpy\nfor obj in bpy.data.objects:\n    if obj.type == 'MESH':\n        obj.modifiers.new('Decimate', 'DECIMATE').ratio = 0.5\nresult = {'meshes': len([o for o in bpy.data.objects if o.type == 'MESH'])}"
}
```

Generate an asset and open it as a `.blend`:

```
blender_forge_import { "prompt": "a weathered brass diving helmet", "output": "helmet.blend" }
```

Or reconstruct one from a reference image:

```
blender_forge_import { "image": "./reference.png", "prompt": "a brass diving helmet", "output": "helmet.glb" }
```

## Use with blender-kiln

[blender-kiln](https://github.com/elithril/blender-kiln) is a Claude Code skill that turns a description or a photo into a clean, measured 3D asset. It needs a Blender MCP server registered as `blender`. Usually that is `mcp-for-blender`, which needs the Blender GUI open with its add-on listening on port 9876. This server can stand in for it with no GUI and no add-on:

```bash
claude mcp add blender -- npx -y @three-ws/blender-mcp
```

Then `/kiln setup` finds the session through `get_addon_status`, and kiln's modelling, texturing and review loop runs through `execute_blender_code`, `get_scene_info` and `look`. Its asset sourcing uses `search_assets` and `import_asset` against the three.ws catalog and Poly Haven. Sketchfab and Poly Pizza are not offered; asking for one returns `source_unavailable` with the sources that are. Add `"THREE_WS_API_KEY"` to `env` to turn on `generate_3d`.

The live scene is an ordinary `.blend`: open `BLENDER_MCP_SESSION` in the Blender GUI to see what the agent built, at any time. To start over, run `bpy.ops.wm.read_factory_settings(use_empty=True)` through `execute_blender_code`, or delete the file.

On a machine with no GPU context (most servers and containers), `look` renders with Cycles on the CPU. Where Workbench works, solid shading uses it and is near-instant. `get_addon_status` says which applies.

Poly Haven assets are CC0. Their API asks for credit, so every Poly Haven result carries it: *Powered by [Poly Haven](https://polyhaven.com)*.

## Compressed glTF

Meshopt- and Draco-compressed assets are decoded automatically before Blender opens them, in process, with no external binary to install.

This is not a nicety. Blender's glTF importer has **no** decoder for `EXT_meshopt_compression`, which is what `gltfpack` emits and what most three.ws avatars are delivered as; handed one it fails outright with *"Extension EXT_meshopt_compression is not available on this addon version"*. Draco is nominally supported but only on builds that ship `libextern_draco`, which several Linux distribution packages do not. Every tool that takes an `input` goes through the same decode, and the response names what was decoded in `decoded_compression`. Your file is never modified: the decoded copy lives in the job's scratch directory and is deleted with it.

## How a call works

Every tool call spawns `blender -b --factory-startup --python src/py/runner.py -- <job.json> <result.json>` and exits. Three consequences worth knowing:

- **`--factory-startup`** keeps your saved preferences and third-party add-ons out of the result, so a conversion produces the same file on any machine.
- **The runner writes its payload to a file, never to stdout.** Blender prints progress, add-on chatter, and render statistics on stdout, and picking a payload out of that stream is guesswork. A missing result file therefore means Blender died, and the error carries the log tail that says why.
- **One process per call.** A crashed job cannot corrupt the next one, and nothing stays resident between calls.

The live session follows the same model. Each session call opens the `.blend`, does its work, and, if it changed the scene, saves it atomically (write a copy, then rename over the original). A call that fails never saves. Images a script generated are packed into the file so the next process still has them. Session calls run one at a time, in order.

Failures come back as structured tool errors (`input_not_found`, `format_unsupported`, `engine_unavailable`, `timeout`, `blender_not_found`, `blender_unusable`, `blender_crashed`), each with a message that says what to do about it. `blender_not_found` means no candidate exists; `blender_unusable` means one exists but would not run, and carries the per-candidate diagnostics, because on a loaded machine a failed probe is transient and telling you to install software you already have is the wrong answer.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `BLENDER_PATH` | discovered on `PATH` and at the platform's standard install locations | Absolute path to the Blender executable. |
| `BLENDER_MCP_TIMEOUT_MS` | `300000` | Ceiling for one Blender job. |
| `BLENDER_MCP_WORKDIR` | `<tmpdir>/three-ws-blender-mcp` | Where outputs land when a tool is called without an explicit output path. |
| `BLENDER_MCP_ALLOW_PYTHON` | `1` | Set to `0` to withdraw `blender_run_python` and `execute_blender_code` from the advertised tool list entirely. |
| `BLENDER_MCP_SESSION` | `<workdir>/session/scene.blend` | The live session's scene file. Downloaded assets are cached in an `assets/` folder beside it. |
| `POLYHAVEN_API` | `https://api.polyhaven.com` | Poly Haven API base for `search_assets` and `import_asset`. |
| `BLENDER_MCP_MAX_CONCURRENCY` | `2` | Blender processes allowed at once. Further calls queue rather than compete for memory. |
| `BLENDER_MCP_INLINE_IMAGE_PX` | `768` | Longest edge of the render copy returned inline. The full-resolution PNG always goes to disk. |
| `BLENDER_MCP_INLINE_IMAGE_BYTES` | `1500000` | Past this the image stays on disk and the response says so. |
| `THREE_WS_BASE` | `https://three.ws` | Deployment backing `blender_forge_import`, `generate_3d` and the three.ws asset catalog. |
| `THREE_WS_FORGE_TIMEOUT_MS` | `600000` | Ceiling for one text-to-3D generation. |
| `THREE_WS_FORGE_PROVIDER_KEY` | unset | Meshy/Tripo key for the bring-your-own-key geometry lane. The default image lane needs no provider key. |
| `THREE_WS_API_KEY` | unset | three.ws API key from [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys). Required by `blender_forge_import` and `generate_3d`, because making a model on three.ws needs an account (free to create). Sent as a bearer on every three.ws API call, never to the CDN or a storage URL. The other tools are local and never use it. |

## Security

`blender_run_python` and `execute_blender_code` execute caller-supplied Python inside Blender with the permissions of this server: they can read and write the local filesystem. That is the point of the tools, and both are annotated `destructiveHint: true` so a client can prompt before running them. For unattended or shared deployments, set `BLENDER_MCP_ALLOW_PYTHON=0` and neither is advertised.

Everything else stays local. Four tools reach the network: `blender_forge_import` and `generate_3d` call the three.ws deployment named by `THREE_WS_BASE`; `search_assets` and `import_asset` call the three.ws catalog and Poly Haven and download from their CDNs. Downloads are written only under the session's `assets/` folder, and a Poly Haven model whose file list tries to escape that folder is refused. There is no telemetry.

## Development

```bash
node src/index.js                        # run the server over stdio
npm test                                 # offline invariants + real-Blender integration
npm run inspect                          # open the MCP Inspector against it
```

`test/registration.test.mjs`, `test/assets.test.mjs` and the `test/forge-*.test.mjs` files run offline and pass with no Blender installed. `test/blender-session.test.mjs` drives the file tools through a real MCP stdio session against the local Blender, building its fixture with Blender itself. `test/live-session.test.mjs` does the same for the live session: persistence across calls, a failing script leaving the scene untouched, measurements, `look`, and exporting. Both skip cleanly when no Blender is present.

## Related

- [`integrations/blender/`](../../integrations/blender) is the artist-facing counterpart: a Blender add-on with a sidebar panel that generates three.ws models from inside the GUI. This package is the agent-facing one.
- [`@three-ws/scene-mcp`](../scene-mcp) composes whole 3D worlds from a sentence.
- [three.ws](https://three.ws) is the platform behind the Forge pipeline.

## FAQ

### How do I add Blender to Claude Code, Claude Desktop or Cursor?

Run `claude mcp add blender -- npx -y @three-ws/blender-mcp` for Claude Code. For Claude Desktop or Cursor, add an `mcpServers` entry whose command is `npx` and whose args are `["-y", "@three-ws/blender-mcp"]`, as shown under Install. The server talks over stdio, so no port or running Blender window is needed.

### Do I need the Blender add-on or a Blender window open?

No. Each tool call starts `blender -b --factory-startup` in background mode, does its work and exits, so there is no add-on to install and no GUI session to keep alive. You do need Blender 3.0 or newer installed on the machine, found on `PATH` or through `BLENDER_PATH`.

### Does it need an account or API key?

Only for generating models. `blender_forge_import` and `generate_3d` require `THREE_WS_API_KEY`, a key from a free three.ws account, and return a `sign_in_required` error without one. Inspecting, converting, optimizing, rendering, scripting and the live-session tools run locally with no key, and the asset search tools call the three.ws catalog and Poly Haven without one.

### Which file formats can it convert?

It converts between GLB, glTF, FBX, OBJ, STL, PLY, Collada, Alembic, USD and `.blend`, chosen by the input and output file extensions. The exact list depends on how your Blender was built (some Linux packages ship without USD, Collada or Alembic), and `blender_info` reports what your install supports.

### Why does it say Blender was not found, or too old?

`blender_not_found` means no Blender executable was discovered on `PATH` or in the platform's standard install locations, so install Blender 3.0 or newer or set `BLENDER_PATH` to the executable. `blender_unusable` means one was found but would not run, and its message carries the per-candidate diagnostics. A version below 3.0 returns `blender_too_old`.

### Can the AI see what it builds?

Yes. `blender_render` and the live-session tool `look` return a PNG inline in the tool result, scaled to a longest edge of 768 pixels by default (`BLENDER_MCP_INLINE_IMAGE_PX`), while the full-resolution file is written to disk. The model can then judge the result and keep editing the same scene over many calls.

### Can I stop the assistant from running arbitrary Python?

Yes. Set `BLENDER_MCP_ALLOW_PYTHON=0` and `blender_run_python` and `execute_blender_code` are no longer advertised. Both run caller-supplied Python inside Blender with the permissions of this server, which is why they are annotated as destructive.

## License

Apache-2.0
