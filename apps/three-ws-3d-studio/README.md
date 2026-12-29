# three.ws 3D Studio: Text, Photo and Sketch to 3D Models for Grok Bot, Cursor and Any MCP Client

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![MCP server](https://img.shields.io/badge/MCP-remote%20HTTPS%20%2B%20OAuth%202.1-5A45FF)](.mcp.json)
[![Plugin: Grok Build and Cursor](https://img.shields.io/badge/plugin-Grok%20Build%20%7C%20Cursor-black)](.cursor-plugin/plugin.json)
[![Node.js scripts](https://img.shields.io/badge/scripts-Node.js-339933?logo=node.js&logoColor=white)](scripts/)

**3D production for any team, from inside the chat.** Connect the three.ws 3D Studio app to Grok Bot (or Grok
Build, Cursor, or any MCP client) and ask for a 3D version of a product, prop or character from words, photos or
a sketch. The finished files come back in the Slack or Teams thread:

- a textured 3D model (GLB) with a viewer link and an AR link that opens on iPhone and Android;
- edits in plain words and restyles (low poly, toon, clay, plush, metal, wood, marble);
- turntable videos (MP4 and GIF) and posters sized for Instagram, Stories, X, Slack, Teams and product pages;
- game-ready versions with three levels of detail and import steps for Unity, Unreal, Godot and three.js;
- rigged characters with library motions (walk, idle, wave and about 100 more);
- watertight, printable STL and 3MF files with a printability report.

This repository is the plugin package: the MCP server entry, four agent skills, three Grok Bot templates,
screenshots, a demo and the test scripts. It is for marketing, e-commerce, game, product and design teams who want 3D
assets without opening a 3D tool, and for developers who want a text-to-3D, image-to-3D and AR tool in their
agent.

This is a community app by three.ws. It is not made or endorsed by xAI or Cursor.

![A simulated Slack-style thread: someone asks the 3D Studio bot for a 3D armchair, and the bot replies with a 3D viewer link, an AR link and a preview image](listings/screenshots/01-thread.png)

▶ [Watch the 58-second demo](demo/three-ws-3d-studio-demo.mp4). The chat in the demo is simulated; the models in
it are a free CC0 chair from Poly Haven, edited by the studio (see [demo/README.md](demo/README.md)).

## Contents

- [What it does](#what-it-does)
- [Connect](#connect)
- [How it works](#how-it-works)
- [The tools](#the-tools)
- [Skills and bot templates](#skills-and-bot-templates)
- [What is in this repository](#what-is-in-this-repository)
- [Limits and privacy](#limits-and-privacy)
- [Security](#security)
- [Known limits](#known-limits)
- [Checks](#checks)
- [FAQ](#faq)
- [Contributing](#contributing)
- [License](#license)

## What it does

- **Text to 3D, photo to 3D and sketch to 3D.** Describe an object, attach 1 to 6 product photos, or attach a
  sketch, and get a textured GLB.
- **Edit in plain words.** "Make the cap matte" or "thicker base" makes a new version of the model.
- **Restyle.** Low poly, toon, clay, plush, metal, wood, marble and more.
- **AR and 3D viewer links.** An AR link that opens on iPhone and Android, a 3D viewer link, and an embed for a
  product page.
- **Turntable videos and posters.** MP4 and GIF turntables, and posters sized per channel (for example Slack
  1200 x 675, Story 1080 x 1920, Instagram 1080 x 1080, product page 2000 x 2000).
- **Game-ready assets.** LOD0 at a polygon budget, plus LOD1 and LOD2 at 50% and 25% of it, keeping textures,
  materials and any skeleton, with import steps for Unity (glTFast), Unreal Engine 5, Godot 4 and three.js.
- **Rigging and animation.** Rig a character and apply a library motion (idle, walk, jog, wave, nod, point,
  think, celebrate, dance, bow and about 100 more).
- **3D printing.** A watertight STL in millimetres, a 3MF with colour, and a report: watertight or not, volume, a
  printability score and what was repaired.
- **Built for chat.** The skills tell the bot how to wait on jobs, hand back links and files in Slack and Teams,
  and say plainly when something was not made.

## Connect

**Claude Code:**

```bash
claude mcp add --transport http three-ws-3d-studio "https://three.ws/api/mcp-studio/teams?auth=oauth"
```

Then run `/mcp` in Claude Code, pick `three-ws-3d-studio` and choose Authenticate. The browser opens the three.ws
sign-in; a three.ws account is free.

**Grok Bot:** Connect apps > Add a custom connector > Name `three-ws-3d-studio`, Type Remote HTTPS, Server URL
`https://three.ws/api/mcp-studio/teams?auth=oauth`, no headers, OAuth Client ID empty. Sign in with a free
three.ws account. Then add the skills from this repo.

**Cursor or Grok Build:** install this repository as a plugin; it brings the server and the skills.

**Any MCP client:** the `?auth=oauth` URL for OAuth 2.1 (dynamic client registration, PKCE), or
`https://three.ws/api/mcp-studio/teams` with a three.ws connector key sent as `Authorization: Bearer <key>`. To
get a key, open https://three.ws/dashboard/api and create one with the key type "For an AI agent". A connector
key can never spend.

The same server entry is in [`.mcp.json`](.mcp.json):

```json
{
  "mcpServers": {
    "three-ws-3d-studio": {
      "type": "http",
      "url": "https://three.ws/api/mcp-studio/teams?auth=oauth"
    }
  }
}
```

**Signing in.** The `?auth=oauth` address is the connector's server URL, not a page to open in a browser. The page
for people, with the sign-in steps for each client, is https://three.ws/api/mcp-studio/teams?connect. When a tool
answers `sign_in_required`, the agent gives the person that page. A three.ws account is free.

Every tool call needs that sign-in; without it, a client can only list the tools.

Then ask, for example: "Make a 3D model of a matte black water bottle with a bamboo lid and give me an AR link."

The server's reference is https://three.ws/docs/grok-bot-3d-studio.

## How it works

```mermaid
flowchart LR
    A["Slack or Teams thread<br/>text, photos or a sketch"] --> B["Grok Bot, Grok Build,<br/>Cursor or MCP client<br/>+ the skills in this repo"]
    B -- "MCP over HTTPS<br/>OAuth 2.1 or connector key" --> C["three.ws 3D Studio server<br/>/api/mcp-studio/teams<br/>12 tools"]
    C -- "pending + job_id" --> B
    B -- "get_job until done" --> C
    C --> D["GLB, viewer and AR links,<br/>MP4/GIF turntables, PNG posters,<br/>LOD GLBs, STL and 3MF"]
    D --> A
```

1. The bot reads the request and picks a tool, following the `three-ws-3d-studio` skill.
2. Model work (`create_model`, `edit_model`, `restyle_model`, `rig_and_animate`) usually answers `pending` with a
   `job_id`; a model takes one to four minutes. The bot posts one line, then polls `get_job` until it is done.
3. A finished model comes back with a viewer link, an AR link, the GLB, a preview and stats, and a turntable job
   that renders in the background.
4. The bot posts the links and attaches the video or poster that fits the ask. Nothing renders inline in a chat
   thread, so files are always sent as links or attachments.
5. When a step is offline, busy, refused or over the daily allowance, the server answers with a reason
   (`lane_unavailable`, `busy`, `content_policy`, `daily_limit`, ...) and the skill tells the bot how to say so.

## The tools

| Ask | Tool |
|---|---|
| "Make a 3D model of..." | `create_model` with `prompt` |
| A photo is attached | `get_photo_upload_url`, PUT the bytes, then `create_model` with `photo_urls` and `photo_subject` |
| A sketch or drawing | `create_model` with `sketch_url` and `description` |
| "Change it", "make the lid red" | `edit_model` with `glb_url` and `instruction` |
| "Make it low poly / clay / toon / metallic" | `restyle_model` |
| "See it in my room", "AR" | `ar_link` |
| Video for social, "spin it" | `make_turntable` |
| Images for a post, a deck or a product page | `make_poster` |
| Unity, Unreal, Godot, three.js | `make_game_ready` |
| A character that moves | `rig_and_animate` with a `motion` |
| A 3D printer | `make_printable` with `height_mm` |
| "What have we made?" | `list_my_models` |
| Check on a job | `get_job` |

The full working loop, including busy retries and failure handling, is in
[skills/three-ws-3d-studio/SKILL.md](skills/three-ws-3d-studio/SKILL.md).

## Skills and bot templates

| Skill | For |
|---|---|
| [`three-ws-3d-studio`](skills/three-ws-3d-studio/SKILL.md) | the working loop: tools, jobs, handing files back in Slack and Teams, failing honestly |
| [`3d-for-marketing-teams`](skills/3d-for-marketing-teams/SKILL.md) | product launches: posters, turntables, AR and product-page embeds |
| [`3d-for-game-teams`](skills/3d-for-game-teams/SKILL.md) | polygon budgets, LODs, texture sizes, rigging and engine import steps |
| [`3d-for-product-prototypes`](skills/3d-for-product-prototypes/SKILL.md) | concept models from sketches, review in AR, printable prototypes |

| Bot template | Title |
|---|---|
| [3D Studio](bots/3d-studio.md) | 3D producer for any team |
| [Product 3D and AR](bots/product-3d-and-ar.md) | product photos to everything a launch needs |
| [Game Asset Artist](bots/game-asset-artist.md) | game props and characters |

Each template has the name, description, category, instructions, required app and conversation starters,
ready to paste into Grok Bot.

![Simulated thread: posters sized per channel, a game-ready set for Unity with three levels of detail, and a rigged mascot dancing](listings/screenshots/04-game-ready-rigged.png)

## What is in this repository

| Path | What |
|---|---|
| `.mcp.json` | the MCP server: `three-ws-3d-studio`, `https://three.ws/api/mcp-studio/teams?auth=oauth` |
| `.cursor-plugin/plugin.json`, `.grok-plugin/plugin.json` | plugin manifests for Cursor and Grok Build (Grok Bot reads the same repo) |
| `skills/` | `three-ws-3d-studio` (the working loop), `3d-for-marketing-teams`, `3d-for-game-teams`, `3d-for-product-prototypes` |
| `bots/` | the three bot templates: name, description, category, instructions, required app, starters |
| `listings/` | screenshots |
| `demo/` | the demo video and how it was made |
| `scripts/directory-check.mjs` | runs grok-bot.directory's own `inspectMcpServer` and `parseGitHubPlugin` against this app |
| `scripts/live-bot-run.mjs`, `tests/live-bots/` | runs each bot's 15 conversation starters through Grok with the live studio as its tools |

The hosted server is run by three.ws and its source is not public. Its reference is
https://three.ws/docs/grok-bot-3d-studio.

## Limits and privacy

Per workspace (the signed-in account) per day: 25 new or regenerated models, 120 outputs, 60 photo uploads; a call
that does no work (a refusal, an offline step, a busy generator) costs nothing. No payments. Uploaded photos are
deleted once the model is made, and within about seven hours if no model is made from them; models are unlisted.
The studio does not make models of real people, real weapons or weapon parts, or other companies' logos.

## Security

- **Workspace isolation.** Job handles are signed and bound to the workspace, storage keys are per workspace,
  idempotency and print lineage are per account, and SQL and photo deletion filter by owner. One workspace
  cannot see, poll or derive from another's models.
- **Sign-in and scopes.** OAuth tokens are checked for audience and scope. Teams grants are limited to
  `avatars:read avatars:write profile offline_access`; a read-only grant may only list models and make AR
  links.
- **SSRF and uploads.** URLs pass a guard and are re-validated in every downstream fetcher. Photos are deleted
  when the job ends and swept by an hourly job if nothing collects them.
- **Limits.** Daily allowances and rate limits apply.
- **Content policy.** Derived files are checked against the same content policy as the original model.

To report a problem, see [SECURITY.md](SECURITY.md).

## Known limits

- **Generation can be busy or offline.** `create_model` then answers with a reason, and the bots say plainly that
  nothing was made.
- **Photos.** If a photo upload fails, pass a public https link to the photo instead.
- **Sketches.** If sketches are unavailable, `create_model` can make the model from the description instead, and
  says so.
- **Rigging.** If auto-rigging is unavailable, only a model that already has a skeleton can be animated.
- **Voxel, brick and voronoi restyles.** They answer `lane_unavailable` when they are not available.

Which engines run changes over time. The server's [reference](https://three.ws/docs/grok-bot-3d-studio) says what is
available now.

## Checks

```bash
npx tsx scripts/directory-check.mjs                     # against the deployed server (tsx 4 on Node 22 or later; without tsx: node --experimental-transform-types)
npx tsx scripts/directory-check.mjs --local http://127.0.0.1:<port>/api/mcp-studio/teams   # a handler served locally
```

Live test of the bot templates (Grok through the xAI API, the deployed studio as its tools, the chat simulated):

```bash
set -a; . <xai key file>; . <three.ws key file>; set +a   # XAI_API_KEY, THREEWS_API_KEY
node scripts/live-bot-run.mjs                              # all 15 starters on grok-4.7, writes tests/live-bots/results/
node scripts/live-bot-run.mjs --model grok-4.3 --only 3d-studio:1,game-asset-artist:4 --out /tmp/live-bots
node scripts/live-bot-run.mjs --anonymous --out /tmp/live-bots   # no three.ws key: first step and sign-in handling only
```

The directory check runs grok-bot.directory's own `inspectMcpServer` and `parseGitHubPlugin` (downloaded from
cursor/community-plugins at a pinned commit) and writes `listings/directory-check.json`. The live run spends
xAI credit and stops starting model calls once `--budget` dollars (default 4.5) are spent; with `--concurrency`
5 the conversations already running finish, so it can pass the budget by a few cents.

- **Models.** `--model` takes any xAI language model; the default is `grok-4.7`. `grok-4.3` and
  `grok-4.20-0309-non-reasoning` cost $1.25 / $2.50 per million input / output tokens against $2 / $6 for
  `grok-4.7` (xAI's price list, 2026-12-19). The cost in the summary is the cost xAI reports for each call.
- **Cost.** A full run with a studio key was $0.74 on `grok-4.7` (most input cached). An anonymous run of the 15
  starters was $0.41 on `grok-4.7`, $0.18 on `grok-4.3` and $0.16 on `grok-4.20-0309-non-reasoning`.
- **Without a three.ws key** (`--anonymous`) the studio still lists its tools, but every call answers
  `sign_in_required`. The run then checks only that Grok picks the right first tool, with arguments that fit the
  tool's schema and links that came from the thread, and that it says the app is not signed in. Nothing is made.
- **What a pass checks**: the tools the starter needs were called with valid arguments; no link in a reply or a
  tool argument was made up; no signed link lost its signature; the bot replied.

With `--anonymous`, `grok-4.7` picked the right first tool for 15 of the 15 starters, and `grok-4.3` and
`grok-4.20-0309-non-reasoning` for 14 of 15.

A starter passes when Grok called the tools the request needs, replied, and every link in its replies came from a
tool result or the thread. A pass does not check the quality of the model.

## FAQ

**How do I make a 3D model from a product photo in Slack or Teams?**
Connect the app to Grok Bot (see [Connect](#connect)), attach the photos in the thread and ask for a 3D model. The
bot uploads them with `get_photo_upload_url` and calls `create_model`. You get a GLB, a 3D viewer link and an AR
link back in the thread. A public https link to the photo works too.

**Can I turn text or a sketch into a 3D model?**
Yes. Describe the object, or attach a sketch with a short description. Generated models are concept geometry,
not engineering CAD, so they have no tolerances.

**Can I use it in Claude Code, Cursor, Grok Build or another MCP client?**
In Claude Code, add the server with `claude mcp add` and authenticate from `/mcp` (see [Connect](#connect)). In
Cursor and Grok Build, install this repository as a plugin. Any other client that supports remote MCP servers
over HTTPS can connect to `https://three.ws/api/mcp-studio/teams` with OAuth 2.1 or a three.ws connector key.
The sign-in steps for each client are at https://three.ws/api/mcp-studio/teams?connect.

**How much does it cost?**
Nothing. You sign in with a free three.ws account, and each workspace gets a daily allowance: 25 new or
regenerated models, 120 outputs and 60 photo uploads. There are no payments.

**Which 3D file formats do I get?**
GLB (glTF binary) for models, edits, restyles, rigged characters and game-ready LODs; STL and 3MF for 3D printing;
MP4 and GIF for turntables; PNG for posters.

**Can I import the models into Unity, Unreal, Godot or three.js?**
Yes. `make_game_ready` returns three levels of detail, and the
[`3d-for-game-teams`](skills/3d-for-game-teams/SKILL.md) skill has the import steps: glTFast and a LOD Group in
Unity, LOD Import in Unreal Engine 5, visibility ranges in Godot 4, and `GLTFLoader` with `THREE.LOD` in three.js.

**Can I 3D print the result?**
Yes. `make_printable` with `height_mm` closes the mesh into a watertight solid and returns an STL in millimetres,
a 3MF with colour and a printability report.

**Can I make an AR link or a 3D embed for a product page?**
Yes. `ar_link` returns an `ar_url` that opens Quick Look on iPhone and iPad, Scene Viewer on Android and the 3D
viewer on a computer, and a `product_page_embed`: a `<model-viewer>` snippet with a "View in your space" button.
On iOS it converts the GLB for Quick Look on the fly, so no separate USDZ file is needed.

**Can I rig and animate a character?**
Yes. `rig_and_animate` rigs a character and applies a library motion such as walk, idle, wave or dance. A model
that already has a humanoid skeleton is animated directly.

**What happens to the photos I upload?**
They are deleted once the model is made, and within about seven hours if no model is made from them. Models are
unlisted.

**Can it make models of real people, weapons or logos?**
No. The studio refuses real people's likenesses, real weapons and weapon parts, and other companies' logos.

**Is this made by xAI or Cursor?**
No. It is a community app by three.ws and is not made or endorsed by xAI or Cursor.

**Where is the server code?**
The hosted server is run by three.ws and its source is not public. This repository is the plugin, skills,
templates and tests.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see
[SECURITY.md](SECURITY.md). AI coding agents should read [AGENTS.md](AGENTS.md).

## License

Apache-2.0. Copyright (c) 2026 three.ws. See [LICENSE](LICENSE).
