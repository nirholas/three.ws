# 045 studio E9: Script console and installable add-ons in Scene Studio

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/045-studio-e9-script-console-and-addons.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P2 (Next) · **Area:** Scene Studio, extensibility · **Size:** M · **Dev port:** 5045 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row E9 ("Script console and add-on API in the editor"; Today: "The Agent tab runs editor commands"; To do: "User script console; add-ons as installable packages")

The goal: a technical user opens a Console tab in `/scene`, types `scene.find('Chair').forEach(o => o.position.y += 1)` or a loop that scatters 200 rocks, and it runs as one undoable edit. They can save the snippet, and they can install an add-on (a small package with a manifest, a script and optionally a panel) from a URL or a file, which adds its own sidebar panel and menu commands. User code never runs with the person's three.ws session: it runs in a sandbox and talks to the editor only through a documented API.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-045` (not a branch) and delete it (`git push threews :refs/wip/studio-045`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree, so commit your own finished work promptly. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Testnets, forks and local validators are fine.
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a `--filter=blob:none` clone under `/tmp`, pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack.
- Public copy and policy promise only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- Never call Coinbase or xAI a "partner" (one engineer at each, a program membership).
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name); a bug inside one needs a failing test and the owner's yes before the fix is committed.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. Prove a migration on an isolated database (`scripts/lib/isolated-db.mjs`).
- No GitHub Actions. Any commit referencing a crypto project other than $THREE is a stop-and-ask.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs).
- Start a dev server only on this order's port: `npx vite --port 5045 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 045, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "045" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- src/scene-studio/
ls src/scene-studio/scene-api.js src/scene-studio/console* src/scene-studio/addons* 2>&1   # shared command layer or an earlier run
git show HEAD:src/scene-studio/agent-tab.js | grep -n "name: '\|runTool"
git show HEAD:src/scene-studio/remote-scene.js | head -30                 # why linked-scene scripts are stripped
grep -n "Content-Security-Policy\|frame-src\|sandbox" vercel.json server/index.mjs 2>/dev/null | head
npx vitest run tests/scene-studio-actions.test.js
```

## What is known (re-verify)

- **Agent tab** `src/scene-studio/agent-tab.js`: the model's tool calls (`list_objects`, `add_object`, `build_world`, `move_object`, `rotate_object`, `scale_object`, `set_material_color`, `delete_object`) run as real `editor.execute(Command)`s in `runTool(name, rawArgs)`, with a screenshot and version per mutating prompt.
- **Object scripts** (vendored `vendor/js/Script.js`, `Sidebar.Script.js`) are compiled with `new Function` on Play, which is why `src/scene-studio/remote-scene.js` strips scripts from scenes opened by `#file=` link, and why co-editing never syncs scripts (`docs/scene-studio-co-editing.md`, "Not shared, on purpose"). This order must keep that line: console code and add-ons are never run on the three.ws origin.
- Undo and history: `editor.execute(...)` with vendored commands in `src/scene-studio/vendor/js/commands/` (`MultiCmdsCommand` groups several into one undo step).
- Tabs are added in `src/scene-studio/main.js` with `sidebar.addTab(id, label, panel)`. The vendored editor ships CodeMirror and tern under `public/scene-studio/libs/` (loaded as classic scripts in `pages/scene.html`); reuse CodeMirror for the console editor rather than adding a new editor dependency.
- `src/scene-studio/scene-api.js` (the shared command layer other studio orders use: `describeScene`, `addToScene`, `setOnObject`, `removeFromScene`) does not exist yet (checked 2026-12-18). If Step 0 finds it, build on it; if not, create the smallest version at that exact path with tests and commit it on its own first, and make `agent-tab.js` use it so there is one implementation.

## Design (decided; record it in the doc)

- **Sandbox**: user code runs in an `<iframe sandbox="allow-scripts">` (no `allow-same-origin`, so an opaque origin: no cookies, no storage, no three.ws session), loaded from a small static page `public/scene-studio/sandbox.html` with its own strict CSP (`default-src 'none'; script-src 'unsafe-eval' 'self'` or the minimum that lets user code run; `connect-src` none by default). The page talks to the editor only through `postMessage` with a versioned RPC (`{ v: 1, id, method, params }`), checked on both sides (source window and shape).
- **API exposed to code** (`scene` object inside the sandbox, all async): `scene.list(query)`, `scene.get(uuid)`, `scene.add(spec)`, `scene.set(uuid, patch)`, `scene.remove(uuid)`, `scene.select(uuid)`, `scene.batch(fn)` (everything inside becomes one `MultiCmdsCommand` and one undo step), `scene.screenshot()`, `ui.toast(text)`, `log(...)`. Objects cross the boundary as plain JSON (uuid, name, type, transform, material fields), never as live three.js objects. Each call maps to `scene-api.js`.
- **Limits**: a run times out after 10 s (the iframe is torn down and recreated), at most 5,000 mutations per run, results and logs capped in size.
- **Add-on package**: a JSON manifest `{ id, name, version, description, author, entry, panel?, commands?: [{ id, label }], permissions: ["scene.read", "scene.write", "ui.panel", "network:<https origin>"] }` plus the entry script (and optional panel HTML), installed from an `https://` URL or a dropped `.zip`/folder, stored in IndexedDB per browser, listed in an Add-ons panel with enable, disable, update and remove. Permissions are shown before install; `network:` origins are added to that add-on's sandbox `connect-src` only. An add-on panel renders inside its own sandboxed iframe in a sidebar tab.

## Tasks

1. **Shared command layer** (only if missing) `src/scene-studio/scene-api.js` with `tests/scene-api.test.js`; switch `agent-tab.js` to it. Commit alone.
2. **Sandbox runtime**: `public/scene-studio/sandbox.html` + `public/scene-studio/sandbox-runtime.js` (inside the frame) and `src/scene-studio/sandbox-host.js` (in the editor: creates frames, validates messages, maps RPC to `scene-api.js`, enforces limits, tears down on timeout). Unit-test the host's validation and mapping with a fake `MessagePort`-shaped channel (pure function tests on message handling; real iframes in the browser test).
3. **Console tab** `src/scene-studio/console-tab.js` registered as `sidebar.addTab('console', 'Console', ...)`: CodeMirror editor, Run (Ctrl+Enter), output pane with logs, errors with line numbers, and the run's undo step label; history of the last 50 runs; saved snippets in IndexedDB; three built-in examples (scatter, rename by pattern, align to ground) that run as written.
4. **Add-ons**: `src/scene-studio/addons.js` (manifest validation, install from URL or file, IndexedDB store, enable and disable, permission prompt using the platform `Modal`, commands added to a "Add-ons" menu via a sibling module, panels as sidebar tabs). Ship one real example add-on in `public/scene-studio/addons/align-and-distribute/` (manifest, entry, panel) and install it in the browser test.
5. **Tests**:
   - `tests/scene-sandbox-host.test.js`: message validation (wrong source, wrong version, unknown method, oversized payload), `scene.batch` as one command, mutation cap, timeout handling.
   - `tests/scene-addons.test.js`: manifest validation, permission parsing, `network:` origin rules (https only), install, update, remove.
   - Playwright on `npx vite --port 5045 --strictPort` at `/scene`: run the scatter example, assert the object count and that one Ctrl+Z removes them all; assert `document.cookie` and `localStorage` are not readable from console code (the run reports a SecurityError); install the example add-on from its local URL and run its command. Screenshot.
6. **Docs**: `docs/scene-studio-scripting.md` (console, the API reference, limits, the security model, add-on manifest reference, how to build and share an add-on), linked from `docs/scene-studio.md`; modules in `src/scene-studio/README.md`; roadmap row E9 status and checkbox in `docs/3d-studio-roadmap.md`; `data/changelog.json` entry.

Commit after each of: task 1, task 2 with its test, task 3, task 4 with its test, tasks 5 and 6.

## Definition of done

- [ ] `npx vitest run tests/scene-sandbox-host.test.js tests/scene-addons.test.js tests/scene-api.test.js tests/scene-studio-actions.test.js` passes.
- [ ] The Playwright console spec passes, including the cookie and storage isolation assertion and the one-undo-step assertion.
- [ ] The example add-on installs and runs in the browser test.
- [ ] No user code path calls `eval` or `new Function` in the editor's own window (`grep -n "new Function\|eval(" src/scene-studio/*.js` shows only the vendored Play path).
- [ ] Roadmap row E9 shows **Have**.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 045 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| The site CSP blocks the sandbox frame | Allow only `/scene-studio/sandbox.html` as a same-origin frame for `/scene` in the response headers the server sets (find them in `server/index.mjs` or `vercel.json` routes); the frame itself stays opaque-origin through `sandbox`. |
| `unsafe-eval` in the sandbox CSP | It applies only inside the opaque-origin frame, which holds no session; state this in the doc. |
| An add-on registry or marketplace | Out of scope; install is by URL or file. Note a registry under "Found, not fixed" if useful. |
| The Agent tab tests depend on its old `runTool` internals | Keep `runTool`'s signature and behaviour; it now delegates to `scene-api.js`. |
| `/home` is full | `git worktree add /tmp/studio-045 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5045 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
| A deploy is needed to see it live | Owner step. Name `deploy/oracle/up.sh` per `docs/ops/oracle-production.md` in the one owner message. |
| An account, listing or human-only step | Build everything around it, write the exact click path into the doc, list it once in the owner message. |
| `npm test` is red in files you did not touch | One line under "Found, not fixed", then keep going. |

## Report

Your final message contains, in this order:

1. Step 0 output, summarized: what already existed on `main`, what you skipped because of it.
2. Commits pushed (`git log origin/main --oneline` for yours), one line each.
3. Test output: the exact commands and their pass counts, plus the browser check and its screenshot path.
4. What is live versus only on `main` (nothing is live until the owner deploys).
5. Owner steps, batched in one list (deploy, publish, anything only a human can do). Never the xAI key.
6. "Found, not fixed": bugs outside this order's scope, one line each with the file path.
7. For a partial run: the slice that shipped and the exact remaining list (the same list goes in the progress log).
