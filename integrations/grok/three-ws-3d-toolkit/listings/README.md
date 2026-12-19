# Listing kit

Ready-to-paste copy and assets for each venue. Nothing here has been submitted yet; each venue needs the maintainer's account.

| Venue | File | Submit at |
|---|---|---|
| grok-build.directory (plugin, and optionally the MCP server) | `grok-build-directory.md` | https://grok-build.directory/plugins/new |
| Cursor Marketplace | `cursor-marketplace.md` | https://cursor.com/marketplace/publish |
| xAI official Grok Build catalog (`xai-org/plugin-marketplace`) | `xai-plugin-marketplace/` | fork + PR (see `xai-plugin-marketplace/HOW-TO.md`) |
| grok-bot.directory | `grok-bot-directory.md` | https://grok-bot.directory/submit?kind=app |

Assets in `assets/` (see `assets/ABOUT.md`): `logo.png` (512×512, dark plate), `logo.svg`, four 1600×1000 screenshots (`01-see-any-model.png`, `02-why-blank-probe.png`, `03-optimize-proof.png`, `04-embed-code.png`) and `demo.mp4` (53.4 s, a real Grok Build session: the agent finds and fixes a black canvas, then optimizes the GLB with visual proof). Copy rules followed everywhere: no "first", "only" or "zero" claims (other 3D tools exist: see `docs/research/competitors.md`); no implied relationship with xAI, Cursor, X, Google or Khronos; no crypto, tokens or payments.

**One listing per repo.** grok-build.directory and grok-bot.directory share one database, keyed by GitHub repo. Submit the repo once on grok-build.directory; it appears on grok-bot.directory automatically when it is "addable" (it is: 4 skills with bodies and one portable `npx` MCP server). Listing the hosted URL as a second entry is likely to be flagged as a duplicate by the directory's scan; see `grok-bot-directory.md`.
