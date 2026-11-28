Adds `plugin-catalog/three-ws.yaml`: the three.ws plugin, free text-to-3D for Hermes.

## What it does

A portable Agent Plugins v1 package (`plugin.json`, `mcp.json`, `skills/`), configuration and Markdown only, no Python. It connects Hermes to the hosted three.ws studio MCP server (`https://three.ws/api/mcp-studio`) and bundles four workflow skills that tell the agent which tool fits the request:

- `generate-3d-model`: a static object, prop or creature from text, returned as a textured GLB plus a browser viewer link.
- `create-3d-avatar`: a rigged, animation-ready humanoid in one step.
- `rig-a-model`: adds a humanoid skeleton to a GLB the user already has.
- `find-3d-assets`: searches thousands of ready-made CC0 props, rigged characters and motion clips before generating anything.

The server lists 21 tools today: `forge_free`, `mesh_forge`, `text_to_avatar`, `forge_avatar`, `rig_mesh`, `refine_model`, `check_job`, `get_job`, `look_at_model`, `search_catalog`, `get_catalog_item`, `get_item_source`, `search_docs`, `create_agent_persona`, `get_agent_persona`, `persona_say`, `pano_capture_start`, `pano_capture_status`, `pano_capture_list`, `pano_scene_create`, `pano_scene_status`. There is no payment. Generating needs a free three.ws account, so every model has an owner who can publish or delete it.

Hermes surfaces used: one MCP server (from the package's `mcp.json`) and four skills. No hooks, middleware, tools registered from Python, config schema or required env.

## Why the server runs through mcp-remote

The studio needs a signed-in account, and an Agent Plugins v1 remote entry carries only `type`, `url` and `headers` (`_REMOTE_FIELDS` in `hermes_cli/agent_plugins.py`), so Hermes never runs OAuth for a packaged `streamable-http` server. We tested that shape first, and it connects to an HTTP 401 with zero tools. The package therefore runs the pinned `mcp-remote@0.1.49` over stdio, the same shape as the listed `adaptlypost` entry, with one difference: `MCP_REMOTE_CONFIG_DIR` is set to `${PLUGIN_DATA}/mcp-auth`, so the tokens stay in the plugin's own Hermes data folder instead of `~/.mcp-auth`. Users who prefer Hermes-managed OAuth can skip the plugin and add the server by hand with `auth: oauth` and `hermes mcp login three-ws`; the README documents both. If portable remote entries gain an `auth` field, we will switch the package to it in a SHA-bump PR.

## Disclosures (rule 13)

- **Network calls.** Every tool call is an HTTPS request to `three.ws`, run by the three.ws team. Prompts, reference image URLs and GLB URLs are sent there. `look_at_model` and `rig_mesh` fetch the model URL you give them from three.ws's servers.
- **Data.** Models are filed under the user's three.ws account, unlisted until they publish them, and stored on the three.ws CDN at unguessable URLs that anyone with the link can open. Tool results (URLs, metadata, the frames `look_at_model` renders) enter the session and so reach the user's model provider.
- **Local process.** Each session that loads the server runs `npx -y mcp-remote@0.1.49` as a child process (Node.js 20.18.1+ and npm required). It talks only to `three.ws` and exits with the session. No telemetry.
- **Browser and port.** On first use, and when the saved sign-in expires, it opens the browser at `https://three.ws/oauth/authorize` and listens on a 127.0.0.1 callback port (4573, derived from the server URL, or a random free port) until the user approves or the connect times out.
- **Stored credentials.** OAuth tokens (PKCE, public client, dynamic registration) are saved under `~/.hermes/plugin-data/agent-plugin-three-ws-*/mcp-auth/`. The package reads no other files. The skills show an optional curl fallback that reads `THREE_WS_API_KEY` from the user's environment; nothing in the package reads it.
- **Unattended runs (rule 12).** With no saved sign-in, cron and gateway sessions cannot finish the browser step: the connect times out at Hermes's MCP connect limit and the session continues without three.ws tools.
- **Server-side tool list.** Tools are served by three.ws at runtime, so the pinned SHA does not cover changes to them.
- **Limits and money.** Generations are rate-limited per account, and a refused call says when the quota resets. The studio server has no payment, wallet or trading path.

## Test results

Hermes v0.23.5 (tag checkout, `uv sync --frozen --extra mcp`), Linux, Node 24, a clean `HERMES_HOME`.

`hermes plugins validate <checkout at 1f7224f> --install-deps` (Hermes's separator dashes shown as colons):

```
✓ portable manifest: plugin.json parses (Agent Plugins v1)
✓ manifest fields: name present
✓ config schema: not declared
✓ security scan: safe
◆ Isolation: portable plugin (no Python): runs anywhere

Validation passed.
```

`python3 scripts/validate_plugin_catalog.py plugin-catalog/three-ws.yaml`: `OK: 1 file(s) valid`.

`hermes plugins install <repo> --ref 1f7224f4364fdd98ad03f8694aadba926b83b2cb --enable`, then the server connected through Hermes's own MCP path (`tools.mcp_tool_discovery.register_mcp_servers`) and tools called through `model_tools.handle_function_call`:

- **First connect, no saved sign-in:** mcp-remote printed the three.ws authorization URL to `logs/mcp-stderr.log`, the consent screen showed "Authorize Hermes Agent (three.ws)", and after approval the callback page read "Authorization successful!". Connect took 8.0 s and registered 21 tools (`mcp__three_ws__check_job` … `mcp__three_ws__text_to_avatar`).
- **`search_catalog {"q":"wooden chair","limit":1}`** (0.7 s): `object:painted_wooden_chair_01 | Painted Wooden Chair 01 | CC0`, with viewer, GLB, poster and embed links.
- **`forge_free {"prompt":"a brass telescope on a tripod"}`** (40 s): returned `pending` with a job id and a live viewer link. **`get_job`** on that id, about 4 minutes later, returned the finished GLB (`https://three.ws/cdn/forge/anon/1ba44fdd-cb54-4835-91ab-45bf46d43708.glb`, HTTP 200, `model/gltf-binary`, 4.8 MB, `glTF` magic).
- **Next session, tokens saved:** connect took 6.6 s with no browser step, 21 tools.
- **Unattended, no saved sign-in and nobody approving:** the connect gave up after 63.7 s (`Failed to connect to MCP server 'three-ws' (command=npx): CancelledError`), Hermes registered 0 tools for the server and carried on.
- Tokens were written only to `plugin-data/agent-plugin-three-ws-bf6ce61c/mcp-auth/mcp-remote-0.1.49/`.

The `get_job` collection, the saved-token reconnect and the unattended timeout ran on the package before the export commit, with a byte-identical `mcp.json`. The fresh sign-in, the catalog search and the `forge_free` call were repeated on the pinned commit itself.

I maintain the plugin repository (rule 5).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
