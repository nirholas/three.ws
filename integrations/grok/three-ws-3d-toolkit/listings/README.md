# Listing kit

Ready-to-paste copy and assets for each venue. Nothing here has been submitted yet; each venue needs the maintainer's account.

Status (2026-12-19): the repo is public and `https://3d-toolkit.three.ws/mcp` is live (initialize in 0.35 s, 8 tools, landing page). The plugin listings install the MCP server with `npx -y @three-ws/3d-toolkit@0.1.0`, so submit them only once that package is on npm; until then, installs from those listings fail at the server start.

| Venue | File | Submit at | Ready |
|---|---|---|---|
| grok-build.directory (plugin, and optionally the MCP server) | `grok-build-directory.md` | https://grok-build.directory/plugins/new | Plugin: after npm. Optional hosted MCP server listing: its server is live, but submit it after the plugin (one listing per repo) |
| Cursor Marketplace | `cursor-marketplace.md` | https://cursor.com/marketplace/publish | After npm |
| xAI official Grok Build catalog (`xai-org/plugin-marketplace`) | `xai-plugin-marketplace/` | fork + PR (see `xai-plugin-marketplace/HOW-TO.md`) | After npm (patch prepared, re-run `make-patch.sh` at submit time) |
| Official MCP Registry (`io.github.nirholas/three-ws-3d-toolkit`) | `mcp-registry.md` | `mcp-publisher publish` from the repo root | After npm (`server.json` and `mcpName` are ready) |
| grok-bot.directory | `grok-bot-directory.md` | https://grok-bot.directory/submit?kind=app | Automatic after the grok-build.directory plugin listing. Optional hosted server listing: after that one |

Assets in `assets/` (see `assets/ABOUT.md`): `logo.png` (512×512, dark plate), `logo.svg`, four 1600×1000 screenshots (`01-see-any-model.png`, `02-why-blank-probe.png`, `03-optimize-proof.png`, `04-embed-code.png`) and `demo.mp4` (53.4 s, a real Grok Build session: the agent finds and fixes a black canvas, then optimizes the GLB with visual proof). Copy rules followed everywhere: no "first", "only" or "zero" claims (other 3D tools for agents exist); no implied relationship with xAI, Cursor, X, Google or Khronos; no crypto, tokens or payments.

**One listing per repo.** grok-build.directory and grok-bot.directory share one database, keyed by GitHub repo. Submit the repo once on grok-build.directory; it appears on grok-bot.directory automatically when it is "addable" (it is: 4 skills with bodies and one portable `npx` MCP server). Listing the hosted URL as a second entry is likely to be flagged as a duplicate by the directory's scan; see `grok-bot-directory.md`.
