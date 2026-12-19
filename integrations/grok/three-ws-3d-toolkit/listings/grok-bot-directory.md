# grok-bot.directory (Grok Bot apps)

grok-bot.directory shares its database with grok-build.directory, one listing per GitHub repo.

## Recommended: nothing extra

After the repo is submitted on grok-build.directory (see `grok-build-directory.md`), it shows up on grok-bot.directory as an app on its own, because it is "addable":
- it has skills with bodies and an MCP server;
- the one MCP server is portable (`npx -y @three-ws/3d-toolkit@0.1.0`: no paths, no `$` variables, no placeholders);
- the add-to-bot prompt (one sentence for the server plus one per skill) stays under 1,000 characters.

Grok Bot runs the local `npx` server in its own sandbox; rendering there needs Chromium, which the bot's environment may not have. The hosted server below avoids that.

## Optional: the hosted server as a "server" app

The hosted server is live (checked 2026-12-19 against the checks below; re-run the runbook checks in `deploy/RUNBOOK.md` before submitting). Use it only if you accept that the directory's scan may flag it as a duplicate of the repo listing.

Submit at https://grok-bot.directory/submit?kind=app:

| Field | Value |
|---|---|
| GitHub repository or MCP server URL | `https://3d-toolkit.three.ws/mcp` |
| Name | three.ws 3D Toolkit |
| Description | Let your Grok Bot look at 3D models. Send it a link to a .glb/.gltf/.obj/.stl/.ply and it can render the model from six angles, report triangles, textures, GPU memory, scale and problems, validate it with the Khronos glTF validator, check it against mobile/AR/VR budgets, optimize it with a visual before/after proof, and write three.js, React Three Fiber or model-viewer embed code. Hosted version of the open-source plugin github.com/nirholas/three-ws-3d-toolkit. No account needed. |
| Logo URL | `https://raw.githubusercontent.com/nirholas/three-ws-3d-toolkit/main/assets/logo.png` |
| Website | `https://github.com/nirholas/three-ws-3d-toolkit` |

What the directory checks on that URL (`inspectMcpServer`), and what the server does: POST answers directly within 5 s (yes: stateless JSON responses), `initialize` on protocol 2025-06-18 (yes), `serverInfo.name/title/version/websiteUrl/icons` (yes), `tools/list` without auth (yes: 8 tools in remote mode, checked against the Docker image on 2026-12-19; `screenshot_scene` is added when `THREE_WS_3D_ALLOW_HOSTS` is set), landing page with title, `og:site_name`, description, apple-touch-icon (yes, `GET /` with `Accept: text/html`).
