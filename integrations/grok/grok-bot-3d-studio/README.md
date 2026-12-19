# three.ws 3D Studio for Grok Bot

3D production for any team, from inside the chat. Connect the three.ws 3D Studio app to Grok Bot (or Grok Build, Cursor, or any MCP client) and ask for a 3D version of a product, prop or character from words, photos or a sketch. The finished files come back in the Slack or Teams thread:

- a textured 3D model (GLB) with a viewer link and an AR link that opens on iPhone and Android;
- edits in plain words and restyles (low poly, toon, clay, plush, metal, wood, marble);
- turntable videos (MP4 and GIF) and posters sized for Instagram, Stories, X, Slack, Teams and product pages;
- game-ready versions with three levels of detail and import steps for Unity, Unreal, Godot and three.js;
- rigged characters with library motions (walk, idle, wave and about 100 more);
- watertight, printable STL and 3MF files with a printability report.

This is a community app by three.ws. It is not made, endorsed or reviewed by xAI or Cursor.

## What is in this repository

| Path | What |
|---|---|
| `.mcp.json` | the MCP server: `three-ws-3d-studio`, `https://three.ws/api/mcp-studio/teams?auth=oauth` |
| `.cursor-plugin/plugin.json`, `.grok-plugin/plugin.json` | plugin manifests for Cursor and Grok Build (Grok Bot reads the same repo) |
| `skills/` | `three-ws-3d-studio` (the working loop), `3d-for-marketing-teams`, `3d-for-game-teams`, `3d-for-product-prototypes` |
| `bots/` | the three bot templates: name, description, category, instructions, required app, starters, rule check |
| `listings/` | ready-to-paste text for grok-bot.directory, grok-build.directory, the Cursor Marketplace and the official marketplace, plus screenshots |
| `demo/` | the demo video and how it was made |
| `SECURITY-REVIEW.md` | threat model, SSRF, uploads, cost abuse, workspace isolation, account linking, prompt injection, audits |
| `scripts/directory-check.mjs` | runs grok-bot.directory's own `inspectMcpServer` and `parseGitHubPlugin` against this app |
| `scripts/live-bot-run.mjs`, `tests/live-bots/` | runs each bot's 15 conversation starters through Grok with the live studio as its tools; transcripts and results |
| `docs/BUILD-NOTES.md` | build notes: decisions, measurements, tests, directory checks, reviews, live results |

The server itself lives in three.ws (`api/mcp-studio/teams.js`, `api/_mcp-studio/teams/`); its reference is https://three.ws/docs/grok-bot-3d-studio.

## Connect

**Grok Bot:** Connect apps > Add a custom connector > Name `three-ws-3d-studio`, Type Remote HTTPS, Server URL `https://three.ws/api/mcp-studio/teams?auth=oauth`, no headers, OAuth Client ID empty. Sign in with a free three.ws account. Then add the skills from this repo.

**Cursor or Grok Build:** install this repository as a plugin; it brings the server and the skills.

**Any MCP client:** `https://three.ws/api/mcp-studio/teams` with a three.ws connector key as `Authorization: Bearer`, or the `?auth=oauth` URL for OAuth 2.1 (dynamic client registration, PKCE).

## Limits and privacy

Per workspace (the signed-in account) per day: 25 new or regenerated models, 120 outputs, 60 photo uploads; a call that does no work (a refusal, an offline step, a busy generator) costs nothing. No payments. Uploaded photos are deleted once the model is made, and within about seven hours if no model is made from them; models are unlisted. The studio does not make models of real people, real weapons or weapon parts, or other companies' logos.

Known issues on the server, found by the live run of 2026-12-19 and open until fixed in three.ws: photo uploads through `get_photo_upload_url` fail (pass a public https link to the photo instead), and turntable videos fail to render (the bots send posters instead). Text-to-3D and photo-to-3D generation were degraded on production that day. Details in [docs/BUILD-NOTES.md](docs/BUILD-NOTES.md).

## Checks

```bash
npx tsx scripts/directory-check.mjs                     # against the deployed server (Node 26; on Node 22 to 25: node --experimental-transform-types)
npx tsx scripts/directory-check.mjs --local http://127.0.0.1:<port>/api/mcp-studio/teams   # a handler served locally before a deploy
```

Live test of the bot templates (Grok through the xAI API, the deployed studio as its tools, the chat simulated):

```bash
set -a; . <xai key file>; . <three.ws key file>; set +a   # XAI_API_KEY, THREEWS_API_KEY
node scripts/live-bot-run.mjs                              # writes tests/live-bots/results/
```

The directory check runs grok-bot.directory's own `inspectMcpServer` and `parseGitHubPlugin` (downloaded from cursor/community-plugins at a pinned commit) and writes `listings/directory-check.json`. Results so far are in [docs/BUILD-NOTES.md](docs/BUILD-NOTES.md).

## License

MIT
