<!-- PR description for xai-org/plugin-marketplace, following .github/PULL_REQUEST_TEMPLATE.md -->

## What this PR does

Adds one new remote-source plugin, **three-ws-3d-toolkit** (three.ws 3D Toolkit): an MCP server, four skills and five slash commands that let Grok Build see and fix web 3D. It renders glTF/GLB/OBJ/STL/PLY models to images, inspects and validates them (official Khronos glTF-Validator), optimizes them with glTF-Transform plus a before/after render and SSIM check, writes three.js / React Three Fiber / model-viewer embed code, and diagnoses blank three.js canvases on a running dev server.

- Plugin name: `three-ws-3d-toolkit`
- Type: remote source
- Source URL + pinned SHA (remote): `https://github.com/nirholas/three-ws-3d-toolkit.git` @ `eeb13c23b43ec0c3e611a7424493fe93cdc5b872` (release 0.1.1, the version on npm)
- Homepage: https://github.com/nirholas/three-ws-3d-toolkit

## Ownership

- [x] I own this plugin or have the right to distribute it.
- [ ] The `source` repo is published under our official org (or I've explained why not below).

## Checklist

- [x] Added/updated exactly one entry in `.grok-plugin/marketplace.json` (valid JSON, kebab-case `name`).
- [x] Remote source pins a full 40-char lowercase commit `sha`, and that commit is public + reachable.
- [x] Regenerated `.grok-plugin/plugin-index.json` (`python3 scripts/generate-plugin-index.py`).
- [x] `python3 scripts/validate-catalog.py` passes locally.
- [x] `python3 scripts/generate-plugin-index.py --check` passes locally.
- [x] `homepage` + clear `description` set; local plugins include `README.md` + `.grok-plugin/plugin.json`.
- [x] License is stated. (Apache-2.0)

## Security

- [x] No `curl | bash`, remote-code download/exec, or `postinstall` RCE. The npm package has no install scripts. Rendering uses a headless Chromium that is downloaded **only** when the user runs the explicit command `npx -y @three-ws/3d-toolkit install-browser` (documented in the README), or a system Chrome/Chromium via `THREE_WS_3D_CHROMIUM`. Nothing is downloaded implicitly.
- [x] No reading/exfiltration of secrets, tokens, `.env`, or env vars. File access is confined to the workspace root (symlinks leaving it are refused). No telemetry.
- [x] Hooks and MCP scope are least-privilege. No hooks. One stdio MCP server, `npx -y @three-ws/3d-toolkit@0.1.1`, no env vars, no shell execution tool, no arbitrary-JS evaluation tool.
- Network endpoints this plugin calls (and why): none of its own. It fetches only the model URLs and dev-server pages the user asks it to open: https only for models, through an SSRF guard (DNS pinned, private/metadata addresses refused); `screenshot_scene` opens localhost dev servers only unless the user starts the server with `--allow-host`. Generated embed code references pinned versions on cdn.jsdelivr.net (three.js, model-viewer, meshoptimizer decoder) and model-viewer's own decoders on gstatic.com.
- Credentials/permissions it requires (and why): none.

## Notes for reviewers

- Source is a personal account: `nirholas` is the owner and maintainer of three.ws (https://three.ws, https://github.com/nirholas/three.ws, which publishes the `@three-ws/*` npm packages). The plugin carries the three.ws name as its maintainer. Happy to move the repo to a `three-ws` org if you prefer.
- Keywords and domains are brand/product-scoped (`three.ws`, `three.ws 3d toolkit`, `glb optimizer`, `gltf validator`, `three.js blank canvas`, `render glb`; domains `three.ws`, `3d-toolkit.three.ws`).
- Checks run on the plugin repo: `grok plugin validate .` (Grok 1.0.116) passes; `grok plugin install` + `grok inspect` list the 4 skills, 5 commands and the MCP server; `grok mcp list-tools` lists 10 tools; `grok mcp doctor` handshake OK in 0.2 s. Also valid for Claude Code (`claude plugin validate . --strict`) and Cursor (`cursor/plugins` validator).
- Tested on 2026-12-21 at the pinned commit, on Linux: typecheck and lint clean, 226 of 226 tests pass, `npm audit --omit=dev` reports 0 vulnerabilities, and the published npm package runs from an empty cache.
- Not tested on Windows or macOS yet. The red GitHub Actions marks on the source repo are jobs that never started (an account issue on our side), not failing tests; the results above were run locally.
- In Grok Build, `/3d-why-blank` was run on fresh projects and each page was checked again independently afterwards: 10 of 10 fixed with `grok-4.3`, 34 of 37 with the default API-key model (`grok-4.20-0309-non-reasoning`). In two of the three misses the model reported an edit it had not made. The README says so and recommends `grok-4.3`.
- Security summary: the README's Security section and `SECURITY.md` in the repo; the tests are in `test/unit/` (`ssrf`, `paths`, `bombs`, `hardening` and `http`).
