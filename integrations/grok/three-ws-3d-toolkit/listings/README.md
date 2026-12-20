# Listing kit

Ready-to-paste copy and assets for each venue. Nothing here has been submitted yet; each venue needs the maintainer's account.

Status (re-checked 2026-12-20 at `84d3638`): the repo is public. npm `latest` is still `@three-ws/3d-toolkit@0.1.0`, and the plugin listings start the MCP server with `npx -y @three-ws/3d-toolkit@0.1.0`. `https://3d-toolkit.three.ws/mcp` is live (8 tools, `/health` reports 0.1.0) but still runs the code of `b633d2d`.

`main` is ahead of npm 0.1.0 with the 0.1.1 fixes (see `CHANGELOG.md`): the stdio server now exits when the client goes away (0.1.0 leaves a server and a headless Chromium running after every agent session that rendered), Chromium starts only for rendering tools, transmissive models render with what is inside them, the hosted server returns download links, and the `missing_decoder` finding from `efe7df1`. 0.1.1 is not published yet: it needs the `three-ws` npm account. The version bump (`package.json`, `.mcp.json`, the plugin manifests, `server.json`, README, `llms.txt`, these listings) is prepared and is pushed only after `npm view @three-ws/3d-toolkit@0.1.1` resolves, because the plugins install from `main`. **Submit the plugin listings after 0.1.1 is on npm and re-pinned**, so new users do not get 0.1.0's leftover processes. Then re-run `make-patch.sh` and redeploy the hosted server at the release commit.

| Venue | File | Submit at | Ready |
|---|---|---|---|
| grok-build.directory (plugin) | `grok-build-directory.md` | https://grok-build.directory/plugins/new | Ready. The site has no form for a bare MCP server URL (`/mcp/new` redirects to `/plugins/new`); the hosted server goes on grok-bot.directory instead |
| Cursor Marketplace | `cursor-marketplace.md` | https://cursor.com/marketplace/publish | Ready |
| xAI official Grok Build catalog (`xai-org/plugin-marketplace`) | `xai-plugin-marketplace/` | fork + PR (see `xai-plugin-marketplace/HOW-TO.md`) | Ready once 0.1.1 is published (patch pinned to `14d566f` against catalog `8685721`, catalog checks pass; re-run `make-patch.sh` after the 0.1.1 re-pin, or if the catalog moves, before you open the PR) |
| Official MCP Registry (`io.github.nirholas/three-ws-3d-toolkit`) | `mcp-registry.md` | `mcp-publisher publish` from the repo root | Ready (`mcp-publisher validate` passes; the published package carries `mcpName`; needs `mcp-publisher login github` as `nirholas`) |
| grok-bot.directory | `grok-bot-directory.md` | https://grok-bot.directory/submit?kind=app | Automatic after the grok-build.directory plugin listing. Optional hosted server listing: after that one |

Assets in `assets/` (see `assets/ABOUT.md`): `logo.png` (512×512, dark plate), `logo.svg`, four 1600×1000 screenshots (`01-see-any-model.png`, `02-why-blank-probe.png`, `03-optimize-proof.png`, `04-embed-code.png`) and `demo.mp4` (53.4 s, a real Grok Build session: the agent finds and fixes a black canvas, then optimizes the GLB with visual proof). Copy rules followed everywhere: no "first", "only" or "zero" claims (other 3D tools for agents exist); no implied relationship with xAI, Cursor, X, Google or Khronos; no crypto, tokens or payments; no em or en dash characters.

**One listing per repo.** grok-build.directory and grok-bot.directory share one database, keyed by GitHub repo. Submit the repo once on grok-build.directory; it appears on grok-bot.directory automatically when it is "addable" (it is: 4 skills with bodies and one portable `npx` MCP server). Listing the hosted URL as a second entry is likely to be flagged as a duplicate by the directory's scan; see `grok-bot-directory.md`.
