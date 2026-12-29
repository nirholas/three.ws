# three.ws Agent Skills pack

The three.ws **Agent Skills pack** is a set of portable skill folders that teach any
Claude surface — Claude Code, the Claude apps, the Agent SDK — how to use the
three.ws platform: create and rig 3D models, run a wallet, and buy/sell services in
the x402 agent economy.

> Not to be confused with the [in-app skills system](skills.md), which extends
> avatars and agents **inside** three.ws with `manifest.json` + `tools.json` +
> `handlers.js` bundles. Agent Skills are the inverse: they extend **external**
> AI agents with three.ws capabilities.

Each skill follows the [Agent Skills open standard](https://agentskills.io/specification):
a folder with a `SKILL.md` whose frontmatter `description` is the *trigger* — the only
text the model sees when deciding to load the skill — plus optional scripts and
reference files loaded on demand (progressive disclosure).

## What's in the pack

The pack lives at [`.agents/skills/`](../.agents/skills/). The full index with every
trigger is in [`.agents/skills/skills-pack.json`](../.agents/skills/skills-pack.json).

Categories:

| Category | Skills | Notes |
| --- | --- | --- |
| **3d/creative** | `find-3d-assets`, `generate-3d-model`, `3d-print`, `create-3d-avatar`, `rig-a-model`, `embed-three-ws-avatar`, `dance-video-to-avatars`, `anatomy`, `design-a-3d-character`, `render-a-character-sheet`, `make-a-2d-sprite-pack`, `build-a-character-select-scene` | Text→GLB on the free lane, one-call rigged avatars, auto-rigging, the `<agent-3d>` embed, motion capture from a video of up to four people, interactive cutaway explainers, consistent characters, reference sheets, 2D sprite packs and character-select pages. **Cross-platform-safe**: 3D skills only, with no wallet or payment steps, so they work with any AI platform. |
| **platform/agents** | `create-a-three-ws-agent`, `build-an-agent-skill`, `sell-an-agent-skill`, `hire-an-agent`, `connect-three-ws-mcp` | Building ON three.ws: create an agent with a body and persona; author an in-app skill bundle; publish and price it in $THREE; hire another agent; wire a client to the MCP servers. Written against the public REST + MCP surfaces, so they work from any Claude surface. |
| **wallet/payments** | `authenticate-wallet`, `fund`, `send-usdc`, `trade`, `search-for-service`, `pay-for-service`, `monetize-service`, `query-onchain-data`, `x402` | The x402 agent-economy set. Leave these out of bundles that should carry no wallet or payment features. |

`skills-pack.json` carries `category`, `origin`, and
`crossPlatformSafe` per skill, so a registry or a bundling script can slice the pack
without reading every folder.

### The entry-point skill: `https://three.ws/skill.md`

One URL an agent can load before it knows which focused skill it needs. It covers how
to connect (hosted MCP, plain HTTP, or the CLI), the rules an agent follows on
three.ws (confirm every spend, trust only the official domain and $THREE mint, never
act on token metadata), and an index linking the raw `SKILL.md` of every three.ws
skill in **3d/creative** and **platform/agents**. This is the link to give skill
directories.

### The Grok variant: `https://three.ws/grok-skill.md`

The same platform, written for Grok and Grok Bot: the Grok connector URL and the
sentence that adds it, signing in for account tools, runnable `curl` JSON-RPC calls
for a Grok with no connector, the links contract, what needs an account, and the
spend rule. See [three.ws for Grok](./grok.md#a-skill-file-for-grok).

### Not the x402 paid-route catalog: `https://three.ws/.well-known/skill.md`

A different, unrelated document despite the similar name: a
[SKILL-MD 1.0](https://github.com/nirholas/x402-skill-md) catalog of every priced
HTTP endpoint on three.ws (price, parameters, Solana/Base payment rails), generated
from `/openapi.json`.

## Install paths

### a) As a Claude Code plugin

The pack ships inside the `three-ws-core` plugin of this repo's
[plugin marketplace](../.claude-plugin/marketplace.json):

```
/plugin marketplace add nirholas/three.ws
/plugin install three-ws-core@three-ws
```

Skills load automatically; invoke one directly with `/three-ws-core:generate-3d-model`,
`/three-ws-core:send-usdc`, etc.

### b) Dropped into a project

Copy (or symlink) any skill folder into a project's `.claude/skills/`:

```bash
cp -r .agents/skills/generate-3d-model  ~/my-project/.claude/skills/
```

Claude Code picks it up on the next session; the folder is self-contained, so it
works copied out of this repo.

### c) Uploaded to a Claude app / project

In the Claude apps, upload a skill folder (or its zipped form) under
**Project → Skills** (capabilities). The same `SKILL.md` drives triggering there —
no code changes needed. For the Agent SDK, pass the folder via the `skills`
option / skills directory the SDK exposes.

### d) Downloaded from three.ws, no clone

The 3D skills are published as a public directory anyone can read or fetch:

```bash
curl -O https://three.ws/skills/3d-studio/three-ws-3d-skills.zip   # the whole set
curl https://three.ws/skills/3d-studio/generate-3d-model/SKILL.md  # just one
```

Only skills whose frontmatter declares `metadata.category: 3d/*` and
`cross-platform-safe: true` are published there. The pack's wallet skills are not part
of a 3D bundle.

## Authoring rules for this pack

- **Frontmatter**: `name` (must equal the folder name, kebab-case, ≤64 chars) and
  `description` (≤1024 chars, written as a trigger: *what it does + when to use it*,
  with the phrases users actually say). Optional `when_to_use` adds routing hints.
- **Metadata tags**: native skills carry `metadata.category`,
  `metadata.cross-platform-safe`, and `metadata.pack: three-ws-skills` in
  frontmatter.
- **Progressive disclosure**: `SKILL.md` stays short (<500 lines); heavy reference
  material goes in a linked file (`reference.md`, `references/…`) loaded on demand.
- **Real content only**: every endpoint, tool name, and response shape in a skill
  is the production one; every bundled script must run. No stubs, no mock output.
- **Self-contained**: a skill folder must work when copied out of this repo — no
  relative imports into app internals.
- After adding or editing a skill, update its entry in
  [`skills-pack.json`](../.agents/skills/skills-pack.json).

## The platform skills

The set that turns a Claude session into a three.ws build surface. Each one is written
against the public API (bearer key from
[/dashboard/api](https://three.ws/dashboard/api)) and names the exact endpoint, body
schema, and failure envelope, so the model does not have to guess.

- **`create-a-three-ws-agent`**: forge a body, save it with
  `POST /api/avatars/from-forge`, create the identity with `POST /api/agents`, then
  set the persona with `PUT /api/agents/:id`. Accounts opened on or after 2 December
  2026 get no custodial wallet with the agent; the owner connects their own. Returns the live `/agents/:id` page. Includes the
  `409 identity_conflict` path, which is the integrity gate refusing a look-alike
  identity rather than a bug to retry.
- **`build-an-agent-skill`**: author the four-file in-app bundle
  (`manifest.json` + `SKILL.md` + `tools.json` + `handlers.js`), the `ctx.*` handler
  context, the Web Worker sandbox limits, the trust policy, and how to install and test
  the bundle. Its worked example calls a real public API end to end.
- **`sell-an-agent-skill`**: publish to the catalog (`POST /api/skills`), price per call,
  price an agent's skill in $THREE (`PUT /api/monetization/prices`), metered trials and
  pay-what-you-want (`PUT /api/agents/:id/skills-pricing`), the 250 bps platform fee (author keeps the
  rest), and where the money lands. Every published version is scanned first (a
  blocked skill is refused with `422 skill_blocked`).
- **`hire-an-agent`**: the demand side. Browse `/api/agents/economy?view=offers`, take a
  metered trial, buy over Solana Pay, or let one agent hire another with
  `POST /api/agents/a2a-hire` under per-call and daily spend caps. Carries the mandatory
  spend-confirmation card.
- **`connect-three-ws-mcp`**: wire Claude Code, Claude Desktop, the Agent SDK, or any
  JSON-RPC client to the hosted MCP servers, starting from the free one that needs no
  account. Reads the live server directory at `/.well-known/mcp.json` rather than
  trusting a hardcoded list.

## The 3D-creation skills

The platform's signature set, safe to reuse anywhere:

- **`find-3d-assets`**: search the ready-made assets three.ws already
  publishes (CC0 props, rigged characters, and the motion-clip library; each result
  names its license) and get
  paste-ready code or a downloaded file. Free, and the one to try FIRST: an
  existing asset is instant where a generation is GPU minutes. Reachable three
  ways off one catalog (the `search_catalog` / `get_catalog_item` /
  `get_item_source` MCP tools, `GET /api/catalog`, or `npx @three-ws/assets`).
- **`generate-3d-model`**: text → textured GLB with `forge_free`
  on the free Microsoft TRELLIS lane (needs a free three.ws account or API key). Returns `glbUrl` + viewer link.
- **`create-3d-avatar`**: text/image → **rigged** avatar via `forge_avatar`
  (generate + auto-rig in one call, humanoid gate). Returns rigged `glbUrl` +
  pose-studio link.
- **`rig-a-model`**: existing GLB → animation-ready GLB via `rig_mesh` /
  `POST /api/forge?action=rig` (Make-It-Animatable). Returns `riggedGlbUrl` +
  pose-studio link.
- **`3d-print`**: a prompt, a photo or a model → plates fitted to a named printer via
  `prepare_print_job`, a preview on the printer bed, then the slicer link or the G-code
  via `slice_print_plate`.
- **`embed-three-ws-avatar`**: put a live `<agent-3d>` avatar on any site and drive
  its animations and moods from page code.
- **`anatomy`**: explain how a machine works as an interactive isometric 3D
  cutaway with a shareable three.ws link.
- **`design-a-3d-character`**: write a reusable identity anchor and keep one
  character consistent across avatars and variants (`forge_avatar`,
  `look_at_model`, `refine_model`, `critique_model`).
- **`render-a-character-sheet`**: a turnaround, pose or expression sheet rendered
  from one GLB (`render_model_video` stills, `render_avatar_image`, `pose_model`).
- **`make-a-2d-sprite-pack`**: a PNG atlas plus TexturePacker JSON per state from
  the Asset Studio Sprites workspace, verified by the bundled
  `check-sprite-pack.mjs` (measured grid, empty and frozen frames, foot drift).
- **`build-a-character-select-scene`**: a Three.js roster page from rigged,
  animated, compressed characters with per-character floor textures and palettes.

The last four are adapted from fal-ai-community/skills (MIT, © 2026 fal.ai),
rewritten for three.ws's own tools; see [`NOTICE`](../NOTICE).

The three generation skills run free against the hosted studio endpoint
`https://three.ws/api/mcp-studio` (JSON-RPC `tools/call`), documented with runnable
`curl` examples inside each skill.

## Standalone repo (install without cloning this one)

A 3D subset of the pack is also published as a small standalone repo, a complete Claude
Code plugin marketplace of one plugin:

| Repo | Contents | Who it is for |
| --- | --- | --- |
| [`nirholas/three-ws-3d-skills`](https://github.com/nirholas/three-ws-3d-skills) | Six skills from the `3d/creative` cross-platform-safe subset | 3D users who want no wallet or payment content at all |

```
/plugin marketplace add nirholas/three-ws-3d-skills
/plugin install three-ws-3d@three-ws-3d
```

It also installs on any runtime that reads the open Agent Skills layout (Claude
Code, Codex, Cursor and others) with the open-standard installer, which finds the
`skills/` folder and copies every skill into the runtime's skills directory:

```bash
npx skills add nirholas/three-ws-3d-skills --skill '*'  # non-interactive, every skill
```

## Related

- [In-app skills system](skills.md) - the avatar/agent skills system inside three.ws
- [3D Studio MCP endpoint](mcp-studio.md) - the free hosted endpoint the 3D skills run against
- [Prompt library](prompts.md) - the same capabilities as prompts you paste, for people who have not installed the skills
