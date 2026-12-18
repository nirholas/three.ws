# Live inspector on any embedded scene: toggle with a shortcut, edit objects, lights and materials live, copy the changes as code

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/050-studio-d5-live-inspector-on-embeds.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/050-studio-d5-live-inspector-on-embeds.md`.

**Priority:** P2 (Next) · **Area:** developer building blocks, embeds · **Dev port:** 5050 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row D5 ("Live inspector on any embedded scene (toggle with a shortcut, edit and copy changes)", Gap, S, Next, "Built on R6")

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/050-studio-d5-live-inspector-on-embeds` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/050-studio-d5-live-inspector-on-embeds`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5050 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/050-studio-d5-live-inspector-on-embeds.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "D5 \|R6 " docs/3d-studio-roadmap.md

# R6's performance inspector: present or missing? (this order builds on it)
ls src/render/inspector/ 2>&1
grep -rn "mountInspector\|render/inspector\|addPane" src/ --include=*.js | head
grep -n "Inspector" src/render/README.md
git log --oneline -5 -- src/render/inspector/

# Any other inspector-like module to reuse instead of duplicating
grep -rln "renderer.info.render.calls\|info.render.calls" src/ | head
grep -n "inspector" src/element.js src/viewer.js | head

# The embed surfaces
grep -n "observedAttributes" -A 30 src/element.js | head -40
ls src/three-scene/ 2>&1
```

## What is known (re-verify)

- **R6 is a separate order** (`prompts/incomplete/013-studio-r6-performance-inspector-overlay.md` when it was written) that owns `src/render/inspector/`, the reusable performance inspector in the shared render kit. This order does not wait for it. If Step 0 finds `src/render/inspector/index.js` on main, build on it through its public API and change nothing about its behavior. If it is missing, create the minimal module at exactly that path with exactly this contract, so whichever order lands second finds it and extends it instead of writing a second one:
  - `src/render/inspector/index.js` exports `mountInspector(host, { renderer, scene, camera, backend?, getSelected?, hotkey? })` returning `{ show(), hide(), toggle(), visible, snapshot(), on(event, fn), addPane(id, { title, render(container, ctx) }), dispose() }`; `on('select', fn)` reports the object picked in the scene-graph tree; `addPane` is how this order adds its edit and copy pane.
  - `src/render/inspector/stats.js` (pure, no DOM): `rendererStats(renderer)` (draw calls, triangles, points, lines, programs or pipelines, geometries, textures; normalize WebGL and WebGPU names), `sceneSummary(scene)` (counts plus a tree of `{ id, name, type, visible, children }`), `estimateGpuBytes(scene)`, `createFrameTimer(size)` (mean, p95, max frame time, FPS).
  - `src/render/inspector/hotkey.js`: `bindInspectorHotkey(target, toggle, { code: 'KeyI', alt: true, shift: true })` matched on `event.code`, ignored while focus is in an input, textarea or contenteditable. Default shortcut **Alt+Shift+I**; `?inspect=1` opens it at load.
  - Documented in `src/render/README.md` under "Inspector". When you create the minimal version, implement only what this order uses (tree, selection, stats HUD, hotkey, `addPane`), with tests, and leave the frame-time sparkline and the render-loop hook to R6.
- **Embeds:** `<agent-3d>` (`src/element.js`, `docs/web-component.md`) renders through `Viewer` in `src/viewer.js` (WebGL2 or opt-in WebGPU through `src/renderer-factory.js`; the canvas can be replaced after a device loss, event `viewer-canvas-replaced`). Third-party sites embed it from `https://three.ws/agent-3d/<version>/agent-3d.js`. On another origin the inspector must be opt-in: the embedder sets the boolean attribute `inspector` (reuse it if R6 already added it). `<three-scene>` (`src/three-scene/`) may or may not exist; if it does, support it the same way.
- `src/shared/avatar-inspector.js` is an unrelated avatar info panel; do not reuse its name.

## Tasks

1. **Edit pane** `src/render/inspector/edit-pane.js`, added through `addPane('edit', ...)`: for the selected object, position, rotation (degrees) and scale with number fields and drag-scrub; visibility; for meshes, the material's color, emissive, metalness, roughness, opacity, wireframe; for lights, color, intensity, cast shadow; for the scene, environment preset, exposure and background where the host exposes them (`Viewer.setEnvironment`, tone mapping exposure). Every edit applies live and is recorded in a change log with the original value; "Reset" restores originals exactly.
2. **Copy changes** `src/render/inspector/diff.js` (pure): turn the change log into (a) element attributes when a change maps to a documented `<agent-3d>` or `<three-scene>` attribute (environment, exposure, camera orbit and target, background), (b) a JSON patch keyed by object path (`name` chain, falling back to index chain) for everything else, and (c) a JavaScript snippet that applies that patch after `agent:ready` using the element's public API. A "Copy" button for each form (`navigator.clipboard.writeText`, with a selectable textarea fallback when the clipboard is blocked in an iframe). Unit tests for each mapping.
3. **Wire into embeds:** `<agent-3d inspector>` lazily imports the inspector on the first shortcut press (no bytes until then), mounts it inside the element's shadow root, survives the canvas swap, and is off on other origins without the attribute. Same for `<three-scene inspector>` when that element exists. Document the attribute and the shortcut in `docs/web-component.md` and, if present, `docs/three-scene.md`.
4. **Safety:** edits never leave the visitor's browser and never persist; the pane says so in one line. No network calls from the inspector.
5. **Tests and proof:** Playwright `tests/e2e/embed-inspector.spec.js` on a page served at `http://localhost:5050/` with `<agent-3d inspector body=...>`: press Alt+Shift+I, select a mesh in the tree, change its color and position, copy the JSON patch, reload the page with the generated JS snippet added, and assert the same color and position are applied; also assert an element without the attribute ignores the shortcut. Screenshots at desktop and 400 px under `prompts/finish/_context/studio-shots/d5/`.
6. **Docs:** `src/render/README.md` "Inspector" gains the edit pane and copy formats. Changelog entry.

## Definition of done

- [ ] `npx vitest run tests/render-inspector*.test.js tests/embed-inspector*.test.js` passes (diff mapping, reset restores originals, hotkey rules).
- [ ] `npx playwright test tests/e2e/embed-inspector.spec.js` passes in SwiftShader.
- [ ] The lib build (`TARGET=lib npx vite build`) puts the inspector in its own lazy chunk: `dist-lib/agent-3d.js` grows by less than 2 KB (sizes before and after in the report).
- [ ] Docs and changelog updated; roadmap row D5 ticked (and R6 ticked only if this order created and finished R6's full scope, which it does not need to).
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| R6's module is missing | Create the minimal module at `src/render/inspector/` per the contract above. That is part of this order, not a blocker. |
| R6 lands mid-session with a different internal shape | Rebase, keep its public contract, move your pane onto its `addPane`, delete any duplicate code of yours. |
| Clipboard blocked inside a cross-origin iframe | Show the text in a selectable textarea with "Select all"; the test checks the textarea path too. |
| Shadow DOM styles leak | Put the inspector's styles inside the shadow root it mounts in; never a global stylesheet. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/050-studio-d5-live-inspector-on-embeds main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5050` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/050-studio-d5-live-inspector-on-embeds`, log the state in the progress file, delete the ref later once the work is on main. |
| You want to see it in production | Owner step. Put the deploy command (`deploy/oracle/up.sh` per `docs/ops/oracle-production.md`) in the owner message; never run it. |

## Report

End the session with exactly this, nothing else:

1. **Step 0 output:** the measured starting state in a few lines (what already existed, what was missing).
2. **Commits pushed:** each hash with its subject, and `git log threews/main --oneline -5`.
3. **Tests:** the commands you ran and their pass/fail summary; screenshots or recordings with their paths.
4. **Live vs main:** what is only on main (everything, until the owner deploys) and what `curl -s https://three.ws/api/version` reported.
5. **Owner steps (one batched list):** deploys, publishes or anything else gated, each with its exact command.
6. **Judgment calls:** one line each.
7. **Found, not fixed:** bugs outside this order's scope, with file paths.
