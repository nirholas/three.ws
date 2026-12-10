# Contributing to three.ws

Thanks for your interest in contributing. This guide covers everything you need to get started, from setting up a local environment to submitting a pull request that will get merged.

---

## Ways to Contribute

You don't have to write code to make an impact. Contributions take many forms:

- **Bug reports**: open a GitHub issue with clear reproduction steps
- **Bug fixes**: pick up an open issue and submit a PR
- **New features**: discuss the idea in an issue first, then implement
- **Documentation**: improve or extend these docs (typos count)
- **Skills**: build and share a new agent skill without touching core code
- **3D assets**: contribute to the Avatar Studio avatar library
- **Smart contracts**: improve the ERC-8004 contracts (requires prior security audit review)
- **Translations**: localize the UI for new languages

---

## Before You Start

1. **Read the README and CLAUDE.md.** The CLAUDE.md coding guidelines are enforced in code review: save yourself a round trip.
2. **Search open issues.** Someone may already be working on the same thing. If you find a related issue, comment to claim it.
3. **Open a discussion issue for significant features.** Before spending a week on a new subsystem, get a signal that it aligns with project direction. A quick "I'd like to implement X because Y, any concerns?" prevents wasted work.

---

## Development Setup

### Requirements

- Node.js 24.x (the repo's `engines.node` pins to this)
- A browser with WebGL 2.0 (Chrome, Firefox, Safari 15+, or Edge)

### Steps

```bash
# 1. Fork the repo on GitHub, then clone your fork
git clone https://github.com/YOUR_USERNAME/three.ws.git
cd three.ws

# 2. Install dependencies
npm install

# 3. Copy environment variables
cp .env.example .env.local
# Minimum required: DATABASE_URL, JWT_SECRET, and one chat provider key
# (GROQ_API_KEY, OPENROUTER_API_KEY, or ANTHROPIC_API_KEY)

# 4. Provision the database (requires DATABASE_URL to be set)
npm run db:bootstrap
# Runs core schema + indexer + delegations + migrations; idempotent.
# Do NOT apply api/_lib/schema.sql alone (it skips the migration-defined tables).

# 5. Start the development server
npm run dev
# App: http://localhost:3000
```

### Optional services

| Service | Purpose | Without it |
|---|---|---|
| Neon (Postgres) | Real test database | API routes that need DB will fail |
| An LLM provider key (Groq, OpenRouter, NVIDIA, Anthropic, or OpenAI) | LLM features | AI responses unavailable |
| Upstash Redis | Distributed rate limiting | Falls back to in-memory per-instance |

Most features work without the optional services. The app degrades gracefully, so basic 3D viewer work, skill development, and UI changes don't require any backend credentials.

For full backend setup (R2 storage, environment variables, and how the app is deployed), see the [Configuration Reference](configuration.md) and the [Deployment & Self-Hosting](deployment.md) guide.

---

## Project Structure

```
src/              - client-side JavaScript (agent system, viewer, UI)
api/              - serverless-style API handlers (Node.js, served by the Cloud Run container)
pages/            - HTML entry points for the multi-page app
public/           - static pages and assets
contracts/        - Solidity smart contracts (Foundry)
character-studio/ - avatar builder (separate React SPA)
packages/         - publishable packages (MCP servers and more)
sdk/, *-sdk/      - client SDKs
workers/          - GPU/background workers
specs/            - design specifications
docs/             - public documentation (served at three.ws/docs)
tests/            - unit and API tests
scripts/          - build and maintenance scripts
examples/         - working code examples (including skill templates)
```

Key source files:

```
src/
├── app.js           - entry point, URL params, drag-and-drop
├── viewer.js        - Three.js scene, camera, controls, GUI
├── validator.js     - glTF validation pipeline
├── environments.js  - HDR environment map definitions
└── components/      - vhtml JSX components (string-based, no virtual DOM)
```

See the [Architecture Overview](./introduction.md) for a deeper understanding of how these pieces connect.

---

## Coding Guidelines

The project follows the rules in [CLAUDE.md](../CLAUDE.md). These are enforced in code review, so read them before writing a line. The short version:

**Simplicity first.** Write the minimum code that solves the problem. No abstractions for single-use code. No "configurability" that wasn't requested. If your change is 200 lines and it could be 50, rewrite it before opening the PR.

**Surgical changes.** Touch only what your task requires. Don't "improve" adjacent code, fix unrelated formatting, or refactor things that aren't broken. Match existing style even if you'd do it differently. Every changed line should trace directly to the issue you're addressing.

**No speculative features.** Only build what was asked. A bug fix doesn't need surrounding cleanup. A new widget doesn't need a plugin system for hypothetical future widgets.

**Comments only when the WHY is non-obvious.** If the code's intent is clear from the names, don't add a comment. Never describe what the code does: describe why it does something surprising.

**Clean up your orphans.** Remove imports, variables, and functions that your changes made unused. Don't remove pre-existing dead code unless you were asked to.

**Three.js resource hygiene.** Any new `Geometry`, `Material`, or `Texture` must be disposed in `Viewer.clear()`. Any `URL.createObjectURL()` must have a corresponding `URL.revokeObjectURL()`.

**No new dependencies without discussion.** Keep the bundle small. Open an issue first.

**Browser compatibility.** Must work in Chrome, Firefox, and Edge. Safari support is best-effort.

---

## Running Tests

The test suite uses [Vitest](https://vitest.dev/) for source modules and API endpoints, plus [Playwright](https://playwright.dev/) for browser tests. `npm test` runs Vitest first and only proceeds to the Playwright stage when the unit suite is green.

```bash
# Run all tests (vitest, then playwright)
npm test

# Run a specific test file
npx vitest run tests/src/manifest.test.js

# Run API tests only
npx vitest run tests/api/

# Watch mode (re-runs on file changes)
npx vitest

# With coverage
npx vitest run --coverage
```

Format and verify before opening a PR:

```bash
# Auto-format (Prettier)
npm run format

# Check formatting + run production build
npm run verify
```

`npm run verify` runs the same Prettier check and production build the maintainers gate on before merging. Run it locally before opening the PR: a green `verify` is what reviewers expect.

---

## Publishing packages & standalone mirrors

Every package in `packages/` ships to up to three destinations: npm, the official
MCP registry (MCP servers only), and its own standalone GitHub repo. All steps are
idempotent and default to a safe dry run, so re-running after a network drop or a
rate limit picks up where it stopped.

Which lane a package is in is decided by the filesystem, not by a list someone has
to remember to edit. A directory holding a `server.json` is an **MCP server**;
everything else with a non-private `package.json` is a **library package**. Besides
`packages/`, the top-level `*-sdk` folders (`walk-sdk`, `avatar-sdk`,
`agent-payments-sdk`, `assistant-sdk`, ...) plus `sdk`, `x402-payment-modal`,
`mcp-server`, `mcp-bridge` and `robinhood/hood-mcp` are discovered the same way
(`topLevelPublishableDirs` in `scripts/lib/stale-packages.mjs`), so a new top-level SDK
is covered by both the publish lane and the stale check the moment its folder exists.
A top-level SDK's `--only` key is its directory name without `-sdk` (`--only walk`).

**1. Library packages → npm** (`scripts/publish-packages.mjs`):

```bash
npm run publish:packages:dry   # report what would publish, run the preflight
npm run publish:packages       # publish every version missing from npm
node scripts/publish-packages.mjs --new          # only never-published packages
node scripts/publish-packages.mjs --only forge   # one package, by directory name
```

Before publishing anything the script runs a preflight per package and refuses to
ship one that would land broken: a scoped package without
`publishConfig.access: "public"` (npm publishes it restricted and then 402s on a
free plan), a missing README or LICENSE, an `exports`/`main`/`bin` target that is
not on disk, or a `workspace:`/`file:` dependency that no installer could resolve.
It also refuses a package whose tarball would leave out its own entry point (a target
missing from the `files` list, or gitignored with no `files` list) unless its
`prepublishOnly`/`prepack` builds it; the checks live in
`scripts/lib/publish-preflight.mjs`. A package that builds at publish gets its own
dependencies installed first (`npm ci` from its lockfile), so npm builds each one before
it packs.
A blocked package exits non-zero; fix the manifest rather than skipping it.

**2. MCP servers → npm + the official MCP registry** (`registry.modelcontextprotocol.io`):

```bash
npm run audit:mcp          # validate every server.json (names, versions, descriptions)
npm run publish:mcp:dry    # report what would publish - no writes
npm run publish:mcp        # publish any package/version missing from npm or the registry
```

Auth: npm needs `npm whoami` to succeed or `NPM_TOKEN` set. The registry publishes
under the `io.github.nirholas` namespace and needs `MCP_REGISTRY_TOKEN`, or a
GitHub token for that account (`GITHUB_TOKEN`, or the PAT on the `origin` remote).
A token for a different account authenticates fine and is then rejected for that
namespace.

**3. Catching a published package that lagged its source** (`scripts/lib/stale-packages.mjs`,
run from either publish script):

```bash
npm run publish:stale   # or: node scripts/publish-mcp-servers.mjs --stale
```

A publish only happens when someone runs the commands above. If source keeps moving
after that run and nobody runs it again, npm quietly serves a stale tarball forever;
nothing else notices. `--stale` checks every publishable directory (library packages
and MCP servers alike): for each one it reads `npm view <name> time --json`, and if
the local `version` is already on npm, counts commits to that directory after the
publish timestamp that touch something other than `README.md`, `CHANGELOG.md`, or a
test file. A package with such commits is stale; the report prints the exact bump and
publish command for each one and the command exits `1` if anything is stale. A local
version npm has never seen is reported separately as "never published" rather than as
an error. It never calls `npm publish` itself.

**4. Standalone GitHub mirrors** - well over 100 directories in this monorepo also
live in their own public repo at `github.com/<owner>/<name>` (a read-only
mirror; the monorepo stays canonical). [`data/standalone-mirrors.json`](../data/standalone-mirrors.json)
is the single source of truth for "which directory is which public repo, in
which direction": every exporter (`sync-standalone-repos.mjs`,
`export-growth-satellites.mjs`, `build-awesome.mjs --standalone`,
`build-standalone-skill-repos.mjs`, `export-standalone-repos.mjs`) reads repo
names from it instead of hardcoding its own list. A `direction: "in"` entry
(the `robinhood/*` copies) is a reference copy of an external repo; no exporter
pushes those.

Each repo has exactly one owning exporter, the entry's `exporter` field. The
legacy package exporter `scripts/export-standalone-repos.mjs` (docs site,
`llms.txt`, `AGENTS.md`, citation) once picked its own names and created a
second public repo for about thirty packages (`three-ws-walk-sdk` beside
`3d-avatar-companion`, and so on). It now takes the manifest name and holds
any target whose path belongs to another exporter or has no entry; give a path
`"exporter": "standalone-repos"` to let it publish there.
`tests/export-standalone-repos.test.js` fails if a target's name drifts from
the manifest. The duplicates themselves are listed in
`data/retired-repos.json` and retired as described there.

`scripts/sync-standalone-repos.mjs` only **stages**; it never pushes and never
calls the GitHub API:

```bash
npm run sync:repos           # stage every manifest "sync" entry under dist/standalone-mirrors/
npm run sync:repos:check     # compare staged trees against the live repos; exits non-zero on drift
node scripts/sync-standalone-repos.mjs --only tty-avatar,x402-bridge
```

Each staged mirror also gets a `SECURITY.md` carrying a generated "Cryptography and
post-quantum readiness" section from a `pq-scan` of the staged tree; a source
`SECURITY.md` is kept and the section is appended or refreshed, and a hand-written
section (markers present) is left alone. `sync:repos:check` compares files by full
path and names the first difference beside each `DRIFT` line.

Each staged mirror is a fresh one-commit git repo whose message records the
source monorepo SHA (`Sync from three.ws@<sha>`), with `package.json`'s
`repository` field rewritten to point at the standalone repo and any stale
"All rights reserved" README footer or LICENSE replaced with the Apache-2.0
text this repo ships today. Files the package imports from outside its own
directory (shared engine modules under `src/`, a sibling package's source, a
test helper under `tests/`, a fixture read through
`new URL('../../../public/...', import.meta.url)`) are copied with everything
they import into `vendor/three.ws/` and the paths rewritten
([`scripts/lib/standalone-vendor.mjs`](../scripts/lib/standalone-vendor.mjs)),
and any npm package that vendored code needs is added to the mirror's
`package.json` at the version the monorepo pins. Nothing else in the snapshot
changes: the staged tree is otherwise byte-for-byte the source directory.

Every mirror must pass `npm install && npm test` on its own, outside the
monorepo. [`tests/standalone-mirrors.test.js`](../tests/standalone-mirrors.test.js)
enforces the rules that make that true: no package script reaches outside its
directory (`vitest run --root ../..`), every runner a `test`, `build` or
`typecheck` script calls is a declared dependency, every bare package the
package's own files import (tests and scripts included) is declared in its own
`package.json` rather than borrowed from the monorepo root's `node_modules`,
and a staged tree imports nothing outside itself. Name a monorepo fixture with
a literal `new URL('<relative path>', import.meta.url)` so the vendorer can
follow it; a path built with `join(root, ...)` is invisible to it. An import
that is genuinely optional (loaded in a `try`) is declared as an optional peer
through `peerDependenciesMeta`. A test that checks the package against the rest of the
monorepo (route tables in `api/`, a page under `pages/`) belongs in the root
`tests/`, not in the package. `sync:repos` finishes by
printing the exact `git push --force` command per mirror; publishing a mirror
is the owner's call, not this script's.

---

## Writing Tests

- **Unit tests** go in `tests/src/` for pure functions and source modules
- **API tests** go in `tests/api/` for endpoint behavior
- Test file names mirror source paths: `src/manifest.js` → `tests/src/manifest.test.js`
- Use Vitest's `describe` / `it` / `expect` pattern: no other test frameworks
- **Don't mock the database in API tests.** Use a real test database pointed at by `DATABASE_URL`. Mocking the DB has caused production bugs when migration behavior diverged from mocked behavior.

---

## Submitting a Pull Request

1. **Create a branch** from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```

2. **Make your changes**, following the coding guidelines above.

3. **Run the test suite:**
   ```bash
   npm test
   ```

4. **Format and verify:**
   ```bash
   npm run verify
   ```

5. **Commit** with a clear conventional message (see format below).

6. **Push to your fork:**
   ```bash
   git push origin feat/your-feature-name
   ```

7. **Open a PR** on GitHub against the `main` branch.

8. **Fill in the PR template**: what changed, how to test it, screenshots if the change is visual.

A core team member will review within 2 to 3 business days. Smaller, focused PRs get reviewed faster than large multi-concern changes.

---

## Commit Message Format

Follow [Conventional Commits](https://www.conventionalcommits.org/):

| Prefix | Use |
|---|---|
| `feat:` | New feature |
| `fix:` | Bug fix |
| `docs:` | Documentation only |
| `refactor:` | Code change that neither fixes a bug nor adds a feature |
| `test:` | Adding or updating tests |
| `chore:` | Maintenance: dep updates, config changes, build scripts |

Rules for the subject line:

- Imperative mood: "add" not "added", "fix" not "fixes"
- No period at the end
- Under 72 characters

Examples:

```
feat: add hotspot click animation to tour widget
fix: correct morph target decay rate for empathy emotion
docs: add AR guide to contributing section
test: add coverage for manifest normalization edge cases
```

---

## Contributing a Skill

Skills are the best way to extend three.ws without touching core code. A skill is a hosted directory of assets and a manifest: it runs in an isolated context and communicates via a defined message protocol.

1. **Use the template.** Copy `examples/skills/solana-wallet/` as your starting point: its `manifest.json`, `tools.json`, `handlers.js`, and `SKILL.md` demonstrate the minimal structure a skill needs.

2. **Build your skill.** See the [Skills documentation](./skills.md) for the full format, lifecycle hooks, and message API.

3. **Host it.** GitHub Pages, Vercel, Netlify, or any static CDN works. The URL just needs to be publicly accessible over HTTPS.

4. **Write a `SKILL.md`** documenting what your skill does, what permissions it requires, and how to install it.

5. **Share it.** Open a [GitHub issue](https://github.com/nirholas/three.ws/issues/new) announcing it, or list it on the platform's skill marketplace so agents can install it.

---

## Contributing to Avatar Studio Assets

The avatar asset library welcomes clothing, hair, accessories, and other character parts:

1. Use Blender with the base mesh template (documented in `/character-studio/README.md`).
2. Create your asset, staying within the vertex budget and UV guidelines described in the template.
3. Export as GLB following the naming conventions (also in the README).
4. Place the file in `/character-studio/public/<category>/`.
5. Add an entry to the asset manifest JSON in the same directory.
6. Submit a PR with at least one screenshot of the asset in context.

---

## Reporting Bugs

Open a [GitHub issue](https://github.com/nirholas/three.ws/issues/new) and include:

- Browser and OS version
- Steps to reproduce (numbered, specific)
- Expected behavior
- Actual behavior
- Console errors: screenshot or paste the full message
- A link to a GLB file that triggers the issue, if relevant

Check [existing issues](https://github.com/nirholas/three.ws/issues) before opening a new one to avoid duplicates.

**Security vulnerabilities:** Do NOT open a public issue. Follow the responsible disclosure process described in the [Security documentation](./security.md). Public disclosure of an unpatched vulnerability puts all users at risk.

---

## Getting Help

- **[GitHub Issues](https://github.com/nirholas/three.ws/issues)**: bug reports, concrete feature requests, design questions, and general "how does X work". Discussions are not enabled on the repository, so issues are the one channel.

Core team response times: typically 2-3 business days on GitHub. If a PR has been open for a week with no review, a polite bump on the PR is welcome.

---

## License

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](../LICENSE), the same license the repository ships under.

---

## Related

- [Configuration Reference](/docs/configuration): every environment variable and config file
- [Deployment & Self-Hosting](/docs/deployment): running the full stack yourself
- [Skills](/docs/skills): the skill format, lifecycle hooks, and message API
- [Security](/docs/security): responsible disclosure and the security model
