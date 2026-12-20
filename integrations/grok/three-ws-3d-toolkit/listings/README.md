# Listing kit

Ready-to-paste copy and assets for each venue. Nothing here has been submitted yet; each venue needs the maintainer's account.

Status (re-checked 2026-12-20 at `eeb13c2`, the 0.1.1 release commit): the repo is public. npm `latest` is `@three-ws/3d-toolkit@0.1.1`, and the plugin listings start the MCP server with `npx -y @three-ws/3d-toolkit@0.1.1`. Checked from an empty npm cache and a fresh Grok home: the plugin installed from GitHub, `install-browser` (11 s, Chromium included), `grok mcp doctor` (handshake OK, 10 tools), a real `render_model`, and a clean exit (code 0 in 86 ms) when the client closes stdin. `https://3d-toolkit.three.ws/mcp` runs 0.1.1 (deployed 2026-12-20 at `fb24e68`, which differs from the release commit only in these listing files): `/health` reports 0.1.1, 8 tools, and a real `inspect_model` and six-view `render_model` from the public URL pass.

0.1.1 (see `CHANGELOG.md`): the stdio server exits when the client goes away (0.1.0 left a server and a headless Chromium running after every agent session that rendered), Chromium starts only for rendering tools, transmissive models render with what is inside them, the hosted server returns download links, the `missing_decoder` finding, and the why-blank reliability work (Grok users: use `grok-4.3`, see the README). **The plugin listings can be submitted now.**

| Venue | File | Submit at | Ready |
|---|---|---|---|
| grok-build.directory (plugin) | `grok-build-directory.md` | https://grok-build.directory/plugins/new | Ready. The site has no form for a bare MCP server URL (`/mcp/new` redirects to `/plugins/new`); the hosted server goes on grok-bot.directory instead |
| Cursor Marketplace | `cursor-marketplace.md` | https://cursor.com/marketplace/publish | Ready |
| xAI official Grok Build catalog (`xai-org/plugin-marketplace`) | `xai-plugin-marketplace/` | fork + PR (see `xai-plugin-marketplace/HOW-TO.md`) | Ready (patch pinned to the 0.1.1 release commit `eeb13c2` against catalog `8685721`, catalog checks pass; re-run `make-patch.sh` only if the catalog moves before you open the PR) |
| Official MCP Registry (`io.github.nirholas/three-ws-3d-toolkit`) | `mcp-registry.md` | `mcp-publisher publish` from the repo root | Done: listed 2026-12-20 at 0.1.1 (active, latest). Next release: bump `server.json`, then `mcp-publisher login github` as `nirholas` and `mcp-publisher publish` |
| grok-bot.directory | `grok-bot-directory.md` | https://grok-bot.directory/submit?kind=app | Automatic after the grok-build.directory plugin listing. Optional hosted server listing: after that one |

Assets in `assets/` (see `assets/ABOUT.md`): `logo.png` (512×512, dark plate), `logo.svg`, four 1600×1000 screenshots (`01-see-any-model.png`, `02-why-blank-probe.png`, `03-optimize-proof.png`, `04-embed-code.png`) and `demo.mp4` (53.4 s, a real Grok Build session: the agent finds and fixes a black canvas, then optimizes the GLB with visual proof). Copy rules followed everywhere: no "first", "only" or "zero" claims (other 3D tools for agents exist); no implied relationship with xAI, Cursor, X, Google or Khronos; no crypto, tokens or payments; no em or en dash characters.

**One listing per repo.** grok-build.directory and grok-bot.directory share one database, keyed by GitHub repo. Submit the repo once on grok-build.directory; it appears on grok-bot.directory automatically when it is "addable" (it is: 4 skills with bodies and one portable `npx` MCP server). Listing the hosted URL as a second entry is likely to be flagged as a duplicate by the directory's scan; see `grok-bot-directory.md`.
