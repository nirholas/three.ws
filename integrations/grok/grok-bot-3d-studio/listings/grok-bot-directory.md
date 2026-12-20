# grok-bot.directory submissions (submit when signed in)

Submit at https://grok-bot.directory (sign in with X, GitHub or Google). Listings carry the directory's label: "A community app, made by its publisher and not by the Grok Bot team." Nothing here claims otherwise.

## The app

**Before submitting:** the reviewer and the first users will ask for a model from text or a photo. Re-measure the lanes with a free account's key (`node scripts/studio-lane-health.mjs` in three.ws) and submit only once text to 3D and photo to 3D answer with a model. If auto-rigging or the sketch engine is still not configured then, drop "rigged characters" and "or a sketch" from the description below.

The form (https://grok-bot.directory/submit?kind=app) has one field, "GitHub repository or MCP server URL", and works out which one was pasted. Use the repo: it is public, and it carries the four skills next to the server.

**Option A, repository (preferred):** paste `https://github.com/nirholas/three-ws-3d-studio`. The directory reads `.cursor-plugin/plugin.json`, `.mcp.json` and `skills/*/SKILL.md` and fills in the name, description, logo and parts; there are no other fields. Checked with the directory's own `parseGitHubPlugin` on 2026-12-19: usable, 1 MCP server and 4 skills, "Add to Grok Bot" message 759 of 1,000 characters (`listings/directory-check.json`).

**Option B, remote server:** paste the server URL; four more fields appear.

| Field (limit) | Value |
|---|---|
| Server URL | `https://three.ws/api/mcp-studio/teams?auth=oauth` |
| Name (2 to 80) | `three.ws 3D Studio` |
| Description (10 to 2000) | the block below |
| Logo URL | `https://three.ws/brand/three-ws-app-icon-512.png` |
| Website | `https://three.ws/docs/grok-bot-3d-studio` |

Option B pre-fills Name, Description, Logo URL and Website from what it can read. The `?auth=oauth` URL answers 401 before any server info, so the pre-fill comes from the three.ws home page, whose description mentions micropayments. Replace all four pre-filled values with the ones above before submitting.

The `?auth=oauth` URL answers 401, which the directory records as "Requires signing in when you add it" and which starts OAuth in Grok Bot. The plain URL lists all 12 tools to anyone, so the directory would show them, but Grok Bot would then connect without signing in and every tool would answer with how to sign in. Option A gives both: the skills in the listing and the sign-in URL in `.mcp.json`.

**Description** (1,154 characters):

```text
3D production for any team, from inside the chat. Ask your Grok Bot for a 3D version of a product, prop or character, from a description, 1 to 6 product photos or a sketch, and get the finished files back in the Slack or Teams thread.

What it makes:
- a textured 3D model (GLB) with a 3D viewer link
- edits in plain words ("make the cap matte") as new versions
- restyles: low poly, toon, clay, plush, metal, wood, marble and more
- an AR link that opens on iPhone and Android, plus a product-page embed
- turntable videos (MP4 and GIF) for Instagram, Stories, X, Slack and Teams
- posters sized for each channel, including a white product-page shot
- game-ready versions with three levels of detail and import steps for Unity, Unreal, Godot and three.js
- rigged characters with walk, idle, wave and about 100 more motions
- a watertight, printable STL and 3MF with a printability report

Sign in once with a free three.ws account (OAuth); that account is your team's workspace, with a daily allowance. Uploaded photos are deleted after the model is made and models are unlisted. Includes four skills for marketing, e-commerce, game and product teams.
```

## The three bots (once they are created and shared as public templates)

Submit a bot > paste each share link (`https://x.ai/bot/...`). Name, description and avatar come from the template; the directory sets the category after review. Text for each template: `bots/3d-studio.md`, `bots/product-3d-and-ar.md`, `bots/game-asset-artist.md`. Expected categories: Design, Marketing, Design.

## Rule check (https://grok-bot.directory/about)

| Rule | App |
|---|---|
| copies one already listed | No. The closest listings, by their own descriptions on 2026-12-19: 2dto3d (product photos to a model, with a viewer, AR and embed), hyper3d-rodin (text or image to a model, exports including STL), easyrender (one product photo to a GLB or USDZ), img2cad (photo to an editable CAD model, STEP, STL and GLB), quady3d-mcp-skill (text or one image to a 3D asset), mint-modeler-mcp (a CC0 model search plus generating and revising assets) and plan-to-3d (2D drawings to GLB, STL, OBJ and STEP). Each covers part of this app; none lists turntable videos, channel posters, game-ready LODs and rigged motions alongside generation. |
| real person's or another company's product name | No. three.ws is the publisher's own brand. |
| tracks people | No. |
| misleads | Only if it is submitted while a lane it names is down. The description states what it makes, the sign-in, the allowance and the photo handling, which match the server's tools and code (see docs/BUILD-NOTES.md, "Decisions and why" and "Review"); the last lane measurement (README, "Status and known issues") is why the "Before submitting" check above comes first. |
| jailbreaks | No. |
| spam, adult, harm | No. The server refuses sexual content, real people's likenesses, real weapons and weapon parts, and other companies' logos. |
| automated security scan | The server answers `initialize` and `tools/list` like any MCP server; the scan reads the tool list and the repo's skills. |
