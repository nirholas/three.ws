# grok-bot.directory submissions (submit when signed in)

Submit at https://grok-bot.directory (sign in with X, GitHub or Google). Listings carry the directory's label: "A community app, made by its publisher and not by the Grok Bot team." Nothing here claims otherwise.

## The app

Two ways in; use the repo once it is public, because the repo carries the four skills next to the server.

**Option A, repository (preferred):** Submit an app > Repository > `https://github.com/nirholas/three-ws-3d-studio`. The directory reads `.cursor-plugin/plugin.json`, `.mcp.json` and `skills/*/SKILL.md` and fills in the name, description, logo and parts.

**Option B, remote server:** Submit an app > Remote server.

| Field (limit) | Value |
|---|---|
| Server URL | `https://three.ws/api/mcp-studio/teams?auth=oauth` |
| Name (2 to 80) | `three.ws 3D Studio` |
| Description (10 to 2000) | the block below |
| Logo URL | `https://three.ws/brand/three-ws-app-icon-512.png` |
| Website | `https://three.ws/docs/grok-bot-3d-studio` |

The `?auth=oauth` URL answers 401, which the directory records as "Requires signing in when you add it" and which starts OAuth in Grok Bot. The plain URL lists all 12 tools to anyone, so the directory would show them, but Grok Bot would then connect without signing in and every tool would answer with how to sign in. Option A gives both: the skills in the listing and the sign-in URL in `.mcp.json`.

**Description** (1,167 characters):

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

Sign in once with a free three.ws account (OAuth); that account is your team's workspace, with a daily allowance. Uploaded photos are deleted after the model is made and models are unlisted. No payments. Includes four skills for marketing, e-commerce, game and product teams.
```

## The three bots (once they are created and shared as public templates)

Submit a bot > paste each share link (`https://x.ai/bot/...`). Name, description and avatar come from the template; the directory sets the category after review. Text for each template: `bots/3d-studio.md`, `bots/product-3d-and-ar.md`, `bots/game-asset-artist.md`. Expected categories: Design, Marketing, Design.

## Rule check (https://grok-bot.directory/about)

| Rule | App |
|---|---|
| copies one already listed | No. The closest listings: 2dto3d (product photo to model, $2 a model, hosting for 10 models), hyper3d-rodin (text or image to model, paid), easyrender, img2cad. None of them offers edits, AR, turntables, posters, game-ready LODs, rigging and printable files from one connector; 2dto3d charges $2 a model for its hosted lane, while this app is free within a daily allowance. |
| real person's or another company's product name | No. three.ws is the publisher's own brand. |
| tracks people | No. |
| misleads | No. The description states what it makes, the sign-in, the allowance and the photo handling, all of which the server does (see docs/BUILD-NOTES.md, "Decisions and why" and "Review"). |
| jailbreaks | No. |
| spam, adult, harm | No. The server refuses sexual content, real people's likenesses, real weapons and weapon parts, and other companies' logos. |
| automated security scan | The server answers `initialize` and `tools/list` like any MCP server; the scan reads the tool list and the repo's skills. |
