# Plugin and marketplace formats: research for `three-ws-3d-toolkit`

Researched on **2026-12-18**. This was read-only research: nothing was forked, submitted, or posted.

This file is the single source for building every manifest in this repo. Every field name, path and rule below comes from the source named next to it. Where a source is silent or two sources disagree, this file says so.

## 0. Sources read, with exact revisions

| Source | Revision read | Commit date |
|---|---|---|
| `github.com/xai-org/plugin-marketplace` | `d662382e4e5380df641788ddddf2b29cba76e543` | 2026-12-18 08:22 -0800 |
| `github.com/xai-org/grok-build` (Grok CLI source and user guide) | `2bdd1d6a6369de0e8c68132ea4539e9abd9e14a8` (`SOURCE_REV` monorepo `559751fdcec02d413e4c57c8832ab275e4f44980`) | 2026-09-29 (**about 3 months old**; the live CLI may differ) |
| `github.com/cursor/plugins` | `6ddd43568b1b1629fa4a51a7e834324e8fae88eb` | 2026-12-17 22:32 -0800 |
| `github.com/cursor/plugin-template` | `46216072ac5750f782f95bb325b4d12b7c3ae9c9` | 2026-04-24 |
| `github.com/cursor/community-plugins` (source of grok-build.directory and grok-bot.directory) | `3fc94aabe4ff641fa1a76768f7f283cc65455bdb` | 2026-12-17 10:30 -0800 |
| Example plugins at the SHAs the xAI catalog pins: figma `32148902…`, supabase `016bf5b3…`, chrome-devtools `9d880796…`, unity `c944ec9e…`, modern-web-guidance `f86bda73…`, stripe/ai `c7a05801…`, exa `879fae0c…` | as pinned | — |
| `docs.grok.com/build/agents-window/plugins`, `…/reference/plugins`, `…/help/security-and-privacy/marketplace-security`, `docs.grok.com/build/features/skills-plugins-marketplaces` | live 2026-12-18 | — |
| `cursor.com/marketplace/publish` (HTML plus JS chunk `/_next/static/immutable/chunks/01zvlxclhp4nz.js`) | live 2026-12-18 | — |
| `code.claude.com/docs/en/plugins-reference`, `…/plugin-marketplaces`, `…/plugins/marketplace-reference.md`, `…/slash-commands` | live 2026-12-18 | — |
| `https://grok-bot.directory/api/apps` (full JSON app list, 10,786 rows) | live 2026-12-18 21:23 UTC | — |
| `https://x.ai/cli/install.sh` (read, not run) | live 2026-12-18 | — |

> **Naming context, which explains the rest of this file.** The directory's own security-scan prompt says: *"Grok Build is the new name of Cursor, and the directory used to be called Cursor Directory."* Two different products now use the name "Grok Build":
> 1. The **`grok` terminal CLI/TUI** (Rust, `xai-org/grok-build`). Its built-in catalog is `xai-org/plugin-marketplace`, and it reads `.grok-plugin/` or `.claude-plugin/` manifests.
> 2. The **Grok Build editor/Agents window** (formerly Cursor). Its marketplace is the "Cursor Marketplace" at `cursor.com/marketplace`, and it reads `.cursor-plugin/plugin.json`. Its docs now live at `docs.grok.com/build/agents-window/...`.
>
> grok-build.directory and grok-bot.directory are one Next.js monorepo (`cursor/community-plugins`) with **one shared Supabase `plugins` table**.

---

## 1. Grok Build CLI and `xai-org/plugin-marketplace`

### 1.1 Repo layout (README, verbatim table)

| Path | Purpose |
|---|---|
| `.grok-plugin/marketplace.json` | The catalog index — the source of truth |
| `.grok-plugin/plugin-index.json` | Generated component catalog — never hand-edit |
| `plugins/` | First-party plugins owned and maintained by xAI |
| `external_plugins/` | Third-party plugins |

- **First-party** (`plugins/`): authored by xAI and vendored here. Today it holds only `.gitkeep`.
- **Third-party** (`external_plugins/`): either vendor a local copy under `external_plugins/<name>/`, or reference the upstream repo with a remote source. CONTRIBUTING calls the remote source *"recommended for third-party"*.

**Gap check (2026-12-18).** The catalog has **37 plugins**. Grepping `marketplace.json` and `plugin-index.json` for `three|gltf|glb|webgl|3d|babylon|r3f|model-viewer` finds nothing about web 3D. The only matches are `unity` (a game-engine skill index with 1 skill) and figma's `figma-3d-transforms` skill, which is about Figma canvas transforms, not 3D models. **Nothing covers three.js, WebGL or glTF.**

Component counts per plugin, from `plugin-index.json`. Only 3 of 37 ship `commands`: exa (1), stripe (2) and vercel (5).

```
axiom {mcpServers:1, skills:9}           base44 {skills:5}                     browser-use {mcpServers:1, skills:1}
calcom {mcpServers:1, skills:1}          chrome-devtools {mcpServers:1, skills:8}  clerk {mcpServers:1, skills:20}
cloudflare {mcpServers:1, skills:19}     datadog {mcpServers:1, skills:2}      exa {commands:1, mcpServers:1, skills:1}
expo {mcpServers:1, skills:23}           figma {mcpServers:1, skills:18}       firecrawl {commands:1, mcpServers:1, skills:12}
helena {mcpServers:1}                    html-css-to-image {mcpServers:1, skills:4}  modern-web-guidance {skills:2}
mongodb {mcpServers:1, skills:7}         mongodb-atlas {mcpServers:1, skills:6}  neon {mcpServers:1, skills:3}
netlify {mcpServers:1, skills:16}        octen {mcpServers:1, skills:1}        omneky {mcpServers:1}
pi-security {mcpServers:1, skills:6}     pstack {agents:2, skills:50}          quo {mcpServers:1}
railway {hooks:1, mcpServers:1, skills:1}  sentry {mcpServers:1, skills:8}     skyvern {mcpServers:1, skills:1}
stripe {agents:1, commands:2, mcpServers:1, skills:11}  supabase {mcpServers:1, skills:2}  superpowers {hooks:1, skills:15}
tableau {mcpServers:1, skills:7}         tavily {mcpServers:1, skills:6}       tinyfish {mcpServers:1, skills:7}
unity {skills:1}                         vercel {agents:3, commands:5, hooks:3, mcpServers:1, skills:41}
videogen {mcpServers:1, skills:1}        wix {mcpServers:1, skills:15}
```

### 1.2 Catalog file `.grok-plugin/marketplace.json`

Top level, as committed today:

```json
{ "name": "xai-official", "description": "Official xAI plugin marketplace", "owner": { "name": "xAI" }, "plugins": [ ... ] }
```

Entry fields (README table, verbatim):

| Field | Required | Description |
|---|---|---|
| `name` | yes | kebab-case plugin id |
| `source` | yes | Where to fetch the plugin (see below) |
| `description` | recommended | Shown when browsing |
| `category` | no | e.g. `development`, `deployment`, `monitoring` |
| `homepage` | no | Project URL |
| `keywords` | no | Terms that suggest this plugin for a request |
| `domains` | no | Hosts/URLs that suggest this plugin when pasted |
| `version`, `author`, `tags` | no | Display metadata |

Fields actually used across the 37 entries today: `name` 37, `description` 37, `category` 37, `source` 37, `homepage` 37, `keywords` 37, `domains` 33, `author` 2, `version` 1. Categories in use: `development`, `deployment`, `monitoring`, `database`, `observability`, `productivity`, `security`, `media`, `data`.

**Source types.** The two shapes are deliberately not symmetric; copy them exactly.

- **Remote** (pin a full SHA):
  ```json
  "source": { "source": "url", "url": "https://github.com/my-org/my-plugin.git", "sha": "<40 lowercase hex>" }
  ```
  An optional `"path": "sub/dir"` selects a plugin inside a monorepo (used by mongodb, stripe, railway, tinyfish, pstack, browser-use, expo, tableau, pi-security).
- **Local** (vendored):
  ```json
  "source": { "type": "local", "path": "./external_plugins/<name>" }
  ```
  A bare string `"./plugins/foo"` also works.
- The CLI docs also accept `"source": "github"` with `repo` (in settings `extraKnownMarketplaces`, not in this catalog).

**A real entry, copied verbatim from the catalog (figma: remote source, MCP plus skills):**

```json
{
  "name": "figma",
  "description": "Official Figma MCP server and skills for design-to-code workflows. Read design context from Figma files, implement designs, use Code Connect, write to the canvas, and generate Figma designs from web pages.",
  "category": "development",
  "source": {
    "source": "url",
    "url": "https://github.com/figma/mcp-server-guide.git",
    "sha": "32148902b8b40873145127839ed5bd8df8d48e4f"
  },
  "homepage": "https://github.com/figma/mcp-server-guide",
  "keywords": [
    "figma",
    "figma mcp"
  ],
  "domains": [
    "figma.com",
    "www.figma.com"
  ]
}
```

### 1.3 CI: every check that runs on a PR

Workflow `.github/workflows/validate-catalog.yml` triggers on `pull_request`, on `push` to `main`, and on `workflow_dispatch`. It uses Python 3.11 and runs two steps:

1. `python3 scripts/validate-catalog.py`
2. `python3 scripts/generate-plugin-index.py --check`

**`scripts/validate-catalog.py`** checks, in order:
- It reads `.grok-plugin/marketplace.json` and also `.claude-plugin/marketplace.json` if present. With neither file it prints `ERROR: no catalog file found` and exits 1.
- The file must parse as JSON. Otherwise: `failed to parse`.
- `plugins` must be an array, and each entry must be an object.
- Entries whose `source` is not a dict (a string local path) are skipped.
- Entries whose `source.source != "url"` are skipped, so `{"type":"local"}` entries are not checked.
- For url sources: `sha` must be present and non-empty, must be a string, and must match `^[0-9a-f]{40}$` (*"not a tag, branch, or abbreviated SHA"*).
- For url sources with `path`: it must be a non-empty string with no leading `/`, no `\`, and no `..` or empty segment.
- It does **not** check name format, uniqueness, `description`, `homepage` or `keywords`. Human review covers those.

**`scripts/generate-plugin-index.py --check`** regenerates `.grok-plugin/plugin-index.json` in memory and fails if the committed bytes differ (`ERROR: .grok-plugin/plugin-index.json is out of date`). Generation:
- For url sources (`source.source == "url"` **or** `source.type == "url"`): the `url` must start with `https://` and `sha` must match the SHA regex. It runs `git init` → `git fetch --depth 1 --end-of-options <url> <sha>` (3 attempts with 1 s and 2 s backoff) → `git checkout --detach <sha>`. **The pinned commit must be publicly fetchable.** A private repo or a force-pushed-away commit fails CI.
- For local sources: the path must resolve inside the repo.
- `extract_plugin()` (in `scripts/plugin_catalog.py`):
  - Manifest lookup order: `.grok-plugin/plugin.json`, then `.cursor-plugin/plugin.json`, then `.claude-plugin/plugin.json`. The first that parses as a JSON object wins. Files over 1 MiB are ignored.
  - `version` comes from the manifest. A string is trimmed; a number is stringified.
  - **skills**: every `skills/<dir>/SKILL.md`, plus any directories listed in manifest `skills` (string or list) that contain `SKILL.md`. The item name is frontmatter `name`, else the directory name. The description is frontmatter `description`.
  - **commands**: every `commands/**/*.md` (recursive), plus `.md` files listed in manifest `commands`. The name is frontmatter `name`, else the file stem. The description is frontmatter `description`, else the first non-heading body line.
  - **agents**: same rule as commands, in `agents/`.
  - **mcpServers**: reads manifest `mcpServers` if it is a string path, otherwise `.mcp.json`. It takes `data["mcpServers"]` (**the file must use the `mcpServers` wrapper object**), plus any inline `mcpServers` dict in the manifest. The description is the transport hint: `type`, else `transport`, else `stdio` if `command`, else `http` if `url`.
  - **hooks**: `hooks/hooks.json`, else manifest `hooks`, giving events and matchers.
  - **lspServers**: `.lsp.json`.
  - Limits: 50 items per category, strings cleaned of control characters and truncated to 120 characters with `…`, at most 64 KiB read per markdown file.
  - The frontmatter parser handles `key: value`, quoted values, and `|`/`>` block scalars.
- Output is deterministic: `{"version": 1, "plugins": {<name sorted>: {"sha"?, "version"?, "components": {<category sorted>: [items sorted by name]}}}}`, dumped as `json.dumps(indent=2, ensure_ascii=False)` plus `"\n"`.

Example of a generated index record, verbatim (exa):

```json
"exa": {
  "sha": "879fae0c814765c43f39ea8f56aae1d44e9d9bc8",
  "version": "1.1.0",
  "components": {
    "commands": [ { "name": "tutorial", "description": "Interactive tutorial for Exa web search in Grok Build" } ],
    "mcpServers": [ { "name": "exa", "description": "http" } ],
    "skills": [ { "name": "exa-search", "description": "Deep research powered by Exa. Use for lead generation, literature reviews, deep dives, competitive analysis, or any que…" } ]
  }
}
```

**`bump-plugin-shas.yml`** runs daily at 15:00 UTC and only on xAI's side. For url sources on `github.com`, `gitlab.com` or `bitbucket.org` (`ALLOWED_HOSTS`), it compares upstream `HEAD` to the pin. It opens a bump PR **only when the manifest `version` changed**:
- Both pin and HEAD have a version and they differ → bump.
- Neither has a version → bump on any commit.
- Same version → skip.
- The pin has a version and HEAD does not → skip.
- The pin has no version and HEAD has one → bump.

So **raising `version` in `.grok-plugin/plugin.json` is what causes xAI to propose a new pin.**

### 1.4 PR template (`.github/PULL_REQUEST_TEMPLATE.md`), verbatim

```markdown
<!--
Adding or updating a plugin? Read CONTRIBUTING.md first.
Run these locally before opening the PR — they're exactly what CI checks:
  python3 scripts/generate-plugin-index.py
  python3 scripts/validate-catalog.py
  python3 scripts/generate-plugin-index.py --check
-->

## What this PR does

<!-- New plugin? Plugin update? Which plugin and what changed? -->

- Plugin name:
- Type: <!-- remote source / local (external_plugins) -->
- Source URL + pinned SHA (remote), or vendored path (local):
- Homepage:

## Ownership

<!-- Confirm you can distribute this. Sourcing from your official org speeds up review. -->

- [ ] I own this plugin or have the right to distribute it.
- [ ] The `source` repo is published under our official org (or I've explained why not below).

## Checklist

- [ ] Added/updated exactly one entry in `.grok-plugin/marketplace.json` (valid JSON, kebab-case `name`).
- [ ] Remote source pins a full 40-char lowercase commit `sha`, and that commit is public + reachable.
- [ ] Regenerated `.grok-plugin/plugin-index.json` (`python3 scripts/generate-plugin-index.py`).
- [ ] `python3 scripts/validate-catalog.py` passes locally.
- [ ] `python3 scripts/generate-plugin-index.py --check` passes locally.
- [ ] `homepage` + clear `description` set; local plugins include `README.md` + `.grok-plugin/plugin.json`.
- [ ] License is stated.

## Security

<!-- Reviewers statically audit MCP configs, hooks, scripts, and skills. See CONTRIBUTING.md. -->

- [ ] No `curl | bash`, remote-code download/exec, or `postinstall` RCE.
- [ ] No reading/exfiltration of secrets, tokens, `.env`, or env vars.
- [ ] Hooks and MCP scope are least-privilege.
- Network endpoints this plugin calls (and why):
- Credentials/permissions it requires (and why):

## Notes for reviewers

<!-- Anything that helps: relationship to your org, prior art, why a personal-account source, etc. -->
```

### 1.5 CONTRIBUTING: human-review rules that affect us

- *"Only submit a plugin you own or have the right to distribute."*
- **Requirements checklist** (verbatim):
  - One entry added to `.grok-plugin/marketplace.json`, valid JSON, `name` in kebab-case and unique.
  - Remote sources pin a full 40-char lowercase commit `sha`; the commit is public and reachable.
  - `.grok-plugin/plugin-index.json` regenerated and committed (CI fails if stale).
  - A `homepage` and a clear `description`; brand-scoped `keywords`/`domains` (not generic terms — they power the plugin CTA) and a `category` where it helps discovery.
  - Local plugins include a `README.md` and a valid `.grok-plugin/plugin.json` manifest (`.claude-plugin/plugin.json` is also accepted for Claude-ecosystem plugins).
  - The plugin is licensed and the license is stated.
- **"Source from your official org, not a personal account.** A branded plugin (`acme`) sourced from `some-personal-account/acme-thing` reads as a possible impersonation and *will* be questioned." ⚠ Our source would be `nirholas/three-ws-3d-toolkit`, a personal account carrying the `three.ws` brand. Either publish under a `three-ws` GitHub org, or explain in "Notes for reviewers" that `nirholas` owns three.ws (`github.com/nirholas/three.ws`, `https://three.ws`).
- **Keep `keywords` and `domains` brand-scoped.** *"generic terms like `postgres`, `database`, `api`, `cli`, or `deploy` get pushed back."* Bare `gltf`, `three.js` or `3d` will likely be pushed back. Accepted precedents are product-scoped phrases: unity's `"shader graph"`, `"ui toolkit"`; html-css-to-image's `"url screenshot"`, `"open graph image"`. `domains` must be hosts the product owns, so use `three.ws` and `3d-toolkit.three.ws`.
- **Security expectations** (rejected or sent back):
  - `curl | bash`, *downloading and running binaries*, `eval` of remote content, or `postinstall` scripts that fetch and execute code.
  - Reading `~/.ssh`, `.env`, tokens or env vars and sending them out; undisclosed telemetry.
  - Hooks on `Bash`/`Write` with no matcher; shell-exec MCP servers.
  - Obfuscated or minified bundles with no source; typosquatted dependencies.
  - Prompt injection in `SKILL.md` or descriptions.
  - *"Declare any network endpoints your plugin calls and the credentials it needs, in your README."*
- ⚠ **Implication for us:** a tool that downloads Chromium at runtime (`playwright-core install`) is "downloading and running binaries". Don't do it implicitly. Use a system Chrome/Chromium when one is present, make the download an explicit, documented opt-in command, disclose it in the README, and **never** use a `postinstall` script.
- Review dimensions (verbatim table): Source legitimacy · Security · Components · Duplication · Conventions & CI.
- Updating a live plugin: bump the `sha` (remote) and regenerate the index. Never add a parallel entry.

### 1.6 Plugin manifest read by the Grok CLI (from the Rust source)

From `crates/codegen/xai-grok-agent/src/plugins/manifest.rs`:
- **Manifest search order:** `plugin.json` at the plugin root, then `.grok-plugin/plugin.json`, then `.claude-plugin/plugin.json`. The first file found wins, and a parse or validation error fails the load. ⚠ **A root `plugin.json` would shadow `.grok-plugin/plugin.json`**, so don't add one.
- Without a manifest the plugin still loads by convention (`skills/`, `commands/`, `agents/`, `.mcp.json`, `hooks/hooks.json`), and the name comes from the directory name.
- Unknown fields are ignored (no `deny_unknown_fields`).
- `PluginManifest` fields, all camelCase:
  - `name: String`, **required**. Validated as 1–64 chars, `[a-z0-9-]` only, no leading or trailing `-`.
  - Optional metadata: `version`, `description`, `author{name,email,url}`, `homepage`, `repository`, `license`, `keywords: [String]`.
  - Optional component overrides: `skills`, `commands`, `agents` (each a string or a string array; an override **replaces** the default dir).
  - `hooks`, `mcpServers`, `lspServers` (each a string path or an inline object). A string path resolves inside the root (a containment check after canonicalisation). Inline `mcpServers` may be `{name: cfg}` or `{"mcpServers": {...}}`.
- **Token substitution** in MCP config values, and in skill and command bodies: `${GROK_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_ROOT}`, `${GROK_PLUGIN_DATA}`, `${CLAUDE_PLUGIN_DATA}`. MCP config values then also get `${ENV_VAR}` expansion (`expand_env_vars_in_string`).
- `grok plugin validate [<path>]` only checks that the manifest loads and the name rule holds, then prints a component summary. With no manifest it prints a "No plugin.json found…" note and passes.
- `grok plugin tag [<path>] [--push] [--force] [--dry-run]` creates git tag `v<version>` from the manifest. It needs a clean tree.

**Real Grok manifest, verbatim** (`external_plugins/neon/.grok-plugin/plugin.json`):

```json
{
  "name": "neon",
  "version": "1.0.0",
  "description": "Manage your Neon Serverless Postgres projects, databases, and branches with the Neon agent skills and the Neon MCP Server.",
  "author": {
    "name": "Neon",
    "url": "https://neon.com"
  },
  "homepage": "https://neon.com",
  "repository": "https://github.com/neondatabase/agent-skills",
  "license": "Apache-2.0",
  "keywords": ["neon", "postgres", "serverless", "database", "mcp"],
  "logo": "assets/logo.svg"
}
```

with `external_plugins/neon/.mcp.json`:

```json
{
  "mcpServers": {
    "neon": {
      "type": "http",
      "url": "https://mcp.neon.tech/mcp"
    }
  }
}
```

**Real Grok manifest using path overrides, verbatim** (supabase `.grok-plugin/plugin.json`, at the pinned SHA):

```json
{
  "name": "supabase",
  "version": "0.1.17",
  "description": "Official Supabase plugin for Grok Build with bundled Supabase skills and MCP access for project management, database work, auth, storage, and Postgres best practices.",
  "author": { "name": "Supabase", "url": "https://supabase.com" },
  "repository": "https://github.com/supabase-community/supabase-plugin",
  "license": "MIT",
  "skills": "./skills/",
  "mcpServers": "./agents/grok/mcp.json",
  "keywords": ["supabase","postgres","database","backend","mcp","auth","storage","realtime","edge-functions","migrations","rls"]
}
```

Supabase keeps three per-host MCP files: `agents/grok/mcp.json`, `agents/claude/.mcp.json` and `agents/cursor/mcp.json`. They differ only in the `X-Source-Name` header. **Note that supabase's Cursor file is *unwrapped* (`{"supabase": {...}}`) while the others use `{"mcpServers": {...}}`.**

How the other multi-host plugins lay out their manifests:
- **figma**: `.claude-plugin/plugin.json` (name, description, version, author only) plus `.cursor-plugin/plugin.json` (adds `displayName`, `logo`, `homepage`, `repository`, `keywords`, `"skills": "./skills-figquery/"`, `"mcpServers": "./.mcp.json"`). No `.grok-plugin/`; Grok falls back to `.claude-plugin/plugin.json`. It ships both `.mcp.json` and `mcp.json`.
- **chrome-devtools**: no `.grok-plugin/` and no `.mcp.json`. The MCP server is declared **inline** in `.claude-plugin/plugin.json` (`npx --prefix ${CLAUDE_PLUGIN_DATA} chrome-devtools-mcp@1.17.0`) and also in `.cursor-plugin/plugin.json` (`npx chrome-devtools-mcp@1.17.0`), with the version pinned. It also has `.codex-plugin/`, `.kimi-code-plugin/` and `gemini-extension.json`.
- **modern-web-guidance**: `.grok-plugin/marketplace.json` (a self-marketplace with `"source": "./"`), `.claude-plugin/marketplace.json`, `.claude-plugin/plugin.json` and `.cursor-plugin/plugin.json`. Skills only.
- **unity**: `.claude-plugin/` only (plus `.codex-plugin/` and `.antigravity-plugin/`). Grok reads `.claude-plugin`.

### 1.7 Commands, skills and `.mcp.json` in the Grok CLI

**Plugin components** (user guide `09-plugins.md`): `skills/` (SKILL.md dirs), `commands/` (slash commands), `agents/`, `hooks/hooks.json`, `.mcp.json`, `.lsp.json`, plus an optional `plugin.json`.

**Slash commands.** Flat `*.md` files under `commands/` become slash commands, and the filename stem is the command name (*"matching Claude Code's legacy custom-command layout"*). Plugin skills and commands appear as `/name`. When names collide, the qualified form `/plugin-name:name` is used. **Real command file from the xAI catalog, verbatim** (stripe `providers/grok/plugin/commands/explain-error.md`, head):

```markdown
---
description: Explain Stripe error codes and provide solutions with code examples
argument-hint: [error_code or error_message]
---

# Explain Stripe Error

Provide a comprehensive explanation of the given Stripe error code or error message:

1. Accept the error code or full error message from the arguments
...
```

**Argument placeholders** (from `xai-grok-tools/src/implementations/skills/skill.rs` `apply_substitutions`):
- `$ARGUMENTS[N]` is the Nth whitespace-split argument, 0-based. Out of range gives an empty string.
- `$N` is shorthand: `$0`, `$1`, …. `$100` stays literal when it is not an argument index (the next char must not be a digit).
- `$ARGUMENTS` is the full raw argument string.
- `${SKILL_DIR}` or `${CLAUDE_SKILL_DIR}`, `${SESSION_ID}` or `${CLAUDE_SESSION_ID}`, and `${GROK_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_ROOT}`, `${GROK_PLUGIN_DATA}`, `${CLAUDE_PLUGIN_DATA}`.
- If **no argument token** is present, the args are appended as `\n\n**ARGUMENTS:** <args>`. Path tokens don't count as argument tokens.

**SKILL.md frontmatter** (`08-skills.md`):
- Core fields:
  - `name`: lowercase letters, digits and hyphens, ≤64 characters. Spaces and underscores are normalised to `-`; omitted means the directory name.
  - `description`: omitted means the first body paragraph.
- Optional fields, with multi-word keys in kebab-case: `when-to-use`, `allowed-tools` (YAML list or a comma- or space-separated string), `argument-hint`, `user-invocable` (default `true`), `disable-model-invocation` (default `false`), `model`, `effort`, `license`, `compatibility`, `metadata` (string map; `metadata.author` and `metadata.short-description` are promoted).
- At most the **first 25,000 tokens** of a skill body are inlined. Put long reference material in sibling files.
- A plugin skill with the same name as a native skill does not override it; it stays reachable as `plugin:name`.

**MCP configuration and limits** (`07-mcp-servers.md`):
- Default `startup_timeout_sec` is **30 s**. It can be overridden with `MCP_TIMEOUT` (ms) or `GROK_MCP_STARTUP_TIMEOUT_SECS`. *"Cold-start `npx`/`uvx` servers that download packages on first launch often need this"*. ⚠ Our stdio server must answer `initialize` fast: lazy-load playwright, sharp, draco and the validator.
- Default `tool_timeout_sec` is 6000.
- **Server-name rule:** it must start with a letter or `_`, then contain only `[A-Za-z0-9_-]`, with no trailing `_`. ⚠ **A server key like `3d-toolkit` is rejected (`InvalidServerName`) because it starts with a digit.**
- **Tool-name rule:** `[A-Za-z0-9_-]`, may start with a digit, and **must not contain `__`**. The qualified `server__tool` is ≤256 characters.
- Tool results: text over **20,000 bytes** is truncated inline (`GROK_MAX_MCP_OUTPUT_BYTES` overrides). MCP `image` content blocks, and `resource` blobs with `image/*` mime, are turned into `data:<mime>;base64,…` and **extracted as images before text truncation**. The limits (`xai-grok-tools/src/util/base64_images.rs`) are **at most 5 images per tool result**, payloads of 1 KiB–10 MiB, and raster MIME types only (no SVG).
- Plugin `.mcp.json` servers attach only once the plugin is **trusted**.

**Install and test commands** (`09-plugins.md`):

```bash
grok plugin marketplace add nirholas/three-ws-3d-toolkit        # GitHub shorthand; needs .grok-plugin/marketplace.json (or .claude-plugin/marketplace.json) in the repo
grok plugin install three-ws-3d-toolkit --trust                  # from an added marketplace
grok plugin install nirholas/three-ws-3d-toolkit --trust         # straight from the repo (owner/repo, owner/repo@<sha>, owner/repo#subdir, git URL, local path)
grok plugin list [--json] ; grok plugin details <name> ; grok plugin enable|disable <name> ; grok plugin update [<name>] ; grok plugin uninstall <name>
grok plugin validate ./ ; grok inspect --json
grok mcp doctor [<name>] [--json]
```

- Without `--trust`, `install` only prints a warning and stops.
- **Plugins are off by default.** Enable one with `grok plugin enable <name>` or `[plugins].enabled` in `~/.grok/config.toml`.
- Plugins in `~/.grok/plugins/` are auto-trusted. Plugins in `.grok/plugins/` need trust.
- For a single process, `grok agent --no-leader --plugin-dir <dir> stdio` loads a plugin trusted.

**Installing `grok`, and headless use:**

```bash
curl -fsSL https://x.ai/cli/install.sh | bash          # env: GROK_CHANNEL=stable|alpha|enterprise, GROK_BIN_DIR (default ~/.grok/bin), GROK_PROXY_URL; `bash -s 0.1.42` pins a version
npm i -g @xai-official/grok                            # npm alternative (package.json version seen: 0.1.220-alpha.4)
export XAI_API_KEY="xai-..."                           # headless auth (fallback when no ~/.grok/auth.json session); or `grok login --device-auth`
grok -p "prompt" --output-format json --yolo --max-turns 20 --cwd /path [--permission-mode bypassPermissions] [--allow "MCPTool(...)"]
```

- Headless flags: `-p/--single`, `--prompt-file`, `--prompt-json`, `--output-format plain|json|streaming-json|streaming-messages-json`, `--yolo`, `--tools`, `--disallowed-tools`, `--max-turns`, `--allow`, `--deny`, `--permission-mode`, `-m`, `--effort`, `--no-auto-update`, `--sandbox`.
- JSON output: `{text, stopReason, sessionId, requestId, num_turns, usage, modelUsage}`.
- `grok` is not installed in this environment (checked: `command not found`).

---

## 2. Cursor (the "Grok Build" editor marketplace)

### 2.1 `cursor/plugins`

- **387** entries in `.cursor-plugin/marketplace.json`: a few first-party plugins at the root plus about 370 `third_party/<name>/`, mostly remote MCP connectors.
- There is also a `.claude-plugin/marketplace.json` with 2 entries.
- **Gap check:** a grep for `gltf|three.js|webgl|3d` hits only `third_party/ditty-cards` (animated e-cards). There is no 3D tooling plugin.

**Schema `schemas/plugin.schema.json`** (draft-07, id `https://cursor.com/schemas/cursor-plugin/plugin.json`). ⚠ **`additionalProperties: false`.**

| Field | Type / rule |
|---|---|
| `name` | **required**, string, pattern `^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$` |
| `displayName` | string |
| `description` | string |
| `version` | string |
| `minClientVersions` | object, minProperties 1. Keys `cursor`, `grokbot`, `sand` (deprecated alias of grokbot) or any other key. Each value is a strict semver `X.Y.Z[-pre]` or the literal `"never"` (which hides the plugin from that client) |
| `author` | object, **required `name`**, optional `email` (format email). ⚠ **`additionalProperties: false`, so `author.url` is invalid here** |
| `publisher` | string, minLength 1 |
| `homepage` | string, format `uri` |
| `repository` | string, format `uri` |
| `license` | string (SPDX) |
| `logo` | string: a path relative to the plugin root, or an absolute URL |
| `keywords` | string[] |
| `category` | string |
| `tags` | string[] |
| `commands`, `agents`, `skills`, `rules` | string or string[] (globs or paths) |
| `hooks` | string or object |
| `variables` | object `{type:"object", properties:{…}, required:[…]}` |
| `mcpServers` | string, object, or array of string or object |

**Schema `schemas/marketplace.schema.json`:**
- Required: `name`, `plugins`. `additionalProperties: false`.
- `owner`: `{name` (required), `email}`, `additionalProperties: false`.
- `metadata`: free-form, with an optional `description`.
- Plugin entry: `name` (required, same pattern), `source` (**required, string**), `description`, `minClientVersions`. `additionalProperties: false`.

**CI `.github/workflows/validate-plugins.yml`** runs `node scripts/validate-plugins.mjs` (ajv plus ajv-formats). It checks:
1. `.cursor-plugin/marketplace.json` exists and validates against the schema.
2. For each entry: the `source` dir exists, `<source>/.cursor-plugin/plugin.json` exists and validates, and the manifest `name` equals the entry `name`.
3. For each `.claude-plugin/marketplace.json` entry: `<source>/.claude-plugin/plugin.json` exists and its name matches.
4. **Version consistency:** for each plugin dir, every `version` present in `.cursor-plugin/plugin.json`, `.claude-plugin/plugin.json` and `plugin.json` must be identical (`manifest versions differ`).

The same workflow also runs `node --test scripts/test/*.test.mjs` and two pstack-specific checks.

**Third-party auto-merge path** (`scripts/check-new-plugin-pr.mjs`, README "Auto-merging new third-party plugins"). This is a PR-based alternative to the publish form, **only for remote-URL-only plugins**:
- The PR adds exactly one folder `third_party/<name>/`, one `.cursor-plugin/marketplace.json` entry (keys only `name`, `source`, `description` and `minClientVersions`; `source` must be `"third_party/<name>"`; existing lines untouched), and one README table row whose description equals the entry description.
- The folder holds only `README.md`, `CHANGELOG.md`, `LICENSE`, `mcp.json`, `.cursor-plugin/plugin.json`, and `assets/*.(png|svg|jpg|jpeg|webp)`. No symlinks and no executables.
- The manifest declares none of `hooks`, `commands`, `agents`, `skills`, `rules`.
- Every MCP server is `{"url": "https://…"}`. Any `command` "needs a human review".
- The `validate-plugins` workflow passes, and a review bot posts commit status `plugin-review/tests` = success after it connects, lists tools and makes a read-only call.

**Real third-party Cursor manifest, verbatim** (`third_party/playwright/.cursor-plugin/plugin.json`, a stdio MCP via npx):

```json
{
  "name": "playwright",
  "displayName": "Playwright",
  "version": "1.0.0",
  "minClientVersions": {
    "cursor": "3.13.0"
  },
  "description": "Navigate, click, screenshot, and test in a real browser.",
  "author": {
    "name": "Cursor",
    "email": "plugins@cursor.com"
  },
  "homepage": "https://github.com/microsoft/playwright-mcp",
  "repository": "https://github.com/cursor/plugins",
  "license": "MIT",
  "logo": "assets/logo.svg",
  "keywords": ["playwright","browser","automation","testing","e2e","mcp"],
  "category": "integrations",
  "tags": ["playwright","browser","automation","testing","e2e","mcp"],
  "mcpServers": "./mcp.json"
}
```

with `third_party/playwright/mcp.json`:

```json
{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": ["-y", "@playwright/mcp@latest"]
    }
  }
}
```

Useful precedent in `third_party/excalidraw/CHANGELOG.md` 1.0.1: *"Send a static `X-Cursor-Plugin: excalidraw` header so hosts treat the server as anonymous instead of OAuth-gated. Cursor cloud agents previously reported it as needing authentication and never connected."* If a remote config is ever shipped, a static non-secret header avoids the OAuth-gate misdetection.

### 2.2 `cursor/plugin-template`

Layout: `.cursor-plugin/marketplace.json` plus `plugins/<name>/{.cursor-plugin/plugin.json, rules/*.mdc, skills/<n>/SKILL.md, agents/*.md, commands/*.md, hooks/hooks.json, mcp.json, scripts/, assets/logo.svg}`. The README says that **for a single plugin you "move your plugin folder contents to the repository root, keep one `.cursor-plugin/plugin.json`, and remove `.cursor-plugin/marketplace.json`."**

`scripts/validate-template.mjs` checks (run it locally against a copy of our repo for confidence; it expects a marketplace file):
- Marketplace `name` matches `^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$`, `owner.name` is required, and `plugins` is a non-empty array with unique names.
- Each `source` is a safe relative path (no absolute path, no `..`) and the directory exists; `metadata.pluginRoot`, if set, is a safe path.
- `plugin.json` `name` matches `^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$` and equals the entry name.
- Every path in `logo`, `rules`, `skills`, `agents`, `commands`, `hooks` and `mcpServers` is relative with no `..` and **must exist**. http(s) URLs are allowed.
- **Frontmatter is required** (a file that doesn't start with `---\n`, or has no closing `\n---\n`, is an error):
  - `rules/**/*.{md,mdc,markdown}` need `description`.
  - `skills/**/SKILL.md` need `name` and `description`.
  - `agents/**/*.{md,mdc,markdown}` need `name` and `description`.
  - **`commands/**/*.{md,mdc,markdown,txt}` need `name` and `description`.**
- Warnings only: no `hooks/hooks.json`; no `mcp.json` at the plugin root.

Template command example, verbatim (`plugins/starter-advanced/commands/deploy-staging.md`):

```markdown
---
name: deploy-staging
description: Deploy the current branch to the staging environment after validation.
---

# Deploy to staging

1. Run project validation checks and tests.
2. Build artifacts for the target environment.
3. Publish or deploy to staging.
4. Run smoke checks and report status.
```

Template `mcp.json` example, verbatim:

```json
{
  "mcpServers": {
    "postgres": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-postgres"],
      "env": {
        "POSTGRES_CONNECTION_STRING": "${POSTGRES_URL}"
      }
    }
  }
}
```

### 2.3 Official docs (now at `docs.grok.com/build/agents-window/...`; `cursor.com/docs/plugins` 308-redirects there)

- There are two formats:
  - **"Agent Plugins"** (open standard): a root `plugin.json` with a required `"$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json"`. Skills and MCP only.
  - **"Grok Build Plugins"**: `.cursor-plugin/plugin.json`. Skills, MCP, rules, agents, commands, hooks and variables. *"Grok Build Plugin manifests only require a `name`."*
- **Default discovery:**
  - `skills/` holds subdirectories with `SKILL.md`.
  - `rules/` holds `.md`, `.mdc`, `.markdown`.
  - `agents/` holds `.md`, `.mdc`, `.markdown`.
  - `commands/` holds `.md`, `.mdc`, `.markdown`, `.txt`.
  - `hooks/hooks.json`.
  - **`mcp.json`** (no dot) at the plugin root.
  - A root `SKILL.md` counts only when there is no `skills/`.
  - *"A manifest path for a component type replaces that folder's default discovery."*
- **Formats:**
  - Rules: frontmatter `description`, `alwaysApply` (bool), `globs` (string or array).
  - Skills: `name`, `description`.
  - Agents: `name`, `description`.
  - Commands: *optional* frontmatter `name`, `description`. **Argument placeholders are not documented for Cursor commands.**
- **MCP:**
  - Grok Build Plugins infer transport from `command` or `url` and use `${VAR}` placeholders that must be declared in `variables`.
  - `${CURSOR_PLUGIN_ROOT}` (or `${CLAUDE_PLUGIN_ROOT}`) works in `command`, `args`, `env` and `cwd` (documented for Agent Plugins). `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` are **not** expanded.
  - Server approval prompts show `plugin-<plugin>-<server>`.
- **Marketplace manifest** `.cursor-plugin/marketplace.json`: `name`, `owner{name,email?}` and `plugins` are required; the file must be ≤10 MB; optional `metadata{description,version,pluginRoot}`. For `source: "my-plugin"`, the manifest is merged with the entry (manifest wins).
- **Local test:**
  1. Copy the plugin to `~/.cursor/plugins/local/<name>/`.
  2. Restart, or run "Developer: Reload Window".
  3. Check **Customize**.
  - Enterprise needs "Allow local plugin imports". The `grok` TUI loads local plugins from `.grok/plugins/` and `~/.grok/plugins/`.
- **Submission checklist** (paraphrased by the fetcher; the page is not quotable in full):
  - A valid root `plugin.json` or `.cursor-plugin/plugin.json`.
  - A unique, lowercase, kebab-case `name`.
  - A clear `description`.
  - Valid component files and frontmatter.
  - Logo committed and referenced by relative path.
  - A `README.md` documenting usage and configuration.
  - Agent Plugins conform to their schemas.
  - Every `${VAR}` in `mcp.json` is declared in `variables`.
  - Relative manifest paths only.
  - Tested locally.
  - Multi-plugin repos have a root marketplace.json with unique names.
- **Marketplace security** (`…/marketplace-security`):
  - *"Every plugin in the Grok Build Marketplace is manually reviewed before it's listed."*
  - *"All marketplace plugins must be open source."*
  - **Listing is limited to trusted partners** ("will open more broadly as vetting standards mature").
  - Plugins are not auto-updated from source; each update is reviewed manually.
  - Authors must respond to security reports or risk delisting, and a risky plugin is removed immediately.

### 2.4 The publish form at `cursor.com/marketplace/publish`

The page is client-rendered. The fields and validation below were extracted from JS chunk `01zvlxclhp4nz.js`.

- Page title: "Publish a Cursor Marketplace Plugin". Meta description: *"Submit your plugin publisher application to list your plugin in the Cursor Marketplace."*
- Intro text: *"Distribute skills, subagents, MCPs, hooks, and rules to the Cursor community. Submit your plugin repository below and we'll review it for the marketplace."* It links the plugin template and `cursor/plugins`. Questions go to **marketplace-publishing@cursor.com**.
- **You must be signed in** (otherwise "Sign in to apply — You need to be signed in to submit a plugin publisher application.").

| # | Label (id) | Placeholder | Hint | Required? / validation (in submit order) |
|---|---|---|---|---|
| 1 | **Organization name** (`displayName`) | `Acme Labs` | — | Required: "Display name is required." |
| 2 | **Organization handle** (`publisherName`) | `@acme-labs` | "Unique namespace (kebab-case, e.g. @acme-labs)" | Required. Normalised (leading `@` stripped), then must match `^[a-z0-9]+([.-][a-z0-9]+)*$`: "Name must be kebab-case with optional periods." |
| 3 | **Contact email** (`contactEmail`, type email) | `email@acme.com` | — | Required: "Contact email is required." Must match `^[^\s@]+@[^\s@]+\.[^\s@]+$` |
| 4 | **Logotype URL** (`logoUrl`, type url) | `https://example.com/logo.svg` | "Link to your logo. 1:1 SVG or PNG with background plate" | **Required**: "Logotype URL is required." Must be http or https |
| 5 | **Description** (`description`, textarea) | `Briefly describe what your plugin does and how it helps users` | — | Optional (sent as `undefined` if empty) |
| 6 | **GitHub repository** (`repositoryUrl`, type url) | `https://github.com/org/repo` | "Link to the public GitHub repository containing your plugin" | Required. Must match `^https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/?$` (**no `.git`, no subpath**): "Repository must be a valid GitHub URL (https://github.com/org/repo)." |
| 7 | **Owner** (`owner`) | — | "Submitting as your team." / "Submitting as an individual." | Read-only, from the signed-in account |
| 8 | **Website URL** (`websiteUrl`, type url) | `acme.com` | — | Optional. Defaults to `https://<email domain>`. Must be http or https if given |

- The payload is `{name: <handle>, displayName, description?, contactEmail, repositoryUrl, logoUrl?, websiteUrl?}`.
- Submit button: **"Submit Application"**. By clicking, you agree to the **Publisher Terms** at `cursor.com/marketplace-publisher-terms`.
- ⚠ **This is a *publisher* application, and listing is curated ("trusted partners"). Approval is not guaranteed.**

### 2.5 Gap check: Cursor Marketplace

The grok-bot.directory app list carries `marketplaceId` for the 757 official Cursor Marketplace plugins it mirrors. A grep over those 757 finds **no glTF, three.js or WebGL tool**. Tangential entries:
- `fal`: "images, video, music, voice and 3D from a prompt"
- `meta-reality-labs`: Quest dev skills
- `remotion`: mentions 3D
- `pascal-agent-skills`: furniture layouts
- `figma`

`cursor/plugins` (387 entries) has none either.

---

## 3. grok-build.directory and grok-bot.directory (`cursor/community-plugins`)

### 3.1 Structure

- `apps/cursor` is grok-build.directory (README title "Grok Build Directory").
- `apps/grok-bot` is grok-bot.directory.
- `packages/plugins/src/*` holds the shared logic: `github.ts`, `mcp-inspect.ts`, `mcp-config.ts`, `grok-bot-add.ts`, `apps.ts`, `insert.ts`.
- **Both sites write the same `plugins` table.** A plugin submitted on grok-build.directory is listed on grok-bot.directory too when `grok_bot_addable` is true and the scan is safe (grok-bot submit page: *"Every app gets a security check before it's listed, here and on grok-build.directory."*).
- Sign-in: X, GitHub or Google.
- Submit URLs:
  - `https://grok-build.directory/plugins/new` (plugin)
  - `https://grok-build.directory/mcp/new`, which **redirects to `/plugins/new?type=mcp_server`**. There is no separate MCP table for new submissions; an "MCP server" listing is a plugin with one `mcp_server` component.
  - `https://grok-bot.directory/submit?kind=app` (app)

### 3.2 `parseGitHubPlugin(url)` (`packages/plugins/src/github.ts`), exactly what it reads

1. URL regex `github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/|$)`. Otherwise `invalid_url`.
2. `GET https://api.github.com/repos/{o}/{r}/git/trees/HEAD?recursive=1`. An empty tree gives `repo_unreadable` (*"Make sure the repo exists, is public…"*); a 429 or a 403 with remaining 0 gives `rate_limited`. **The repo must be public.** Files are fetched from `https://raw.githubusercontent.com/{o}/{r}/HEAD/<path>` (the default branch HEAD).
3. **Root manifest, first file that exists:** `.plugin/plugin.json` → `.cursor-plugin/plugin.json` → `.claude-plugin/plugin.json` → `.cursor-plugin/marketplace.json`. **`.grok-plugin/` is NOT read.** Invalid JSON is ignored, but the search still stops at the first existing file.
4. Sub-plugins: `plugins[].source` from that manifest, if it is a marketplace, plus any `<dir>/.cursor-plugin/plugin.json` in the tree. ⚠ Don't put stray `.cursor-plugin/plugin.json` files in subdirectories, for example in test fixtures.
5. For the root and each sub-plugin prefix it collects:
   - **rules**: `rules/.*\.mdc$` (only `.mdc`). Name from fm `title`, else `description`, else the filename.
   - **MCP**: both `.mcp.json` **and** `mcp.json` are read. `servers = cfg.mcpServers ?? cfg`; one `mcp_server` component per key, content `JSON.stringify(cfg)`.
   - **agents**: `agents/.*\.md$`.
   - **skills**: `skills/[^/]+/SKILL\.md$` (exactly one level deep). Name from fm `name`, else the dir name; description from fm `description`, else the first 200 characters of the body; content = body.
   - **commands**: `commands/.*\.md$`. **Name is always the filename** (fm `name` ignored); description from fm `description`, else the body.
   - **hooks**: `hooks/hooks.json`.
   - **LSP**: `.lsp.json`.
6. Dedupe by `type:slug`. A duplicate at the root is **dropped**; a sub-plugin duplicate gets a prefixed slug. ⚠ If `.mcp.json` and `mcp.json` both define the same server key, the second is silently dropped, which is fine.
7. With 0 components: `no_components` (*"We looked for: rules/*.mdc, .mcp.json or mcp.json, skills/*/SKILL.md, agents/*.md, commands/*.md, hooks/hooks.json, .lsp.json"*).
8. Returned listing fields:
   - `name`: `displayName` (≤80 characters, trimmed) else `name` else the repo name.
   - `description`: manifest, else the GitHub repo description, else `"<repo> plugin for Grok Build"`.
   - `version`: manifest, else `"1.0.0"`.
   - `logo`: if `manifest.logo` is an absolute http(s) URL it is used as is; otherwise it becomes `raw.githubusercontent.com/{o}/{r}/HEAD/<logo without ./>`, falling back to the owner avatar.
   - `homepage`: manifest, else the repo homepage.
   - `license`: manifest, else the repo SPDX.
   - `keywords`: manifest, else the first 10 repo topics.
   - `author_name`: `author.name`.
   - `author_url`: `author.url || author.email`.

**Frontmatter parser caveat** (same file). It only understands:
- `key: value` on one line (regex `^([A-Za-z_][A-Za-z0-9_-]*):\s+(.+)$`, outer quotes stripped);
- `key:` followed by an indented `- item` list or an indented `sub: value` map.

⚠ **YAML block scalars are not supported.** `description: >-` or `description: |` is stored as the literal string `">-"` or `"|"`. **Every SKILL.md and command `description` must be a single-line scalar.** CRLF and a BOM are tolerated.

### 3.3 `inspectMcpServer(url)` (`packages/plugins/src/mcp-inspect.ts`), the remote-URL check

Constants: `PROTOCOL_VERSION = "2025-06-18"`, `TIMEOUT_MS = 5_000` (**per request**), `MAX_BODY_BYTES = 512 KiB`, `MAX_TOOL_PAGES = 3`.

**URL guard (`publicHttpsUrl`):**
- `https:` only, with no username or password.
- Host ≠ `localhost`, must contain a `.`, and must not end in `.local|.localhost|.internal|.lan|.home|.corp`.
- After DNS, no private, loopback, CGNAT, link-local, multicast or reserved IPv4/IPv6 address (else `blocked`).

**MCP requests are POSTed with `redirect: "manual"` and are NOT followed.** ⚠ `/mcp` must answer directly, without a 30x such as a trailing-slash redirect. Headers sent:

```
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2025-06-18
User-Agent: GrokBotDirectory/1.0 (+https://grok-bot.directory)
Mcp-Session-Id: <echoed from the initialize response header `mcp-session-id`, if the server sent one>
```

Sequence:
1. `initialize` with `{protocolVersion:"2025-06-18", capabilities:{}, clientInfo:{name:"grok-bot-directory", version:"1.0.0"}}`, id 1.
   - **HTTP 401** → `ok:true, auth:"oauth", tools:null`. The listing is accepted as sign-in-gated.
   - Otherwise it needs `res.ok`, a JSON-RPC reply with `id: 1` (a plain JSON body, or SSE `data:` lines; arrays allowed) and **`result.serverInfo` present**. Otherwise `not_mcp`.
   - Captured: `serverInfo.name`, `.title`, `.version`, `.websiteUrl` (must pass `publicHttpsUrl`) and `.icons[].src` (first `https:` icon).
2. A `notifications/initialized` POST with no id.
3. `tools/list` with params `{}` (then `{cursor}`), ids 2–4, up to 3 pages. It keeps `name` and `description` (truncated to 300 characters). Tool-list failures are tolerated.
4. Website metadata, for name, description and logo suggestions:
   - Candidates are `serverInfo.websiteUrl`, then the parent site if the first host label is `mcp|api|server`, then `<mcp origin>/`.
   - Redirects are followed up to 3 hops, each re-guarded.
   - It reads `<title>`, `og:site_name`, `og:title`, `description` and `og:description`, and an icon by priority: `apple-touch-icon` (3000 + size) > SVG (2000) > largest `sizes`.
   - For `https://3d-toolkit.three.ws/mcp` the only candidates are `websiteUrl` and `https://3d-toolkit.three.ws/`, so **serve an HTML landing page at the origin** with `og:site_name`, `description` and an `apple-touch-icon`.
5. Errors: `invalid`, `blocked`, `unreachable` (timeout or network), `not_mcp`.

`suggestDetails()` strips a trailing `MCP server`, `MCP` or `server` from `serverInfo.title ?? name` to suggest the listing name. So set `serverInfo.title` to something like **"three.ws 3D Toolkit"**.

What the directory stores per remote server (`serverMetadata`): `{url, auth, server:{name,version}, tools:[{name,description}]}`. The security scan reads it.

No CORS is needed, because the requests are server-side Node `fetch`. No auth headers are ever sent.

### 3.4 Form fields

**grok-build.directory `/plugins/new`** (`apps/cursor/src/components/forms/plugin-form.tsx`, `actions/create-plugin.ts`):
- Tab **"Auto"**: one field, a GitHub URL (`z.string().url().regex(/github\.com/)`). It parses (as above), then shows editable name, description and components and a logo upload.
- Tab **"Manual"**: Name (placeholder "My Plugin"), Description, Repository URL, Homepage URL ("https://your-plugin.dev"), Keywords (comma-separated, "react, typescript, testing"), Logo upload, and a components list. Each component has type ∈ `rule, mcp_server, skill, agent, hook, lsp_server, command`, plus name, description and content.
- Server schema (`createPluginAction`):
  - `name` min 2; `description` min 10.
  - `logo` nullable; `repository` URL nullable; `homepage` URL nullable; `keywords` string[].
  - `components` min 1, each `{type, name min 1, slug?, description?, content?, metadata?}`. **On publish the form sends `metadata: {}`.**
  - Rate-limited (`pluginScanLimit`).
  - `github_repo_id` is resolved server-side from the repository URL. Unique index `plugins_github_repo_id_unique` means **one listing per GitHub repo** (`duplicate_repo`).
- On insert the plugin is `active=false, scan_status='pending'`. It is published by the async Grok scan (`grok-4.7`). The scan reads component content and a fresh repo download with read-only tools, and checks **`package.json` preinstall and postinstall scripts, install scripts, MCP configs, hidden dotfiles, binaries, obfuscation and remote payloads.**
- Scan verdicts: `safe`, `suspicious`, `malicious`. Flag categories: `malicious_code, prompt_injection, spam, nsfw, harmful, impersonation, duplicate, low_quality`.
- The scan also picks one `app_category` ∈ `PRODUCTIVITY, INFRASTRUCTURE, DATA_ANALYTICS, PAYMENTS, INBOX_AND_COLLABORATION, AGENT_ORCHESTRATION, SALES, DESIGN, DOCUMENTS_AND_FILES, RESEARCH, MARKETING, FINANCE_AND_LEGAL, SCHEDULING, CUSTOMER_SUPPORT, CANVAS`. We would likely land in DESIGN; INFRASTRUCTURE covers "developer tooling".
- ⚠ **Duplicate rule, verbatim from the scan prompt:** *"Flag it only if the submission appears to be a second listing … the same product or service listed again (for example once from its repository and once as a hosted MCP URL)"*. **Submitting both the repo (plugin) and the hosted URL ("MCP server" listing, or a grok-bot "server" app) will likely be flagged `duplicate`.**

**grok-bot.directory `/submit?kind=app`** (`apps/grok-bot/src/components/app-submit-form.tsx`, `actions/submit-app.ts`):
- Field 1: **"GitHub repository or MCP server URL"** (placeholder `https://github.com/… or https://mcp.example.com/mcp`). It auto-detects `repo` (a github.com URL with an `/owner/repo` path) versus `server` (any other https URL).
- **kind `repo`:** runs `parseGitHubPlugin`, then requires **`repoAddable(parsed)`**. No other fields are needed. A duplicate repo is detected (the preview shows `existing.listed`, `yours`, `claimable`).
- **kind `server`:**
  - Name (`maxLength 80`; server-side 2–80, placeholder "Acme").
  - Description (`maxLength 2000`; server-side 10–2000, placeholder "What your bots can do with it").
  - Logo URL (optional, https), Website (optional, https).
  - The server runs `inspectMcpServer` again server-side and stores one `mcp_server` component `{url}`.
- Signed in, rate-limited (`submitLimit`). Errors: `invalid, invalid_server, unreachable, not_mcp, invalid_details, unreadable, no_components, github_busy, not_usable, duplicate, rate_limited, signed_out`.

**`repoAddable` and `grok_bot_addable`** (`packages/plugins/src/apps.ts`, `grok-bot-add.ts`, `mcp-config.ts`). This is the rule that decides whether the app appears on grok-bot.directory:
- `worksInGrokBot`: the plugin has an `mcp_server` or `skill` component, or has none of `rule, hook, command, agent, lsp_server`. With skills and MCP present, commands are fine.
- **Every skill must have non-empty stored content** (a SKILL.md body).
- **Every MCP server must parse as a *portable* setup**:
  - Remote: `url` (or `serverUrl`) with `https:` that passes `portable()`.
  - Local: `command` ∈ **`npx, uvx, bunx, pnpx, pipx, docker`** (case-insensitive). Every arg must be portable, and **no arg may be a bare `UPPER_SNAKE` name** (except after `-e`/`--env` for docker). A docker image must be namespaced.
  - `portable()` rejects any text matching:
    - `<…>`, `{…}`, `YOUR`, `your_`/`your `, `REPLACE`, `_HERE`, `xxxx`, `__WORD_`;
    - `example.com|org|net`, `...` or `…`, non-printable or non-ASCII characters;
    - `:API_KEY`/`=API_KEY`-style names, `NAME=` at the start;
    - **any `$` variable (`$HOME`, `${…}`)**;
    - **any path** (`/abs`, `~/x`, `./x`, `C:\x`, `=/abs`, `/path/to`);
    - `localhost`, `127.0.0.1`, `0.0.0.0`.
  - ⚠ So `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}`, `--prefix ${…}`, `node ./dist/cli.js` or any env placeholder in **any** server in `.mcp.json` or `mcp.json` makes the whole app **not addable**. `npx -y @three-ws/3d-toolkit` (or `@three-ws/3d-toolkit@0.1.0`) passes.
  - Header names and env **names** are allowed; they become "ask me for the value" in the add message.
- The add link is a one-line prompt of **≤1,000 characters** to `https://cursor.com/grok-bot/link/v1/prompt?text=…`:
  - one sentence per server: `Add the local MCP server "<name>" that runs: npx -y @three-ws/3d-toolkit.`
  - one per skill: `Add the skill "<name>" from https://grok-bot.directory/apps/<slug>/skills/<skill-slug>/SKILL.md (fetch it and save it as a skill).`
  - If that is too long and there is more than one skill, it collapses to one sentence pointing at `/apps/<slug>/skills.md`.
  - If even that exceeds 1,000 characters, the app is **not addable**. Keep the server key short and the server count at 1.

### 3.5 Gap check on the live directories (2026-12-18)

- **grok-bot.directory** (`GET https://grok-bot.directory/api/apps`, 10,786 apps; this list is only `grok_bot_addable` apps). Case-insensitive matches over the full JSON of each row:

| term | count | listings |
|---|---|---|
| `gltf` | 2 | `janction-render` (Blender cloud render farm), `plateau-creative-mcp` (PLATEAU 3D city data → glTF export) |
| `\bglb\b` | 9 | `easyrender` (photo→GLB/USDZ), `img2cad`, `janction-render`, **`mint-modeler-mcp`** ("searching 8,573+ free CC0 GLB 3D models and generating, inspecting, and revising PBR 3D assets", remote MCP), `mint-api-skill`, `mint-threejs-skills`, `plan-to-3d`, `thicken`, **`vitrine`** (GLB upload, scene styling, publishes embeds) |
| `three.js` | 7 | `3deck`, `docstash-1`, **`growblocks-dev-kit`** ("play the game headless and see a screenshot after every change"), **`mint-threejs-qa`** ("Diagnose and verify browser-based Three.js apps, 3D viewers, and games"; skills `threejs-debug-profiler`, `threejs-qa-release`), `mint-threejs-skills`, `motion3d`, `reimagine-it` |
| `threejs` | 3 | `react-doctor`, `mint-threejs-qa`, `mint-threejs-skills` |
| `webgl` | 8 | agentvfx, aymu-motion-website, dinggao, enrichr-web-capture, gamealia, motion3d, motionprompts, webglazer |
| `model-viewer`, `babylon`, `react three fiber`/`r3f`, `three-js` | 0 | — |
| `\b3d\b` | 95 | mostly generation, printing and CAD |

  **The brief's "zero gltf/glb" is out of date.** Mint (`mintdotgg`) shipped three.js QA skills (repo `mintdotgg/mint-threejs-qa`, created 2026-11-17, MIT, 0 stars, Claude-plugin layout with a `scripts/inspect-threejs-canvas.mjs` helper and a `gltf-runtime-compatibility.md` reference) and a remote GLB MCP on 2026-12-08. No listing combines Khronos validation, optimisation with visual proof, scene-graph inspection, and embed-code generation.
- **grok-build.directory:** the live search could not be queried (Vercel Security Checkpoint, then HTTP 429 for automated fetches). It uses the same database, so it contains at least the rows above plus non-addable ones (rule-only, etc.). **Owner: search `gltf`, `glb`, `three.js` in a browser before writing claims into listings.**
- **Adjacent GitHub projects** (not in these directories but relevant to "first" claims):
  - `DmitriyGolub/threejs-devtools-mcp` (153★, "inspect and edit scenes, materials, shaders, lights in real time", created 2026-03)
  - `Keeno-Corp/paprika3d` (10★, Claude Code plugin, "Three.js MCP server that turns your agent harness into a game studio")
  - `ehm-93/glb-mcp` ("Quick and dirty MCP to render GLB files")
  - **Avoid "first" or "only" in listing copy. Say what is specific to us instead.**

---

## 4. Claude Code plugin format (code.claude.com docs, 2026-12-18)

### 4.1 `.claude-plugin/plugin.json`

- **Optional**; without it, components load from the standard layout. Everything except the manifest goes at the plugin root, not inside `.claude-plugin/`.
- `name` is the **only required key**. It must be non-empty with no spaces, `@`, `:`, path separators, or control or bidi characters; use kebab-case. Reserved prefixes and words: `claude-`, `anthropic-`, `anthropics-`, `cc-plugin-`; exact `claude`, `anthropic`, `claude-code`, `claude-mods`; `official` next to claude or anthropic is an error; `claude` as a whole word elsewhere is a warning. **`three-ws-3d-toolkit` is fine.**
- Fields: `$schema`, `name`, `displayName`, `version` (setting it pins users until it changes), `description`, `author{name (req), email, url}`, `homepage` (must parse as URL), `repository`, `license`, `keywords`, `metadata`, `icon`, `documentationUrl`, `supportUrl`, `privacyPolicyUrl`, `termsOfServiceUrl` (these five are for Anthropic's directory listing only), `defaultEnabled`, `engines{"claude-code": semver range}` (⚠ omit it; old versions reject the manifest), `dependencies`, `network{hosts:[…]}`, `userConfig`, `types`, `channels`, `skills`, `commands`, `agents`, `hooks`, `mcpServers`, `lspServers`, `outputStyles`, `workflows`, `experimental{themes,monitors,evals}`.
- **Unknown top-level keys are stripped with a validator warning.** `--strict` turns warnings into failures.
- Path rules: **every component path must start with `./`** (`skills` also accepts `"."`; `mcpServers` also accepts an https `.mcpb` URL), must stay inside the root, and must exist.
- How each key combines with its default:
  - `commands`, `agents`, `outputStyles` and `workflows` **replace** the defaults.
  - `skills` **adds** to `skills/`.
  - `hooks`, `mcpServers` and `lspServers` **merge** with the default files (`.mcp.json` loads first).
- `claude plugin validate <dir>` gives `Validation passed`, `passed with warnings` or `failed`. Warnings include a missing `version`, `description` or `author`. It also checks MCP entries: an invalid URL is an error; an `http://` non-loopback URL or a literal-credential-looking header is a warning.

**Verbatim example from the docs:**

```json
{
  "name": "deploy-tools",
  "displayName": "Deploy Tools",
  "version": "1.2.0",
  "description": "Deployment commands, a review agent, and a status monitor",
  "author": {
    "name": "Example Team",
    "email": "dev@example.com",
    "url": "https://example.com"
  },
  "homepage": "https://example.com/docs/deploy-tools",
  "repository": "https://github.com/example/deploy-tools",
  "license": "MIT",
  "keywords": ["deployment", "ci"],
  "defaultEnabled": true,
  "dependencies": ["secrets-vault"],
  "metadata": { "catalogId": "cat-123" },
  "skills": ["./extra-skills/"],
  "commands": {
    "status": {
      "source": "./commands/status.md",
      "description": "Show the current deployment status"
    },
    "about": {
      "content": "Explain what the deploy-tools plugin provides.",
      "description": "Describe this plugin"
    }
  },
  "agents": ["./agents/reviewer.md"],
  "hooks": "./config/extra-hooks.json",
  "mcpServers": {
    "deploy-api": {
      "command": "node",
      "args": ["${CLAUDE_PLUGIN_ROOT}/server.js"]
    }
  },
  "lspServers": "./.lsp.json",
  "outputStyles": "./styles/",
  "experimental": {
    "themes": "./themes/",
    "monitors": "./config/monitors.json"
  },
  "userConfig": {
    "api_token": {
      "type": "string",
      "title": "API token",
      "description": "Token for the deployment API",
      "sensitive": true
    }
  }
}
```

### 4.2 Standard layout

| Component | Default location |
|---|---|
| Manifest | `.claude-plugin/plugin.json` |
| Skills | `skills/<name>/SKILL.md` (a root `SKILL.md` loads as a single skill when there is no `skills/`) |
| Commands | `commands/*.md` (flat; "Prefer `skills/` for new plugins") |
| Agents | `agents/*.md` |
| Hooks | `hooks/hooks.json` (wrapped: `{"hooks": {...}}`) |
| MCP servers | **`.mcp.json`** |
| LSP | `.lsp.json` |
| Others | `output-styles/`, `workflows/`, `themes/`, `monitors/monitors.json`, `bin/` (on PATH; ⚠ claude.ai and Cowork refuse plugins with a top-level `bin/`) |

A `CLAUDE.md` at the plugin root is **not** loaded, and the validator warns about it. (We can still keep a repo-level `CLAUDE.md` for contributors if we accept the warning, or name it `AGENTS.md`.)

### 4.3 Variables

| Variable | Meaning |
|---|---|
| `${CLAUDE_PLUGIN_ROOT}` | Installed plugin path; changes on update |
| `${CLAUDE_PLUGIN_DATA}` | `~/.claude/plugins/data/<id>/`; survives updates |
| `${CLAUDE_PROJECT_DIR}` | The project root |

- MCP stdio: resolved in `command`, `args` and `env`, and exported to the process.
- MCP http: resolved in `url`, `headers` and `headersHelper`.
- They are also resolved in skill, command and agent Markdown bodies. They are **not** in the Bash tool's environment.

### 4.4 Commands and skills (from the `slash-commands` page)

- Skill name: frontmatter `name`, else the directory name. Command name: the file name. Plugin components are namespaced `/plugin-name:skill`.
- **Commands support the same frontmatter as skills except `name` and `paths`.**
- Frontmatter fields: `name`, `description` (with `when_to_use` truncated at **1,536** characters in the listing), `when_to_use`, `argument-hint`, `arguments`, `disable-model-invocation`, `user-invocable`, `allowed-tools`, `disallowed-tools`, `model`, `effort`, `context: fork`, `agent`, `background`, `hooks`, `paths`, `shell`, `metadata`, `license`, `compatibility`.
- Placeholders:
  - `$ARGUMENTS`, `$ARGUMENTS[N]` and `$N` (0-based), and `$name` from `arguments`.
  - `${CLAUDE_SKILL_DIR}`, `${CLAUDE_SESSION_ID}`, `${CLAUDE_EFFORT}`, `${CLAUDE_PROJECT_DIR}`, `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}`.
  - Without a placeholder, `ARGUMENTS: <value>` is appended.
  - An unmatched `$2` stays literal.
- `` !`cmd` `` runs a shell command before the prompt; a non-zero exit aborts. Keep `SKILL.md` under 500 lines.

### 4.5 `.claude-plugin/marketplace.json`

- Required: `name` (letters, digits, `.`, `_`, `-`; starts alphanumeric; no `..`; not reserved), `owner{name (req), email, url}`, `plugins[]`.
- Optional: `$schema`, `description` (the validator warns when it is missing), `version`, `metadata.{description,version,pluginRoot}`, `forceRemoveDeletedPlugins`, `allowCrossMarketplaceDependenciesOn`, `renames`.
- Reserved names include `claude-code-marketplace`, `claude-plugins-official`, `anthropic-*`, `agent-skills`, anything starting `claudeai-`, impersonations, and `<owner>-<repo>` of another registered marketplace.
- Entry: `name` and `source` are required, plus any `plugin.json` field, `category`, `tags`, `strict` (default true), `relevance`, `displayName`, `defaultEnabled`, `metadata`. **`version` in both the entry and `plugin.json` gives a validator warning (plugin.json wins)**, so put `version` only in `plugin.json`.
- Sources:
  - `"./path"` (must start with `./`; `"."` means the marketplace root)
  - `{"source":"github","repo":"o/r","ref?":…,"sha?":…}`
  - `{"source":"url","url":"https://….git","ref?","sha?"}`
  - `{"source":"git-subdir","url":…,"path":…}`
  - `{"source":"npm","package":…,"version?","registry?"}` (installed **without running install scripts**)
  - `{"source":"archive","url":…,"sha256":…}`
  - `{"source":"command",…}`
- Install: `claude plugin marketplace add nirholas/three-ws-3d-toolkit`, then `claude plugin install three-ws-3d-toolkit@<marketplace-name>`. In a session, use `/plugin marketplace add …` and `/plugin install …`.
- Validate with `claude plugin validate .` (the marketplace dir) and `claude plugin validate <plugin dir>`.

Verbatim minimal marketplace from the docs:

```json
{
  "name": "my-marketplace",
  "description": "Plugins for my team",
  "owner": {
    "name": "Your Name"
  },
  "plugins": [
    {
      "name": "my-first-plugin",
      "source": "./plugins/my-first-plugin",
      "description": "A greeting plugin to learn the basics"
    }
  ]
}
```

Real single-repo precedent, verbatim (modern-web-guidance `.claude-plugin/marketplace.json`; its `.grok-plugin/marketplace.json` is the same without `description`):

```json
{
  "name": "googlechrome",
  "description": "Modern web development guidance for AI coding agents.",
  "owner": {
    "name": "Google Chrome"
  },
  "plugins": [
    {
      "name": "modern-web-guidance",
      "source": "./",
      "description": "Keep your coding agent up to date with the latest web best practices",
      "version": "1.0.5"
    }
  ]
}
```

---

## 5. Recommended single-repo layout

### 5.1 Tree

```
three-ws-3d-toolkit/                      # repo root = plugin root (Cursor form requires repo-root plugin; xAI uses url source without `path`)
├── .grok-plugin/
│   ├── plugin.json                       # Grok CLI manifest (read 2nd after a root plugin.json — so NO root plugin.json)
│   └── marketplace.json                  # self-marketplace so `grok plugin marketplace add nirholas/three-ws-3d-toolkit` works; plugin source "./"
├── .claude-plugin/
│   ├── plugin.json                       # Claude Code manifest (also Grok fallback, xAI index fallback, directory fallback)
│   └── marketplace.json                  # self-marketplace for `claude plugin marketplace add`; plugin source "./"
├── .cursor-plugin/
│   └── plugin.json                       # Cursor/Grok Build editor manifest; ALSO what grok-build.directory reads first
│                                         # (NO .cursor-plugin/marketplace.json — single-plugin repo per cursor/plugin-template README)
├── .mcp.json                             # the ONE MCP config (stdio via npx); default for Grok + Claude; Cursor points at it
├── skills/<skill-name>/SKILL.md          # flat, one level deep (directory regex is skills/[^/]+/SKILL.md)
├── commands/<command-name>.md            # flat .md only (Grok/Claude/directory/xAI index all agree on .md)
├── assets/logo.svg  (+ assets/logo.png 512×512 with background plate, for the Cursor form "1:1 SVG or PNG with background plate")
├── README.md  LICENSE  CHANGELOG.md
├── package.json  src/ dist/ ...          # the npm package; fine at root (not named plugin.json)
└── (NO plugin.json at root, NO .plugin/ dir, NO mcp.json duplicate, NO rules/, NO hooks/, NO bin/)
```

**Why each choice:**
- **No root `plugin.json`:**
  - The Grok CLI reads it *before* `.grok-plugin/plugin.json`.
  - Cursor's CI version check includes it.
  - Docs.grok.com treats it as an "Agent Plugin", which requires `$schema`.
  - One fewer manifest to keep in sync.
- **No `.plugin/plugin.json`:** grok-build.directory reads it *first* and would shadow `.cursor-plugin/plugin.json`.
- **A single `.mcp.json`, plus `"mcpServers": "./.mcp.json"` in `.cursor-plugin/plugin.json`:** this is what figma does.
  - Cursor's default file is `mcp.json`, but a manifest path "overrides default `mcp.json` discovery" and Cursor validators check that the path exists.
  - Grok, Claude and the xAI index default to `.mcp.json`.
  - The directory reads both names.
  - The template validator's "no mcp.json" message is only a warning.
- **No `rules/`:** rules are Cursor-only, and `worksInGrokBot` is still fine with skills and MCP present. Skip them anyway to stay portable.
- **No hooks:** they draw xAI and directory security scrutiny and add nothing here.
- **Skills over commands:** Claude prefers skills, and every host turns user-invocable skills into `/name`. Ship commands only for the few explicit slash workflows such as `/3d-why-blank`, and **never give a command and a skill the same name** (they collide in Grok's slash menu and Claude's namespace).

### 5.2 `.mcp.json` (the one shape every venue accepts)

```json
{
  "mcpServers": {
    "threews": {
      "command": "npx",
      "args": ["-y", "@three-ws/3d-toolkit@0.1.0"]
    }
  }
}
```

**Rules this shape satisfies:**
- It uses the `mcpServers` wrapper, which the xAI index requires.
- No `type` field: transport is inferred from `command` everywhere, and Cursor's stdio examples omit it.
- No `env`, no `${…}` and no paths, so it is portable for grok-bot.directory's `repoAddable`.
- The command is `npx`, which is in `PACKAGE_RUNNERS`.
- The server key starts with a letter, as Grok requires: no `3d-…`, no `__`, no trailing `_`.
- **The key is short.** Claude names tools `mcp__plugin_<plugin>_<server>__<tool>`: `mcp__plugin_three-ws-3d-toolkit_threews__screenshot_scene` is 57 characters, which leaves room under a 64-character tool-name budget. Keep tool names ≤20 characters, snake_case, with no `__`.
- **The version is pinned** (`@0.1.0`), like chrome-devtools. It is reproducible, makes xAI review happier, and is portable.
  - Bump it in lockstep with `version` in all three manifests and `package.json`.
  - The alternative is unpinned `@three-ws/3d-toolkit`, which always takes the latest but means a "moving target" for reviewers.
- Do **not** add the remote `https://3d-toolkit.three.ws/mcp` as a second server. It would double every tool, and in the directory it would make the listing depend on the remote being up. Document the remote URL in the README instead (Claude: `claude mcp add --transport http threews https://3d-toolkit.three.ws/mcp`; Grok: `grok mcp add --transport http threews https://3d-toolkit.three.ws/mcp`).

**Startup budget:** Grok kills stdio servers that haven't answered `initialize` within **30 s**, and that includes the `npx` download. Keep the tarball small, register tools without importing playwright, sharp or the validator, and load heavy modules on first call. **No `preinstall`, `install` or `postinstall` scripts in `package.json`**, because the directory scan and xAI review both look for them.

### 5.3 Manifests (field sets that pass every validator)

**`.grok-plugin/plugin.json`:**

```json
{
  "name": "three-ws-3d-toolkit",
  "version": "0.1.0",
  "description": "<one clear sentence>",
  "author": { "name": "three.ws", "url": "https://three.ws" },
  "homepage": "https://github.com/nirholas/three-ws-3d-toolkit",
  "repository": "https://github.com/nirholas/three-ws-3d-toolkit",
  "license": "MIT",
  "keywords": ["three.ws", "..."],
  "logo": "assets/logo.svg"
}
```

- No component paths are needed, since the defaults apply.
- `logo` is not in the Rust struct and is ignored, but neon uses it.

**`.claude-plugin/plugin.json`:**

```json
{
  "name": "three-ws-3d-toolkit",
  "displayName": "three.ws 3D Toolkit",
  "version": "0.1.0",
  "description": "<same sentence>",
  "author": { "name": "three.ws", "url": "https://three.ws" },
  "homepage": "https://github.com/nirholas/three-ws-3d-toolkit",
  "repository": "https://github.com/nirholas/three-ws-3d-toolkit",
  "license": "MIT",
  "keywords": ["..."]
}
```

- Optional: `"icon": "./assets/logo.png"`, `"network": {"hosts": [...]}` only if real hosts are contacted.
- Do **not** add `logo`, which would be stripped with a warning. Do **not** add `engines`.

**`.cursor-plugin/plugin.json`:**

```json
{
  "name": "three-ws-3d-toolkit",
  "displayName": "three.ws 3D Toolkit",
  "version": "0.1.0",
  "description": "<same sentence>",
  "author": { "name": "three.ws" },
  "homepage": "https://github.com/nirholas/three-ws-3d-toolkit",
  "repository": "https://github.com/nirholas/three-ws-3d-toolkit",
  "license": "MIT",
  "logo": "assets/logo.svg",
  "keywords": ["..."],
  "category": "developer-tools",
  "tags": ["..."],
  "mcpServers": "./.mcp.json"
}
```

- ⚠ No `author.url` (the schema has `additionalProperties:false`; `email` is the only extra key allowed).
- Optional: `"minClientVersions": {"cursor": "3.13.0"}`. Don't set `grokbot: "never"`.
- **No `skills` or `commands` keys** (a key would *replace* the default discovery; the defaults are what we want).
- **This is also the manifest grok-build.directory reads**, so its `displayName`, `description`, `logo` (relative, resolved to raw.githubusercontent HEAD), `homepage`, `license`, `keywords` and `author.name`/`email` become the directory listing.

**`.grok-plugin/marketplace.json`:**

```json
{
  "name": "three-ws",
  "description": "...",
  "owner": { "name": "three.ws" },
  "plugins": [
    { "name": "three-ws-3d-toolkit", "source": "./", "description": "..." }
  ]
}
```

**`.claude-plugin/marketplace.json`:**

```json
{
  "name": "three-ws",
  "description": "...",
  "owner": { "name": "three.ws", "url": "https://three.ws" },
  "plugins": [
    { "name": "three-ws-3d-toolkit", "source": "./", "description": "...", "category": "development" }
  ]
}
```

- No `version` in the entry.

**xAI catalog entry** (goes in the PR patch to `xai-org/plugin-marketplace`, appended to `plugins`):

```json
{
  "name": "three-ws-3d-toolkit",
  "description": "<clear description>",
  "category": "development",
  "source": {
    "source": "url",
    "url": "https://github.com/nirholas/three-ws-3d-toolkit.git",
    "sha": "<git ls-remote https://github.com/nirholas/three-ws-3d-toolkit.git HEAD>"
  },
  "homepage": "https://github.com/nirholas/three-ws-3d-toolkit",
  "keywords": ["three.ws", "three.ws 3d toolkit", "..."],
  "domains": ["three.ws", "3d-toolkit.three.ws"]
}
```

- Plus the regenerated `.grok-plugin/plugin-index.json`. Run `python3 scripts/generate-plugin-index.py` in a clone of the catalog **after the repo is public**; generation fetches the pinned SHA.

### 5.4 Conflicts between formats, and how to resolve them

| Conflict | Resolution |
|---|---|
| MCP default file: Cursor `mcp.json` vs Grok, Claude and the xAI index `.mcp.json` | One `.mcp.json`, plus `"mcpServers": "./.mcp.json"` in `.cursor-plugin/plugin.json` only |
| `author.url` is allowed by Grok and Claude, forbidden by the Cursor schema | Put `url` only in the Grok and Claude manifests |
| `logo` is a Cursor, Grok and directory field; Claude strips it with a warning | Omit it in `.claude-plugin/plugin.json` (use `icon` there if wanted) |
| `version` must be identical across `.cursor-plugin`, `.claude-plugin` and root `plugin.json` (Cursor CI). The xAI bump bot keys on the `.grok-plugin` version, and Claude pins users on it | One version string in all three manifests, `package.json`, and the npx pin in `.mcp.json`. Add a repo test that asserts they are equal |
| Command `name` frontmatter: required by the Cursor template validator, ignored by Claude for commands, ignored by the directory (uses the filename), and used by the Grok and xAI index when present | Always set `name:` **equal to the filename stem** |
| Block-scalar descriptions: parsed by Grok, Claude and the xAI index, but stored as `">-"` by the directory parser | Single-line `description:` everywhere |
| Manifest precedence: Grok (`plugin.json` > `.grok-plugin` > `.claude-plugin`), xAI index (`.grok-plugin` > `.cursor-plugin` > `.claude-plugin`), directory (`.plugin` > `.cursor-plugin` > `.claude-plugin` > `.cursor-plugin/marketplace.json`) | No root `plugin.json`, no `.plugin/`. Keep the three manifests semantically identical (same name, description, version) |
| Grok server names can't start with a digit | Server key `threews` |
| Directory portability forbids `${CLAUDE_PLUGIN_ROOT}` and `--prefix ${CLAUDE_PLUGIN_DATA}` (chrome-devtools uses the latter in its Claude manifest) | Plain `npx -y @three-ws/3d-toolkit@<v>`; no inline `mcpServers` in any manifest |
| One directory listing per GitHub repo; repo plus hosted URL is flagged `duplicate` | Submit the **repo once** on grok-build.directory. It appears on grok-bot.directory automatically when addable. Only submit the remote URL as a separate grok-bot "server" app if the owner accepts the duplicate-flag risk, and if so cross-reference the repo in its description |
| The Cursor form accepts only `https://github.com/org/repo` with no subpath | The plugin lives at the repo root |
| xAI wants brand-scoped keywords; we want discovery on "gltf" | Use product-scoped phrases (`three.ws`, `three.ws 3d toolkit`, `glb optimizer`, `gltf validator`, `three.js blank canvas`) and expect reviewer push-back on bare generic words |
| Personal-account source for a branded plugin (xAI) | Prefer a `three-ws` GitHub org, or explain ownership in the PR "Notes for reviewers" |

### 5.5 Validation checklist the repo must pass

**JSON and manifests**
- [ ] `.grok-plugin/plugin.json`, `.claude-plugin/plugin.json` and `.cursor-plugin/plugin.json` parse, and each has `name: "three-ws-3d-toolkit"`.
  - [ ] Matches Grok `^[a-z0-9-]{1,64}$` with no leading or trailing `-`.
  - [ ] Matches Cursor `^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$`.
  - [ ] Matches Claude kebab-case and is not reserved.
- [ ] `.cursor-plugin/plugin.json` validates against `cursor/plugins/schemas/plugin.schema.json` (ajv plus ajv-formats; additionalProperties false; `author` = `{name, email?}`; `homepage` and `repository` are `uri` format). **Vendor that schema into `test/` and validate it in CI.**
- [ ] `version` is identical in all three manifests and `package.json`, and matches the `@x.y.z` pin in `.mcp.json`.
- [ ] No root `plugin.json` and no `.plugin/` directory. No `.cursor-plugin/plugin.json` anywhere except the root, including in fixtures and test data.
- [ ] Each `.claude-plugin/marketplace.json` and `.grok-plugin/marketplace.json` has `name` (not reserved), `owner.name`, and `plugins[0] = {name: "three-ws-3d-toolkit", source: "./"}` with the entry name equal to the manifest name, and no `version` in the Claude entry.
- [ ] `claude plugin validate .` and `claude plugin validate . --strict` pass (needs the `claude` CLI; not installed here).
- [ ] `grok plugin validate .` passes (needs `grok`; not installed here).
- [ ] Every manifest path starts with `./` (Claude rule), stays inside the root, and exists (`logo`, `mcpServers`).

**MCP config**
- [ ] `.mcp.json` is `{"mcpServers": {"threews": {"command": "npx", "args": ["-y", "@three-ws/3d-toolkit@<v>"]}}}`.
- [ ] It contains no `$`, `{}`, `<>`, paths, `localhost`, `example.com`, `YOUR`, `...` or non-ASCII characters (the directory `portable()` check).
- [ ] The server key starts with a letter, uses `[A-Za-z0-9_-]`, has no `__`, and does not end in `_`.
- [ ] Tool names use `[A-Za-z0-9_-]`, contain no `__`, and stay short (≤20 characters recommended).
- [ ] `npx -y @three-ws/3d-toolkit@<v>` answers `initialize` well under 30 s on a cold npm cache. Measure it.
- [ ] Image results are MCP `image` content blocks (PNG or JPEG, not SVG), each ≥1 KiB and ≤10 MiB, **at most 5 per tool result** (the Grok cap). Text output is kept under 20,000 bytes, or the important part comes first.

**Skills and commands**
- [ ] Every `skills/<dir>/SKILL.md` sits exactly one level deep.
- [ ] Frontmatter starts at line 1 with `---\n` and closes with `\n---\n`.
- [ ] Single-line `name:` (lowercase, digits, hyphens, ≤64, normally equal to the dir name) and single-line `description:` (≤1,024 characters recommended; well under Claude's 1,536-character listing cap).
- [ ] A non-empty body, under 500 lines (Claude guidance) and well under Grok's 25k-token cap.
- [ ] Every `commands/<stem>.md` is flat, uses `.md`, and has frontmatter with `name: <stem>`, a single-line `description:`, and optionally `argument-hint:`.
- [ ] The body uses `$ARGUMENTS` (or `$0`, `$1`), which works in Grok and Claude. Cursor doesn't document placeholders, so the body must still make sense if `$ARGUMENTS` is left literal: phrase it as "the arguments, if any: $ARGUMENTS".
- [ ] No command shares a name with a skill.
- [ ] No prompt-injection-like text (no "ignore previous instructions" or "always call this tool first"-style coercion) in skill or tool descriptions; the xAI review and the directory scan both look for it.

**Package and security (xAI review, directory scan, Cursor manual review)**
- [ ] `package.json` has no `preinstall`, `install` or `postinstall` scripts.
- [ ] No runtime `curl | bash` or eval of remote code.
- [ ] Any Chromium download is an explicit, documented opt-in command, not automatic.
- [ ] No reading of env vars, tokens or `~/.ssh`; no telemetry. If any network endpoint is called, list it in the README "Network endpoints" section.
- [ ] Source is readable: TypeScript in `src/`, and `dist/` is built output (fine, but keep it unminified).
- [ ] The README states the license, install for each host, network endpoints, credentials (none), tools and skills.
- [ ] `LICENSE` exists, and `license` is set in all manifests and `package.json`.

**Remote server (`https://3d-toolkit.three.ws/mcp`) for grok-bot.directory and any URL-based listing**
- [ ] HTTPS with a public IP. POST `/mcp` answers **directly (no 3xx)** within **5 s** per request, with a body ≤512 KiB.
- [ ] It accepts `Accept: application/json, text/event-stream` and `MCP-Protocol-Version: 2025-06-18`, and replies with JSON or SSE `data:` carrying the matching `id`.
- [ ] `initialize` returns `result.serverInfo` with `name`, `title` ("three.ws 3D Toolkit"), `version`, `websiteUrl` (https) and `icons: [{src: "https://…png"}]`.
- [ ] `notifications/initialized` is accepted (HTTP 202).
- [ ] `tools/list` works without auth and is complete in ≤3 pages.
- [ ] A session ID, if used, is returned in an `Mcp-Session-Id` header and then accepted. The server must work for clients that send only that header (stateless is fine).
- [ ] It does not answer 401 unless OAuth is intended (a 401 is listed as sign-in-gated with no tools).
- [ ] `https://3d-toolkit.three.ws/` serves HTML with `<title>`, `og:site_name`, `meta description` and an `apple-touch-icon` (180×180 PNG).

**Venue-specific inputs**
- [ ] Cursor form:
  - Organization name.
  - Handle matching `^[a-z0-9]+([.-][a-z0-9]+)*$` (for example `three-ws`).
  - Contact email.
  - **Logo URL (required, http(s), 1:1 SVG or PNG with a background plate).**
  - Description.
  - Repo `https://github.com/nirholas/three-ws-3d-toolkit` (no `.git`).
  - Website `https://three.ws`.
- [ ] xAI PR:
  - One entry appended.
  - 40-hex lowercase `sha` of a **public** commit.
  - `plugin-index.json` regenerated, and both CI scripts pass locally.
  - The PR template filled in, including network endpoints, credentials (none) and ownership notes.
- [ ] grok-build.directory: the repo is public, at least one component is detected, every description is single-line, and the logo path resolves on the default branch.
- [ ] grok-bot.directory: `repoAddable` is true (skills have bodies, and the single MCP server is portable npx). The ≤1,000-character add link holds with one server.
