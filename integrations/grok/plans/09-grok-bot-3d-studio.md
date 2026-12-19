# Build: three.ws 3D Studio for Grok Bot (an app, plus bot templates, aimed at the official marketplace)

You are building one complete product contribution from start to finish. This file is self-contained. It does not depend on any other prompt, file, or earlier conversation. Read all of it before starting.

## The goal

Grok Bot (x.ai/bot) is xAI's AI teammate product. Bots work in Slack and Teams, take on whole jobs, and gain tools through **apps**. An app is a remote MCP server or a GitHub plugin repo.
- There's an open community directory, **grok-bot.directory**: about 2,700 bots and 10,800 apps, submitted by anyone and usually listed within minutes.
- There's also a curated **official marketplace**, **x.ai/bot/marketplace**: 97 bots, including bots by outside creators.

Build **three.ws 3D Studio for Grok Bot**: a general 3D production app plus ready-made bots, so any team can ask their bot for 3D work and get finished files back in the thread. Teams and their jobs:
- marketing: product 3D, AR links, turntable videos for ads;
- e-commerce: 3D and AR for product pages;
- game teams: assets, rigged characters, game-ready versions;
- product and design: concept models and printable prototypes;
- anyone: "make a 3D version of this photo".

It's powered by **three.ws Forge** (https://three.ws/forge), a free AI 3D generator: text, photos, or sketches become a textured GLB. Forge's existing APIs cover generate, iterate, stylize, game-ready, remesh, auto-rig, motion, share, poster, and upload.

Why this one:
- **It's general, not a gimmick.** Every company makes visual content. 3D, AR, and turntables are the next step, and there's no simple way to get them from inside a chat today.
- **The gap:** among about 10,800 apps on grok-bot.directory there are only a few 3D apps, as of 2026-12-18. The closest, "2dto3D", does photo-to-3D only and charges per model. Nothing offers the whole workflow: generate, edit, game-ready, rig, animate, AR, print, and share. The official marketplace has no 3D bot at all.
- It's the strongest candidate we have for the **official** marketplace, which is the most visible place a Grok Bot creation can be.

## Who you are working for

- The owner is GitHub user `nirholas`, who builds three.ws. This is a three.ws product and carries the three.ws name.
- Commit identity is `nirholas <22895867+nirholas@users.noreply.github.com>`. Check `git config user.email` before every commit. Never use any other name or email.
- Commit to `main` and push after every working step. Run `git pull --rebase` first, and never force-push `main`. Work that doesn't build yet goes to a hidden ref (`git push -f origin HEAD:refs/wip/<name>`). Delete that ref once the work is on `main`.
- Never commit secrets. Keys live in mode-600 files under `~/.config/<project>/`.
- Build without asking. Pick the conventional default, write it down in the ledger, and keep going.
- Stop only for things that belong to the owner:
  - **deploying three.ws, and production database migrations;**
  - creating accounts (a Grok Bot workspace, service accounts);
  - submitting to directories or the marketplace;
  - making repos public;
  - posting.

  Do everything up to that line, then list it under **Owner actions** at the very end.

## Working in nirholas/three.ws (read before touching it)

- The repo is 3.1 GB, and a full clone times out. Use `git clone --depth 1 --filter=blob:none --no-checkout https://github.com/nirholas/three.ws`, then a no-cone sparse checkout of only the paths you need. In a sparse checkout, new files need `git add --sparse`, or they're silently left out of commits.
- Other agent sessions work in this repo at the same time. Read `AGENT_LEDGER.md` first, add a lane named "Grok Bot 3D Studio", and keep to it. On a rebase conflict in generated pages files, take `origin/main`'s copy and rerun `npm run build:pages`.
- **What exists that you must build on rather than duplicate:**
  - Forge APIs: `api/forge*.js`, `api/_lib/forge-*.js`, `api/_lib/auto-rig.js`, `api/forge-motion.js`, `api/forge-gameready.js`, `api/forge-stylize.js`, `api/forge-iterate.js`, `api/forge-share.js`, `api/forge-poster.js`, `api/forge-upload.js`.
  - Existing MCP servers: `/api/mcp` (paid by x402, crypto tools included; **don't use it for this**) and `/api/mcp-3d-library` (8 free 3D tools: search, view, code, inspect, 3D-print check, and more). Read `api/_mcp/` and the docs for both. Read `docs/claude-directory.md`, which is how the 3D library server was prepared for Anthropic's directory.
  - The free 3D API docs.
  - `scripts/forge-clip.mjs`, the turntable renderer.
- **Production reality as of 2026-12-18:** three.ws runs on an Oracle VM with no GPU. Several GPU workers died when the GCP account closed. Free Forge engines depend on outside providers, and an undeployed free-lane fix exists on `main` (67457597).
  - **Before designing anything, test every Forge pipeline against production** with a free account, and record a lane-health table in the ledger.
  - Only offer what works, and degrade cleanly.

## Environment (Google Cloud Shell)

- `/home` is about 4.8 GB and shared. The root disk (where `/tmp` lives) is often above 95% full. Check `df -h / /home` before any install over 200 MB. If less than 1.5 GB is free, don't start the install. Push, write "paused: disk" in the ledger, and stop with a clear report.
- The machine can reboot and wipe `/tmp`, so push often.
- Node is at `/usr/local/nvm/versions/node/v26.14.0/bin`. There is no GPU.
- Headless WebGL works in Playwright Chromium with `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`. Read the canvas back with `preserveDrawingBuffer` and `toDataURL`.

## Public wording rules

- Never say or imply that xAI/SpaceXSI, X, or Cursor partners with, endorses, sponsors, or uses three.ws. Grok Bot listings carry the directory's "community app" label; respect it.
- No Elon Musk, Tesla, SpaceX, or Starship themes, and no real people's names in bots (this is a directory rule too).
- **No crypto, tokens, wallets, or x402 in this app or its bots.** Grok Bot's users are businesses. Forge's $THREE features stay out.

## Resumability: this prompt may run more than once

1. Check the three.ws `AGENT_LEDGER.md` for the "Grok Bot 3D Studio" lane. If it's there, continue from it.
2. Also run `gh repo view nirholas/grok-bot-3d-studio`. That's the private repo for the bot templates, listing assets, and the plugin package. Create it private if it doesn't exist.
3. Before building, re-check grok-bot.directory (`https://grok-bot.directory/sitemap.xml`) and x.ai/bot/marketplace for 3D apps and bots. Study the best one, make sure ours is clearly better, and record how.

## Study first (required)

- **How grok-bot.directory checks a submitted app:** clone `cursor/community-plugins` and read `apps/grok-bot/src/actions/submit-app.ts`, `submit-bot.ts`, and the `@directories/plugins/mcp-inspect` package. Our server must pass `inspectMcpServer`, and the plugin repo must pass `parseGitHubPlugin`.
- **The listing rules** at `https://grok-bot.directory/about`.
- **How Grok Bot works:** `https://x.ai/bot`, `/bot/guides`, `/bot/use-cases`, and `/bot/marketplace`. Learn how apps authenticate (OAuth, or none), how files and images come back into Slack and Teams threads, and how bots are shared as templates.
- **Popular apps on the directory**, to see what a strong listing looks like: skills bundled next to the MCP server, a description, and screenshots.
- `2dto3d` on the directory. Know exactly what it does, and make sure ours is clearly better.

## What to build

### 1. The remote MCP server: `/api/mcp-studio` in three.ws (Streamable HTTP, MCP 2025-06-18)

**Tools,** each with a precise schema and a description written for agents:

| Tool | What it does |
|---|---|
| `create_model` | From `prompt`, from photo URLs (1 to 6 views), or from a sketch URL plus a description. Returns a job. |
| `get_job` | Status and progress. When done: the GLB URL, a turntable MP4 URL, a preview image as MCP image content, the three.ws viewer and AR link, and stats. |
| `edit_model` | Iterate in plain words. |
| `restyle_model` | Change the visual style. |
| `make_game_ready` | Polygon budget, LODs, texture size; returns before-and-after stats. |
| `rig_and_animate` | Auto-rig, plus a named motion or a motion from a reference video URL, when the motion pipeline works in production. |
| `make_printable` | A watertight STL at a height in mm, with a printability report. |
| `make_poster` and `make_turntable` | Marketing assets in the sizes Slack, X, Instagram, and product pages use. |
| `ar_link` | A link that opens in iOS Quick Look and Android Scene Viewer. |
| `list_my_models` | The workspace's recent models. |

**Accounts:**
- Models belong to a workspace. Link them to a three.ws account through a one-time link flow.
- Free use comes with clear per-workspace daily limits.
- Use OAuth if Grok Bot apps support it (check the guides). Otherwise use a key the workspace pastes in once.
- Follow the patterns `inspectMcpServer` accepts.

**Protection:**
- Reuse Forge's guards: idempotency, input guard, image validation, job deadlines, lane failover.
- Add an SSRF guard on every URL input.
- Rate limits keyed on the workspace or token, not per IP. Agent platforms call from shared IPs.
- A global spend cap on paid lanes; prefer free lanes.

**Content policy:** Forge's classification plus no real people's likenesses, no weapons that could actually be built, and no other companies' logos on request.

**Privacy:** uploaded photos are deleted after use. Models are unlisted by default. Update three.ws's privacy entry following its existing versioned pattern.

### 2. Bot templates (in nirholas/grok-bot-3d-studio)

Grok Bot bots are made in the Grok Bot app and shared as templates. Creating them is an owner action. Write the exact assets for three bots:
- **3D Studio:** a general 3D producer for any team.
- **Product 3D and AR:** for e-commerce and marketing. Turns product photos into 3D, AR links, turntables, and posters.
- **Game Asset Artist:** for game teams. Makes assets that are game-ready, rigged, and animated, with notes for importing into Unity, Unreal, Godot, and three.js, checked against each engine's current docs.

For each bot:
- a name and a description written for people, not as instructions;
- a category;
- full instructions: when to ask clarifying questions, how to report progress, how to hand back files, and how to fail honestly;
- the required app;
- 5 conversation starters;
- a check against every directory rule.

### 3. A plugin package (in the same repo)

- Manifests for Grok Bot (a GitHub plugin), Grok Build, and Cursor, pointing at `/api/mcp-studio`.
- Skills, including "3D for marketing teams" (formats, sizes, AR on product pages) and "3D for game teams".
- Make sure it passes `parseGitHubPlugin`.

### 4. Listings and the marketplace pitch (in `listings/`)

- Ready-to-paste text and 4 or more PNG screenshots of at least 1000 px, for grok-bot.directory (the app and each bot), grok-build.directory, and the Cursor Marketplace form.
- **The official marketplace:** no open submission form was found as of 2026-12-18. Draft:
  - a short, specific pitch to the Grok Bot team, with what it does, measured results, and links;
  - a note on the best route, such as the directory feeding the marketplace, or a contact form on x.ai.
  - Never claim any relationship that doesn't exist.

## Phases (push and update the ledgers after each)

1. The production lane-health check, then the scope decision.
2. `/api/mcp-studio`: transport, auth, limits, and the tools that work. Tests.
3. Turntable, poster, and AR outputs. Printable output.
4. The workspace account linking flow, privacy, and policy.
5. Passing the MCP inspector and `inspectMcpServer` locally.
6. Bot templates, the plugin package, and `parseGitHubPlugin`.
7. Listings, screenshots, and the demo.
8. Tests and audit.
9. Independent review and fixes. Then the final report.

## Quality bar (definition of done)

**No shortcuts.** No stubs, TODOs, canned results, or tools that "succeed" without doing the work. Every claim is backed by a command you ran.

**Tests:**
- Unit tests for every tool, schema, limit, guard, and policy rule.
- Integration tests: real Forge calls, or recorded calls when a lane is down, labeled as such.
- End-to-end tests: an MCP client runs create, get, edit, game-ready, rig, printable, and AR in sequence.
- A load test: 20 workspaces at once.
- Lint and a type check. Run the relevant three.ws tests locally (a vitest sidecar works; see `AGENT_LEDGER.md` for the setup). Paste the results into the ledger.

**Security audit, written up in `SECURITY-REVIEW.md` in the studio repo:**
- a threat model;
- SSRF;
- hostile uploads;
- abuse to run up cost;
- workspace isolation, with a test proving one workspace can't see another's models;
- account linking;
- prompt injection through tool inputs;
- `npm audit` for the new code;
- a license audit.

**Measurements:** time per pipeline (median and 90th percentile) on live lanes, and cost per model on paid lanes. Use these in the listings, honestly.

**Review:**
- Run the `code-review` skill at high effort, and `security-review`, on the three.ws diff and the studio repo.
- Then start a fresh subagent with none of your context. Give it this spec and both diffs.
- Fix every verified finding.

**Demo:** a 45 to 60 s MP4. A Slack-style thread asks the bot for a product in 3D, then an edit, then an AR link and a turntable, then a game-ready rigged version. Use real output. Simulate the chat side if Grok Bot isn't available, labeled as simulated, and make re-recording inside Grok Bot an owner action.

## Final report (your last message)

1. What was built: the three.ws commits, and the studio repo URL and commit.
2. Evidence: the lane-health table, test counts and commands, the inspector and `inspectMcpServer` results, and timings and costs.
3. Known limits.
4. The review findings and how each was fixed.
5. **Owner actions**: write this section only after everything above is complete. Number each item and give the exact steps.
   - Deploy three.ws with `/api/mcp-studio`, and apply any migrations (the exact commands).
   - Create the three bots in Grok Bot from the prepared text, and share them as public templates.
   - Submit the app and the bots to grok-bot.directory.
   - Submit to grok-build.directory and the Cursor Marketplace.
   - Send the official marketplace pitch.
   - Make the studio repo public.
   - Re-record the demo inside Grok Bot.

If you have a persistent memory system, save one project memory with the lane, the repo, its state, and the open owner actions.
