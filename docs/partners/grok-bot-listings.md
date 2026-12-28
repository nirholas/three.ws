# Grok Bot connector listings

Re-derived 2026-11-14 (first pass 2026-10-23, xAI marketplace and awesome-grok-bot added
2026-11-04), re-audited against every venue, the code and production on 2026-12-19 (see
[Audit 2026-12-19](#audit-2026-12-19)). Nothing here has been submitted. Every submission publishes to an external
site, so each one waits for the owner's yes (CLAUDE.md gate 2). Owner steps:
`prompts/finish/_context/grok-OWNER-ACTIONS.md` (order 929, archived in
`prompts/archive/929-x-grok-48-connector-directory-listings.md`).

## How Grok Bot users find connectors (2026-11-14)

- **xAI opened an official listing form (seen 2026-11-20).** It moved to
  [grok.com/marketplace/submit-a-plugin](https://grok.com/marketplace/submit-a-plugin) (the old
  x.ai/bot/marketplace/submit-a-plugin URL answers 308 to it, checked 2026-12-19). It takes an MCP
  server URL or a public GitHub repo and lists it in Grok (coming soon), Grok Bot and Cursor. It is
  row 0 below. The points that follow describe discovery before that form.
- **Grok Bot has no connector list of its own.** Per [docs.grok.com](https://docs.grok.com/grok-bot/teams-and-enterprises)
  (docs.x.ai redirects there), "Grok Bot inherits your team's connector policy. There is no
  separate Grok Bot connector list, and members find permitted connectors under Connect apps in
  Grok Bot." Team admins set the permitted servers in their Team Marketplace. That makes the
  **Cursor Marketplace** the closest thing to an official Grok Bot connector catalog. Cursor's
  plugin docs now live at [docs.grok.com/build/agents-window/plugins](https://docs.grok.com/build/agents-window/plugins):
  every plugin is manually reviewed, must be open source, and each update is reviewed again.
- **Custom MCP servers** are added by telling the Bot in chat ("Add this MCP server: <url>"). The
  URL must be public HTTPS, Streamable HTTP or SSE. Plain Grok on grok.com adds one at
  grok.com/connectors (New Connector, Custom).
- **Grok Bot loads `.grok-plugin` packages**, the same format as xAI's Grok Build plugin
  marketplace, so that marketplace and the GitHub lists that index `.grok-plugin` repos are
  discovery surfaces too.
- **Third-party directories** fill the gap: grokbot.tools (tested connector directory), the
  awesome-grok-bot lists on GitHub, and the general remote-MCP lists.

## The text we submit

| Field | Value |
|---|---|
| Name | three.ws |
| One line | Free 3D studio for Grok: turn text or a photo into a textured 3D model or a rigged avatar, auto-rig a GLB, search more than 1,300 ready-made 3D assets, get viewer links back. Free account (OAuth sign-in) to generate; catalog search needs none. Never spends. |
| Connector URL (Grok Bot, Grok) | `https://three.ws/api/mcp-grok` |
| Connector URL (Grok Bot marketplace, from 2.0.0) | `https://three.ws/mcp/3d` (the whole 3D suite; not sent yet, see [section 0](#0-grok-bot-marketplace-official)) |
| Connector URL (any MCP client) | `https://three.ws/api/mcp-studio` |
| Transport | Streamable HTTP |
| Auth | OAuth 2.1 at `https://three.ws/api/mcp-grok?auth=oauth` (free account, dynamic client registration). The plain URL answers anonymous callers, who can search the catalog and the docs and get embed code, but must sign in to generate, rig, refine or render a model. |
| Docs | https://three.ws/docs/grok-bot |
| Website | https://three.ws/grok |
| Logo, square | `public/three-ws-mcp-icon.svg` (64x64 SVG, 1.3 KB, served at https://three.ws/three-ws-mcp-icon.svg) |
| Logo, wide | `public/logo.png` (180x90 PNG, 11.6 KB, https://three.ws/logo.png) |
| Cursor plugin | `integrations/cursor/three-ws` 2.1.0 (points at the whole 3D suite, `/mcp/3d`; eight 3D skills, 13 commands, three rules) |
| Grok plugin | `integrations/grok/three-ws` 2.1.0 (points at the whole 3D suite, `/mcp/3d`; ten skills, five commands including `/three-ws-tour`, one agent) |
| Maintainer | three.ws, https://three.ws |

The catalog count is the live one: `GET https://three.ws/api/catalog?limit=1` answered `total`
1,306 on 2026-12-19 (511 objects, 107 characters, 688 animations). The objects are CC0; the
characters carry the Mixamo license, so no text below calls the whole catalog CC0 or "thousands".

Verified live 2026-12-19, anonymous client, production at `df0bb840e`: `initialize` on both
`/api/mcp-grok` and `/api/mcp-studio` returns HTTP 200 with server `three-ws-3d-studio-free` 1.0.1
and protocol `2025-06-18`; `tools/list` returns the same 25 studio tools on both, none that moves
money; `search_catalog` for "armchair" returns 2 hits with viewer, GLB, poster and embed links in
0.5 s; an anonymous `forge_free` answers `isError` with "Sign in to make a 3D model" and the
`?auth=oauth` sign-in link. `/docs/grok-bot`, `/grok`, `/docs/mcp`, `/logo.png`,
`/three-ws-mcp-icon.svg` and `/brand/three-ws-app-icon-1024.png` return 200. No brand asset had to
be generated: every form below accepts the existing SVG or PNG. Four free
Anatomy tools (`4dbe92993a`, 2026-12-21) have been deployed since: on 2026-12-28 production
(`263bdac1d`) lists 29 studio tools to an anonymous client on both URLs.

## Directories

Ordered by value to a Grok Bot user. "Listed" was rechecked on 2026-12-19 by searching each list or
catalog for `three.ws`, `threews`, `three-ws` and `nirholas`; stars and counts are from that day.

| # | Directory | Method | Requirements | Cost | Listed | Recommendation |
|---|---|---|---|---|---|---|
| 0 | [Grok Bot marketplace (official)](https://grok.com/marketplace/submit-a-plugin) | xAI web form taking an MCP server URL or a public GitHub repo; one form lists in Grok (coming soon), Grok Bot and Cursor | Square logo URL ("A square SVG or PNG on a background plate"), organization handle ("Unique, lowercase, no spaces"), "What it does" and "How to test it" up to 600 characters each, an in-app test, Cursor Marketplace Publisher Terms | Free | Submitted 2026-12-22, in review | Done: submitted 2026-12-22 (see the [submission log](#submission-log)). Wait for xAI's email. xAI's own listing form, added 2026-11-20 (order 873). |
| 1 | [Cursor Marketplace](https://cursor.com/marketplace/publish) | Web form (signed-in Cursor account) taking a public Git repo link | Root `.cursor-plugin/plugin.json`, kebab-case unique name, README, committed logo, open source, manual security and quality review (also on every update) | Free | No (`cursor.com/marketplace/three-ws` is "Plugin Not Found"; no 3D plugin among the listed ones) | Submit. The mirror repo was refreshed on 2026-12-20 (section 1 and 2). This is the catalog Grok Bot's Connect apps inherits. |
| 2 | [cursor.directory](https://cursor.directory/plugins/new) | Web form taking a GitHub link; auto-detects MCP servers and skills | Public repo with the plugin at its root | Free | Unknown: every request answered 429 on 2026-12-19 | Submit, same repo as row 1. |
| 3 | [xai-org/plugin-marketplace](https://github.com/xai-org/plugin-marketplace) | Pull request | One entry in `.grok-plugin/marketplace.json` with a pinned 40-char SHA, regenerated `plugin-index.json`, both repo checks green; personal-account sources are questioned | Free | No (37 plugins; one in `media`, `videogen`; `unity` is the one 3D-adjacent entry, under `development`) | Submit. xAI's own catalog, 430 stars, pin bumps daily. Blocked on the `three-ws` GitHub org and repo (owner). |
| 4 | [grokbot.tools/connectors](https://grokbot.tools/submit) | Web form | Public HTTPS MCP URL; they probe it and test it in Grok Bot before publishing | Free (optional paid "featuring", not requested) | No (55 connectors, 0 verified) | Submit. The only directory that tests in Grok Bot itself. |
| 5 | [punkpeye/awesome-remote-mcp-servers](https://github.com/punkpeye/awesome-remote-mcp-servers) | Pull request | Public URL that answers `initialize` (CI checks it and the auth marker), usable by anyone, Streamable HTTP or SSE, a Glama connector badge, alphabetical, description up to 120 chars. New since 2026-11-14: the PR must name a page on our website that links to our Glama connector, and the opening account must have starred the repo | Free | No | Waiting for a deploy: `/grok` links to the `threews-grok` connector on `main` since 2026-12-28 (section 5). 6,199 stars. |
| 6 | [jaw9c/awesome-remote-mcp-servers](https://github.com/jaw9c/awesome-remote-mcp-servers) | Pull request | One table row, now six columns ending in an "Add to Claude" badge; official, production-ready, OAuth preferred | Free | No | Submit. 1,258 stars, last push 2026-12-16. |
| 7 | [majiayu000/awesome-grok-bot](https://github.com/majiayu000/awesome-grok-bot) | Pull request | One line under Skills and tools in both `README.md` and `README.zh-CN.md`, hyphen not em dash, no colon in the Chinese text; no tools that move crypto or trade | Free | No | Submit. 230 stars, last push 2026-12-19. |
| 8 | [mcpservers.org](https://mcpservers.org/submit) | Web form | Name, category, short description, repo/website/docs link, optional MCP Registry name, remote checkbox, contact email | Free (2-week review) or $39 premium | Unknown: the site answered 403 to every search on 2026-12-19 | Submit the free plan. Premium is a spend: not requested. |
| 9 | [ZeroPointRepo/awesome-grok-bot](https://github.com/ZeroPointRepo/awesome-grok-bot) | Pull request | One alphabetical line, a tag | Free | No | Submit, low priority: no commit since 2026-10-04 and 42 open PRs. |
| 10 | [Glama connectors](https://glama.ai/mcp/connectors/io.github.nirholas/threews-grok) | Automatic from the official MCP Registry | none | Free | **Yes** (`threews-grok`, `threews-3d-studio-free` and `three.ws` pages answer 200) | Nothing to do. Its badge powers row 5. |
| 11 | [Spidermanrobin/awesome-grokbots](https://github.com/Spidermanrobin/awesome-grokbots) | Pull request (YAML plus generated files, EN/zh-CN/JA reviews) | Schema, link check, `scripts/build.py` | Free | No | Skip: 0 stars, so the trilingual entry costs more than its reach. |
| 12 | [punkpeye/awesome-mcp-servers](https://github.com/punkpeye/awesome-mcp-servers) | Pull request | A public repo you install and run locally; hosted-only servers belong in row 5 | Free | No | Skip: Grok Bot connects remote servers, and the maintainers route hosted servers to row 5. |
| 13 | [workinsiders.com](https://workinsiders.com/grok-bot-plugins-skills-mcp-servers/) and [grok-bots.com](https://grok-bots.com/grok-bot-connectors) | No Grok-list submission route (workinsiders rebuilds its page from the community GitHub list; grok-bots.com has no form) | n/a | n/a | No | Nothing to submit. Rows 7 and 9 feed workinsiders. |

## Prepared submissions

### 0. Grok Bot marketplace (official)

**Version 2.0.0, prepared 2026-12-27, not sent yet: move the listing to the full 3D suite.**
The submission below points Grok Bot at `/api/mcp-grok`, which lists 29 tools anonymously and 45
signed in. Version 2.0.0 points it at `https://three.ws/mcp/3d`, the server the three.ws Cursor and
Grok Build plugins (both 2.1.0) and the Claude Code plugin (2.0.0) already connect: every 3D tool
three.ws runs (146 signed in, counted from the code on 2026-12-28), under each tool's own name,
behind one OAuth sign-in, with no payment, wallet, token or trading tool
(`api/_mcpall/views.js` `THREE_D_VIEW`; `tests/mcp-3d-suite.test.js`). It answers any MCP client
with no token with a 401 and the OAuth challenge, so it needs no `?auth=oauth` suffix. The three
asks in Block B run on the same studio handlers (`api/_mcp-studio/dispatch.js`) as on
`/api/mcp-grok`, so the 2026-11-20 timings still describe them. `/api/mcp-grok`, `/api/mcp-studio`
and `/mcp` stay online with their own OAuth resources, so a connector already added with the old URL
keeps working; nothing is removed.

What changes on the listing (only these fields):

| Field (limit) | 2.0.0 value |
|---|---|
| MCP server URL or public GitHub repository (200) | `https://three.ws/mcp/3d` |
| What it does (600) | Block A2 below (572 characters, no em-dash) |
| How to test it (600) | Block B2 below (560 characters, no em-dash) |

Every other field (organization, handle, logo, website, where it is listed) stays as submitted.

**Block A2: What it does** (572 characters)

```text
three.ws is a 3D studio for Grok Bot. Ask in plain words: turn text or photos into a textured 3D model (GLB), make rigged avatars and animate them, design parametric CAD parts and check them for 3D printing, build interactive cutaways that show how a machine works, get AR links for phones, compose Three.js scenes, and let Grok render a model to check its own work. Models come back with a viewer link and a downloadable file. Free with a free three.ws account (OAuth sign-in); no tool takes a payment. Long generations return a job Grok Bot checks, so tasks never stall.
```

**Block B2: How to test it** (560 characters)

```text
Add a custom connector: Remote HTTPS, https://three.ws/mcp/3d, no headers, Client ID empty. At sign-in pick "Create one": any username, a 10+ character password, no email or card, usable at once. Approve. Then ask: 1) "Find a ready-made armchair on three.ws" (about 1 s, viewer link). 2) "Make a 3D model of a wooden treasure chest" (a job, about 3 to 4 min; Grok Bot checks it until the GLB link arrives). 3) "Show me the chest from the front and side" (about 15 s, two images). Full steps: three.ws/docs/grok-bot#marketplace-review. Support: support@three.ws
```

The publish steps for the owner are in the
[2.0.0 publish checklist](#200-publish-checklist) at the end of this file. The xAI-facing rules still apply: no token, coin, price or
trading wording, and the only program claim allowed is "three.ws is a member of xAI's Grok for
Startups program." It is not a partnership or an endorsement, and neither block mentions it.

**Submitted 2026-12-22 by the owner; status "In review".** The form answered "Thanks for
submitting your plugin. We'll review it and follow up by email." What was sent, where it differs
from the plan below:

- Source: `https://three.ws/api/mcp-grok?auth=oauth`, the hosted server, as planned. The plugin
  repository `nirholas/three-ws-cursor-plugin` was weighed and kept for a later, separate
  submission: its `mcp.json` points at `/api/mcp-studio`, which "How to test it" does not describe,
  and the monorepo was ruled out because a manual security review would see its trading and wallet
  code.
- Organization handle `three.ws` (planned `three-ws`; Grok Build plugin names allow periods).
- Logo `https://three.ws/three.svg` (planned the 1024 PNG); website `https://three.ws` (planned
  `/grok`).
- Listed in: Grok (coming soon), Grok Bot and Cursor. "What it does" and "How to test it" are
  Blocks A and B below, unchanged.

Checked against production just before submitting (2026-12-22, no key): the `?auth=oauth` URL
answers 401 with a `WWW-Authenticate` pointing at the protected-resource metadata, that metadata
and the authorization-server metadata (dynamic registration, S256) answer, and an anonymous
`tools/list` on `/api/mcp-grok` returns 25 tools with no token, wallet, trade or market tool. The
generation path was not re-measured that day.

Seen on 2026-12-22: Cursor's plugin docs now publish as Grok Build
(`docs.grok.com/build/agents-window/plugins`), still with `.cursor-plugin/plugin.json`, and the
marketplace already lists crypto trading and on-chain analytics plugins, so the Cursor box on this
form is the Cursor route.

Form: https://grok.com/marketplace/submit-a-plugin (the x.ai URL redirects there), fetched
2026-12-19. Its intro reads "Distribute your plugin or MCP server to people on Grok (coming soon),
Grok Bot and Cursor. Submit it below and we'll review it for the marketplace." The labels and the
order changed since 2026-11-20; the `maxLength` values in the page source did not. Every field
below is in form order, with the form's limit and where the value comes from. The two
600-character fields were counted by script on 2026-12-19 (578 and 577 characters) and contain no
em-dash.

| Field (limit) | Value | Source |
|---|---|---|
| First name, Last name (40 each) | The owner's name | The owner submits; the form is a person's attestation |
| Work email (254) | The owner's work address | Owner. Never `support@three.ws`: xAI replies to the submitter |
| Organization (100) | `three.ws` | Brand name used on every listing above |
| Organization handle (40, "Unique, lowercase, no spaces.") | `three-ws` | Matches the plugin name in `integrations/grok/three-ws` and `integrations/cursor/three-ws`. If xAI assigns or rejects it, use theirs and record it in the log |
| MCP server URL or public GitHub repository (200) | `https://three.ws/api/mcp-grok?auth=oauth` | `docs/grok-bot.md` OAuth section; `node scripts/grok-connector-review-check.mjs --no-generate` passed steps 1 to 6 against it on 2026-12-19 (steps 7 to 10 need a key) |
| Logo URL (200, "A square SVG or PNG on a background plate.") | `https://three.ws/brand/three-ws-app-icon-1024.png` | `public/brand/three-ws-app-icon-1024.png`, 1024x1024 opaque PNG rendered from `public/three-ws-mcp-icon.svg` (512 variant beside it). Live: production serves the same bytes as the repo file (checked 2026-12-19) |
| Website (200, optional) | `https://three.ws/grok` | The Grok landing page (`pages/grok.html`) with the connector card and task templates |
| What it does (600) | Block A below | `docs/mcp-studio.md` tool list, the live `tools/list` and the live catalog count |
| Where should it be listed? | Grok (coming soon), Grok Bot, Cursor: tick all three | The server speaks Streamable HTTP with OAuth 2.1, which all three clients connect |
| How to test it (600) | Block B below | Measured 2026-11-20, `docs/grok-bot.md#marketplace-review` |
| "I've tested it locally and in the app, and it works as expected." | Tick only after the owner's own Grok Bot run | The owner adds the connector in Grok Bot and runs the three prompts in Block B |
| Publisher Terms | https://cursor.com/marketplace-publisher-terms | Linked from the form ("By submitting, you agree to the Publisher Terms"); the owner reads them first |

**Blocker found 2026-12-19, fixed 2026-12-20 (`4210ffbcd4`, live): the signed-in Grok surface showed
crypto tools.** `/api/mcp-grok` adds the account's tools once a caller signs in
(`GROK_ACCOUNT_TOOLS` in `api/_mcp-studio/account-tools.js`). That list is now 16 agent, memory,
skill and avatar tools: every market, trader, token, launch and domain tool, `read_resource` and
`create_agent` (a new agent gets a wallet) stay on `/api/mcp`. The instructions, signed in and
anonymous, name no token, wallet or market tool, and wallet and chain fields are taken out of the
results. That meets the rules for xAI-facing material
([xai-grok-startups-plan.md](./xai-grok-startups-plan.md#rules-that-bind-every-route)), which keep
coins, prices, trading and wallets out of it. `tests/mcp-grok-no-crypto.test.js` fails if any of it
comes back. One leftover: `server-grok.json`, the official MCP Registry record, still describes
"read-only Solana market intel" and lists the `market-brief` prompt (see
[Audit 2026-12-19](#audit-2026-12-19)).

**Why the hosted URL and not a repo.** A reviewer can test a hosted OAuth server from Grok Bot
with nothing to install: add the URL, create a free account, ask. A repo only becomes the better
answer once orders 871 and 872 export a standalone plugin repository (a `.grok-plugin` or
`.cursor-plugin` at its root); at that point the same form can take the repo for the Cursor
listing, and the hosted URL stays the Grok Bot answer. The `?auth=oauth` form matters: the plain
URL serves anonymous callers and never starts sign-in, so a reviewer would see generation tools
answer "sign in required" with no way to sign in from Grok Bot.

**Block A: What it does** (578 characters)

```text
three.ws is a 3D studio for Grok Bot. Ask in plain words and it turns text or a photo into a textured 3D model (GLB), builds rigged, animation-ready avatars, auto-rigs a GLB you already have, refines a model by instruction, and searches more than 1,300 ready-made props (CC0), rigged characters and motion clips. Every result comes back with a browser viewer link, a downloadable GLB, a poster image and embed code. Free with a free three.ws account (OAuth sign-in); catalog search needs no account. Long generations return a job Grok Bot checks, so scheduled tasks never stall.
```

**Block B: How to test it** (577 characters)

```text
Add a custom connector: Remote HTTPS, https://three.ws/api/mcp-grok?auth=oauth, no headers, Client ID empty. At sign-in pick "Create one": any username, a 10+ character password, no email or card, usable at once. Approve. Then ask: 1) "Find a ready-made armchair on three.ws" (about 1 s, viewer link). 2) "Make a 3D model of a wooden treasure chest" (a job, about 3 to 4 min; Grok Bot checks it until the GLB link arrives). 3) "Show me the chest from the front and side" (about 15 s, two images). Full steps: three.ws/docs/grok-bot#marketplace-review. Support: support@three.ws
```

**Measured 2026-11-20** with `node scripts/grok-connector-review-check.mjs` against production (ALL PASS):
401 challenge 239 ms, protected-resource metadata 24 ms, authorization-server metadata 16 ms,
dynamic client registration 272 ms, PKCE authorize to the sign-in form 353 ms, forged code refused
(`invalid_grant`) 168 ms, initialize 279 ms, tools/list 109 ms (45 tools, none that spend),
`search_catalog` 584 ms, `forge_free` 194.8 s over 9 `check_job` polls. **Sign-in to first
generated model: 195.8 s.** `look_at_model` on that model: 14.9 s for two views.

**Rechecked 2026-12-19** with `node scripts/grok-connector-review-check.mjs --no-generate` and
no key, against production (steps 1 to 6 PASS, 7 to 10 SKIP for want of a key): 401 challenge 217
ms, protected-resource metadata 254 ms, authorization-server metadata 48 ms, dynamic client
registration 648 ms, PKCE authorize to the sign-in form 425 ms, forged code refused
(`invalid_grant`) 145 ms. The same six steps pass against `/api/mcp-studio`. The 45-tool count
and the generation timings above were not re-measured: they need a signed-in account.

**Before submitting.** Production must carry commit 4654a704e (sign-in carries a pending OAuth
consent through to sign-up, so a reviewer who creates an account lands back on the consent screen)
and the brand PNGs. Done: `/api/version` on 2026-12-19 reports `df0bb840e`, which contains
4654a704e, and the 1024 PNG is live. The blocker above is fixed. What remains is a full
`node scripts/grok-connector-review-check.mjs` run with the QA account.

**Templates.** xAI has no separate template submission form. A Grok Bot template is shared from the
Bot itself (Bot details, Share, Create a copy, Publish on the template card, Copy link), and
published Bots appear at `grok.com/marketplace` (`x.ai/bot/marketplace` redirects there). The four templates in
[docs/grok-bot.md#task-templates](../grok-bot.md#task-templates) are written so the owner can
create one Bot per template from that page, publish each, and paste the links into the
submission log.

### 1 and 2. Cursor Marketplace and cursor.directory

Both read a whole repository from its root, so the plugin goes out as the standalone mirror
`nirholas/three-ws-cursor-plugin` that [integrations/README.md](../../integrations/README.md)
already names. **Created 2026-11-28** at
<https://github.com/nirholas/three-ws-cursor-plugin> from the export of plugin 1.4.0 (commit
`da57cbb`, release `v1.4.0`), with a description, the `https://three.ws/docs/mcp` homepage and 20
topics (cursor, cursor-plugin, mcp, mcp-server, text-to-3d, glb, avatar, rigging and the rest).
To ship a later version, re-run the export below and push its commit to that repository's
`main`, then tag a release.

**State on 2026-12-28: the mirror carries plugin 2.1.0.** Its `main` is `6b1a9402` (2026-12-27), tagged `v2.1.0`: the plugin connects `https://three.ws/mcp/3d`, the whole 3D suite behind one free sign-in, and carries eight skills, 13 workflow commands and three rules. The newest GitHub release is still `v2.0.0`. Not yet submitted to cursor.com/marketplace/publish (owner). For a later version, bump `integrations/cursor/three-ws/.cursor-plugin/plugin.json` first (Cursor reviews every update). Because the export is one root commit, a refresh is: clone the mirror, replace its tracked files with the new export's (not its `.git`), commit, tag the new version and push.

The export was dry-run on 2026-11-14 from `threews/main`: the tree holds
`.cursor-plugin/plugin.json`, `mcp.json`, `README.md`, `LICENSE`, `assets/logo.png` and four
skills; the logo path resolves; `mcp.json` declares no `${VAR}`; no file names another coin.

Re-run on 2026-11-20 with `scripts/export-plugin-repo.mjs` (plugin 1.3.0): it validates the
plugin against Cursor's reference first, then writes one commit holding 20 files, adding
`REVIEWING.md`, the three commands, both rules, two listing screenshots and a `CHANGELOG.md` built
from git history. Two exports of the same source commit are byte-identical. Point Cursor's reviewers at
[REVIEWING.md](../../integrations/cursor/three-ws/REVIEWING.md), the five-minute test plan with
measured timings and the data-handling notes.

The first publish (2026-11-28) used this; the repository now exists, so do not run `gh repo create`
again:

```bash
OUT=$(mktemp -d)
npm run grok:cursor-plugin-export -- --out "$OUT"
gh repo create nirholas/three-ws-cursor-plugin --public \
  --description "three.ws 3D Studio for Cursor and Grok Bot: free text or photo to 3D models and rigged avatars over MCP" \
  --homepage https://three.ws/docs --source "$OUT" --push
```

Then:

| Form | Value |
|---|---|
| cursor.com/marketplace/publish, repository | `https://github.com/nirholas/three-ws-cursor-plugin` |
| cursor.directory/plugins/new, GitHub link | `https://github.com/nirholas/three-ws-cursor-plugin` |

Questions from Cursor's marketplace team go to marketplace-publishing@cursor.com (per their
forum). The form is tied to the signed-in Cursor account, not a company.

### 3. xai-org/plugin-marketplace

The entry points at a standalone export of [integrations/grok/three-ws](../../integrations/grok/three-ws/README.md),
not at the monorepo: CONTRIBUTING.md questions personal-account sources for branded plugins, so the
proposed source is a `three-ws` GitHub organization repo, `three-ws/three-ws-grok`. Both names
were still free on 2026-12-19 (`gh api orgs/three-ws`, `gh api users/three-ws` and
`gh repo view three-ws/three-ws-grok` all answer Not Found). Creating them is the first owner step.

`scripts/export-plugin-repo.mjs` writes the plugin at the repository root with `LICENSE`, the
README (links outside the folder rewritten to github.com/nirholas/three.ws), a `CHANGELOG.md` built
from the folder's git history, runs `grok plugin validate`, and makes one commit authored by
three.ws and dated by the last source commit, so two exports of the same source commit have the same
SHA. Exported on 2026-11-20 from main at plugin 1.2.0, twice:
`179da58ef0ed3eceae141b77292e683a2224b3da` both times.

Re-exported on 2026-11-27 after the plugin's README changed (still plugin 1.2.0, last source commit
`93d0b71ba`), twice: `7e87201de71971e07e17bfe76219b2592da42c1c` both times, and `grok plugin validate` from
Grok Build 1.0.92 answered "Plugin manifest is valid." The same three marketplace commands were run again
that day against the catalog at `ed02ed2` (36 plugins, none of them 3D) with the same three results
and the same 13 and 66 line diff.

Re-exported on 2026-12-19 after `a6de3742e` and `0995952ee` moved the embed skill's `agent-3d` pin
from 1.5.2 (now 404) to 1.5.3 (still plugin 1.2.0, last source commit `a6de3742e`), twice:
`754df81288a531daba13d1445914501ad001e9b9` both times. That SHA is the one in the entry and the
pull request text below; `7e87201d` would ship the broken 1.5.2 pin. Grok Build was not installed
on the audit machine, so `grok plugin validate` was not rerun; the exporter's own manifest check
passed ("validate: three-ws 1.2.0 OK (23 files)").

**That SHA is out of date since 2026-12-20.** `68dccda197` corrected the plugin's catalog and account
claims and `553b9e9f54` updated its anatomy skill, so `754df812` would ship the old copy. Run the
export again right before publishing and use the SHA it prints in the entry, the check and the pull
request text below. The plugin is now version 2.1.0. It connects the whole 3D suite at
`https://three.ws/mcp/3d` (it connected the studio server through 1.2.0) and carries ten skills, and
the entry and pull request text below describe 2.1.0.

On a fresh clone of the marketplace (at `8685721`, 2026-12-19, 37 plugins) with the entry below
appended and git's `insteadOf` pointing the proposed URL at the local 2026-12-19 export (the scripts
themselves unmodified):

```text
$ python3 scripts/validate-catalog.py
Catalog OK (.grok-plugin/marketplace.json)
$ python3 scripts/generate-plugin-index.py
Wrote .grok-plugin/plugin-index.json
$ python3 scripts/generate-plugin-index.py --check
Plugin index OK (.grok-plugin/plugin-index.json)
 .grok-plugin/marketplace.json  | 13 +++++++++
 .grok-plugin/plugin-index.json | 66 ++++++++++++++++++++++++++++++++++++++++++
```

The generated `three-ws` record (2026-12-19, sha `754df812`): version 1.2.0, agent
`3d-art-director`, commands `embed`, `make-3d`, `rig`, `three-ws-init`, `three-ws-tour`, MCP
server `three-ws` (http), skills `anatomy`, `create-3d-avatar`, `embed-three-ws-avatar`,
`find-3d-assets`, `generate-3d-model`, `rig-a-model`. On 2026-11-20, Grok Build 1.0.45 built from source then added that marketplace and ran
`grok plugin install three-ws --trust` in 0.84 s, recording commit `179da58e…` from
`https://github.com/three-ws/three-ws-grok.git`; `grok inspect` lists the five commands, the six
skills, `three-ws:3d-art-director` and the `three-ws` server with source `plugin: three-ws`.

Append to the `plugins` array in `.grok-plugin/marketplace.json`, matching the file's existing
two-space style:

```json
{
  "name": "three-ws",
  "description": "The whole three.ws 3D suite: text or a photo to a textured 3D model (GLB), a rigged avatar, a CAD part or a scene; retexture, remesh, rig and animate it; render, validate and print-check it; export to AR or OpenUSD; embed it on a site; and search more than 1,300 ready-made props (CC0), rigged characters and motion clips. Needs a free three.ws account; Grok Build signs you in on first connect.",
  "category": "media",
  "source": {
    "source": "url",
    "url": "https://github.com/three-ws/three-ws-grok.git",
    "sha": "754df81288a531daba13d1445914501ad001e9b9"
  },
  "homepage": "https://three.ws/grok",
  "keywords": ["three.ws", "three-ws", "threews", "three.ws 3d", "three.ws avatar"],
  "domains": ["three.ws"]
}
```

Publish and pin (owner steps, in order):

```bash
OUT=$(mktemp -d)/three-ws-grok
node scripts/export-plugin-repo.mjs --src integrations/grok/three-ws --out "$OUT" --grok-bin "$(command -v grok)"
git -C "$OUT" rev-parse HEAD     # put this SHA in the entry and the PR text (754df812... is out of date)
gh repo create three-ws/three-ws-grok --public \
  --description "three.ws for Grok Build: text or photo to 3D models and rigged avatars, CC0 asset search, embed code" \
  --homepage https://three.ws/grok --source "$OUT" --push
git ls-remote https://github.com/three-ws/three-ws-grok.git HEAD   # must print the same SHA
```

`integrations/grok/three-ws` has changed since `a6de3742e` (2026-12-19), so the export prints a new
SHA: put that SHA in the entry and the PR text. The plugin copy listed in
[Audit 2026-12-19](#audit-2026-12-19) is fixed. Then fork the marketplace, append the entry, run
`python3 scripts/generate-plugin-index.py`, `python3 scripts/validate-catalog.py` and
`python3 scripts/generate-plugin-index.py --check`, commit both files and open the PR. A later
plugin change reaches Grok Build users only after a new export is pushed and the pin is bumped in a
follow-up PR.

PR title: `Add three.ws (the three.ws 3D suite: generate, edit, rig, animate, render and export 3D models)`

```markdown
## What this PR does

- Plugin name: three-ws
- Type: remote source
- Source URL + pinned SHA: https://github.com/three-ws/three-ws-grok.git @ <the SHA your export printed>
- Homepage: https://three.ws/grok

Adds the whole three.ws 3D suite to Grok Build: text or a photo to a textured GLB, a rigged
avatar, a parametric CAD part or an interactive scene; retexturing, remeshing, segmentation,
rigging and animation; render checks so Grok can see what it made, glTF validation and 3D-print
checks; AR and OpenUSD export; a searchable catalog of CC0 props, rigged characters and motion
clips; and embed code. One hosted MCP server, five commands (`/make-3d`, `/rig`, `/embed`,
`/three-ws-init`, `/three-ws-tour`), one agent (`three-ws:3d-art-director`, limited to the
three-ws server and to two iterations) and ten skills. The server's tool list is read at connect
time, so tools three.ws adds to the suite later reach users without a change to this entry.

## Ownership

- [x] I own this plugin or have the right to distribute it.
- [x] The `source` repo is published under our official org (or I've explained why not below).

## Checklist

- [x] Added exactly one entry in `.grok-plugin/marketplace.json` (valid JSON, kebab-case `name`).
- [x] Remote source pins a full 40-char lowercase commit `sha`, and that commit is public + reachable.
- [x] Regenerated `.grok-plugin/plugin-index.json`.
- [x] `python3 scripts/validate-catalog.py` passes locally.
- [x] `python3 scripts/generate-plugin-index.py --check` passes locally.
- [x] `homepage` + clear `description` set; the plugin folder has `README.md` + `.grok-plugin/plugin.json`.
- [x] License is stated (Apache-2.0).

## Security

- [x] No `curl | bash`, remote-code download/exec, or `postinstall` RCE.
- [x] No reading/exfiltration of secrets, tokens, `.env`, or env vars.
- [x] Hooks and MCP scope are least-privilege: no hooks at all, one HTTP MCP server.
- Network endpoints: `https://three.ws/mcp/3d` (the MCP server), the OAuth 2.1
  endpoints it advertises (`/oauth/authorize`, `/api/oauth/token`, `/api/oauth/register` on
  three.ws), and the `https://three.ws` links its tools return (GLB downloads, viewer, pose
  studio). Nothing else.
- Credentials: every tool needs a free three.ws account: Grok Build runs the OAuth sign-in from
  `/mcps` and keeps the token, or the
  user adds their own API key with `grok mcp add` (documented in the README). The plugin configures
  no headers and reads no environment variables or files. No tool on the server moves money.

## Notes for reviewers

The plugin is developed in github.com/nirholas/three.ws (the canonical three.ws source, linked from
three.ws itself) under integrations/grok/three-ws and exported to this repository with one
deterministic commit per release; CHANGELOG.md links every change back to its source commit.
three.ws is a member of xAI's Grok for Startups program.
```

`tests/grok-plugin.test.js` pins the plugin layout and keeps the skills byte-identical to
`.agents/skills`, `tests/grok-build-plugin-copy.test.js` fails on a claim that making, rigging or
rendering a model needs no account and on a "thousands of CC0" claim, and `tests/grok-build-plugin-tools.test.js` lists the live server's tools and fails on any
spend-capable one (its signed-in case needs `THREE_WS_API_KEY` and skips without it).

### 4. grokbot.tools

| Form field | Value |
|---|---|
| Name | three.ws |
| MCP URL | `https://three.ws/api/mcp-grok` |
| Docs URL | `https://three.ws/docs/grok-bot` |
| Category | Design |
| Logo | upload `public/three-ws-mcp-icon.svg` (SVG, 1.3 KB; the form takes PNG, JPG, WebP or SVG up to 512 KB) |
| Contact email | the owner's listings address (entered by the owner at submit time) |
| Featuring checkbox | unchecked |

### 5. punkpeye/awesome-remote-mcp-servers

In `README.md`, section "Art & Design", insert after the three `Tesla Wrap Design` lines and before
`Unraster` (case-insensitive alphabetical; checked at `c8e5693`, 2026-12-19). The lock marker is
the list's required "no authentication" marker, kept verbatim because their CI compares it with
what the endpoint does (an anonymous `initialize` that returns a result reads as 🔓, which is what
`/api/mcp-grok` answers):

```markdown
- [three.ws](https://three.ws/grok) `https://three.ws/api/mcp-grok`
  [![three.ws MCP connector](https://glama.ai/mcp/connectors/io.github.nirholas/threews-grok/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.nirholas/threews-grok)
  🔓 - Text or photo to textured 3D models and rigged avatars, auto-rigging and 3D asset search. Free account to generate.
```

The description is 115 characters. The old one ended "No account needed.", which is false
for everything but search. The badge URL returns `image/svg+xml` 200 and the endpoint answers
`initialize` with 200.

**Backlink added, waiting for a deploy.** `/grok` carries a static link to the `threews-grok` Glama
page (Examples and docs) since 2026-12-28. Their CONTRIBUTING now says: "We only merge PRs that show your website
links back to your Glama connector listing. Put the URL of the page with the link in the PR
description. A GitHub README or the Glama page itself doesn't count." The other three.ws pages (home,
enterprise, desktop, press) link only to `glama.ai/mcp/connectors/io.github.nirholas/three.ws`, the
core server. Once `https://three.ws/grok` serves the new link, put that URL in the PR's
**Backlink** field. The opening account must also star the repository. PR title:
`Add three.ws (Art & Design)`. The 2026-11-14 note that a 🤖🤖🤖 title suffix buys a fast track is
not in their CONTRIBUTING or PR template, and none of the last 15 merged PRs used it, so it is
dropped.

### 6. jaw9c/awesome-remote-mcp-servers

In `README.md`, insert between the `ThoughtSpot` and `tl;dv` rows (still adjacent at `1be9167`,
2026-12-16). The table gained a sixth column, an "Add to Claude" badge whose `connectorName` and
`connectorUrl` are percent-encoded. The listed URL is the OAuth one, because a client only signs
in when the server answers 401, and the plain URL never does:

```markdown
| three.ws | Design | `https://three.ws/api/mcp-grok?auth=oauth` | OAuth2.1 | [three.ws](https://three.ws) | [![Add to Claude](https://img.shields.io/badge/Add_to-Claude-D97757?logo=claude&logoColor=white)](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=three.ws&connectorUrl=https%3A%2F%2Fthree.ws%2Fapi%2Fmcp-grok%3Fauth%3Doauth) |
```

PR title: `Add three.ws remote MCP server (Design)`. Body:

```markdown
Adds three.ws, a hosted 3D studio over Streamable HTTP: text or a photo to a textured GLB or a
rigged avatar, auto-rigging, CC0 3D asset search and render checks.

- Endpoint: OAuth 2.1 at https://three.ws/api/mcp-grok?auth=oauth (free account, dynamic client
  registration); https://three.ws/api/mcp-grok answers anonymous callers with catalog and docs
  search only
- Maintainer: three.ws runs the server itself; source at https://github.com/nirholas/three.ws
- Docs: https://three.ws/docs/grok-bot and https://three.ws/docs/mcp
- Also in the official MCP Registry as io.github.nirholas/threews-grok
- Example: "Find a ready-made chair in the three.ws catalog and give me its viewer link."
```

### 7. majiayu000/awesome-grok-bot

Their CONTRIBUTING now asks for "Same URL and one sentence in both READMEs", a hyphen rather than
an em dash, and no colon in the Chinese text outside URLs or code. Section "Skill packs and
playbooks" / its counterpart in `README.zh-CN.md`: append each line directly after the
`deed-page-skill` line, which is the last line of the section in both files (checked at
`5cfc975`, 2026-12-19; the section is not alphabetical).

`README.md`:

```markdown
- [three.ws](https://github.com/nirholas/three.ws/tree/main/integrations/grok/three-ws) - `.grok-plugin` and remote MCP so a Bot can turn text or a photo into a 3D model or rigged avatar and search a 3D asset catalog. Free account to generate.
```

`README.zh-CN.md`:

```markdown
- [three.ws](https://github.com/nirholas/three.ws/tree/main/integrations/grok/three-ws) - `.grok-plugin` 加远程 MCP，Bot 能把文字或照片变成 3D 模型或带骨骼的虚拟形象，也能搜索 3D 素材库。生成需要免费账号。
```

The old line opened with "Official" and ended "no account needed", which is false for making a
model. With both lines applied to a fresh clone, their `node scripts/lint.mjs` printed
`OK 8803 entries` and `node scripts/build-pages-index.mjs --check` printed
`Checked generated catalog outputs (8803 entries)`. PR title: `Add three.ws`.

### 8. mcpservers.org

| Form field | Value |
|---|---|
| Server Name | three.ws |
| Category | Design |
| Short Description | Free 3D studio for Grok: turn text or a photo into a textured 3D model or a rigged avatar, auto-rig a GLB, search more than 1,300 ready-made 3D assets, get viewer links back. Free account (OAuth sign-in) to generate; catalog search needs none. Never spends. |
| Repository, Website or Documentation | https://three.ws/docs/grok-bot |
| Official MCP Registry Name | io.github.nirholas/threews-grok |
| Supports remote connections | checked |
| Contact Email | the owner's listings address |
| Submission plan | Free |

### 9. ZeroPointRepo/awesome-grok-bot

Section "Grok Bot plugins and MCP servers", sorted by name: after `tesla-fleet-mcp`, before
`yourai-context-plugin`. Their format separates name and description with an em dash, which this
repo's writing rules keep out of our files, so the line below uses a hyphen: replace it with the
list's em dash when pasting.

```markdown
- [three.ws](https://github.com/nirholas/three.ws/tree/main/integrations/grok/three-ws) by [nirholas](https://github.com/nirholas) - remote MCP for Grok Bot: text or photo to 3D models and rigged avatars, auto-rigging, 3D asset search, free account. **[production]**
```

The description is 116 characters (it used to end "no account", which is false for making
a model). Still adjacent on 2026-12-19: `tesla-fleet-mcp` then `yourai-context-plugin` (their last
commit is still `fa6ef78`, 2026-10-04). PR title: `Add three.ws to Grok Bot plugins and MCP servers`. Body: connector
URL `https://three.ws/api/mcp-grok`, the ask "Ask Grok Bot: find a ready-made chair in the three.ws
catalog and give me its viewer link", and https://three.ws/docs/grok-bot.

## Owner approval

One yes or no per row: (0) done, submitted 2026-12-22 and in review, (1+2) `nirholas/three-ws-cursor-plugin` is at plugin 2.1.0 (tag
`v2.1.0`): submit it to the Cursor Marketplace and cursor.directory, (3) create the `three-ws` org and `three-ws/three-ws-grok`, push
the export and open the xAI plugin marketplace PR, (4) grokbot.tools form, (5) deploy
the Glama backlink on `/grok`, star the repo, then the punkpeye remote list PR, (6) jaw9c
remote list PR, (7) majiayu000 awesome-grok-bot PR, (8) mcpservers.org free form,
(9) ZeroPointRepo awesome-grok-bot PR.

## Audit 2026-12-19

Checked against each venue, the code at `7c0943c28` and production at `df0bb840e`, with an
anonymous client and no xAI key. Text fixed in this file: the catalog size ("thousands of CC0"
became "more than 1,300", since the live total is 1,306 and the characters are Mixamo-licensed),
three "no account needed" claims (rows 5, 7, 9), "Official" (row 7), "no 3D plugin in the
catalog" (row 3; `unity` is listed now), the xAI form's new URL, labels and order, the stale plugin
SHA, the rendering-needs-no-account claim in the PR text, and every count and requirement in the
directory table.

Plugin and server copy that was wrong on 2026-12-19. The first three were fixed on 2026-12-20
(`68dccda197`, `4210ffbcd4`, `15e44a2610`); the last is still open:

- **Fixed.** `look_at_model` (render) needs a signed-in account since `9dc07c3da` (`CREATOR_ACTIONS` in
  `api/_mcp-studio/dispatch.js`), but these said rendering is free with no account:
  `integrations/grok/three-ws/README.md` (the "Free with no account for search, rendering and embed
  code" row), the `note` in `integrations/grok/three-ws/.mcp.json`, and
  `integrations/grok/three-ws/commands/embed.md` ("Embedding needs no account", while the command
  renders the model first). `tests/grok-build-plugin-copy.test.js` now treats both as account
  tools.
- **Fixed.** "thousands of CC0 props, characters and motion clips" in
  `integrations/grok/three-ws/.grok-plugin/plugin.json`, the `find-3d-assets` skill, and the
  studio's `CATALOG_INSTRUCTIONS` (`api/_mcp-studio/dispatch.js`): the catalog holds 1,306 items
  and the characters are not CC0.
- **Fixed.** `integrations/cursor/three-ws/README.md`'s "What the agent gets" table lacked four live tools
  (`critique_model`, `list_workflows`, `run_workflow`, `workflow_run_status`), which the signed-in
  case of `tests/cursor-plugin-tool-surface.test.js` checks; it skips without
  `THREE_WS_API_KEY`.
- **Open.** The official MCP Registry record `io.github.nirholas/threews-grok` (and the Glama page built
  from it) describes the server as "signed in: your agents and read-only Solana market intel".
  The server no longer has those tools (`4210ffbcd4`), so `server-grok.json` is now false as well as
  off-message: fix it and republish the record. Not xAI-facing, but it is the registry name the mcpservers.org form cites.

## Submission log

Record each submission's URL here after it is made, then retire order 929.

| # | Submitted | URL | Outcome |
|---|---|---|---|
| 0 | 2026-12-22 | https://grok.com/marketplace/submit-a-plugin (form, no listing URL until approved) | In review. Hosted URL `https://three.ws/api/mcp-grok?auth=oauth`, listed in Grok, Grok Bot and Cursor; xAI replies by email to the owner. Add the listing link here when approved, then the 873 post in [xai-comarketing-kit.md](./xai-comarketing-kit.md) can go out. |
| 0 (2.0.0) | not yet | Same listing, update to `https://three.ws/mcp/3d` with Blocks A2 and B2 | Prepared 2026-12-27. Send after the checklist below passes; record xAI's answer here. |
| 6 | 2026-12-22 | https://github.com/jaw9c/awesome-remote-mcp-servers/pull/4781 | Open. Body adds a support line (their CONTRIBUTING asks for support channels). An earlier PR, #969 (2026-09-30), was closed by our own account before review. |
| 9 | 2026-12-22 | https://github.com/ZeroPointRepo/awesome-grok-bot/pull/80 | Open. Line uses the list's em dash, as their CONTRIBUTING format requires. |

### 2.0.0 publish checklist

For the owner, in order. Each step says what proves it is done.

1. **Land the release branch on `main`.** Done 2026-12-28 (`17bc2f0235`). The Claude Code marketplace and the plugin mirrors read
   `github.com/nirholas/three.ws` `main`. Done when `main` carries
   `marketplace/plugins/three-ws-3d/.claude-plugin/plugin.json` at `2.0.0`.
2. **Deploy.** Block B sends reviewers to `three.ws/docs/grok-bot#marketplace-review`, which must
   show the `/mcp/3d` steps. `/mcp/3d` itself is already live, but its tool descriptions on
   production (`263bdac1d`) still mention a per-clip price, on-chain agents and minting, and its
   calls still draw on a credit plan when the account holds one. Both are fixed in the same change
   as this line, so update the listing only after that change is deployed. Done when `/api/version` reports a commit that contains this
   release.
3. **Signed-in check.** `node scripts/grok-connector-review-check.mjs --server /mcp/3d` with
   `THREE_WS_API_KEY` set, or with the QA login in `.env`. Done when steps 7 to 10 print PASS
   (signed-in `tools/list` with nothing that spends, a catalog hit, a finished `forge_free` GLB).
   Steps 1 to 6 already pass with no key (2026-12-28).
4. **Your own Grok Bot run.** Add a custom connector: Remote HTTPS, `https://three.ws/mcp/3d`, no
   headers, Client ID empty. Sign in, approve, and ask the three things in Block B2. Only then tick
   "I've tested it locally and in the app".
5. **Update the listing.** Change the three fields in the 2.0.0 table at the top of section 0
   (server URL, Block A2, Block B2) and nothing else. The form at
   `https://grok.com/marketplace/submit-a-plugin` has no edit mode we have seen: if the listing
   page or xAI's review email offers a way to edit, use it; otherwise answer xAI's review email
   with the three new values, or resubmit the form with every other field as first submitted.
6. **Record it.** Fill in row "0 (2.0.0)" of the submission log with the date and xAI's answer.
7. **Leave the old URL alone.** `/api/mcp-grok?auth=oauth` stays live for connectors added before
   2.0.0; do not remove or redirect it while the listing moves.
