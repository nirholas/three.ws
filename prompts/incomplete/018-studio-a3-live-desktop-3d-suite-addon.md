# 018 studio A3: Live link from the user's open Blender to any MCP agent

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/018-studio-a3-live-desktop-3d-suite-addon.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P1 (Now) · **Area:** integrations, `packages/blender-mcp` · **Size:** M · **Dev port:** 5018 (only if you serve a docs page locally) · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row A3 ("Agent drives the user's open desktop 3D suite: read the scene, add and change objects and materials, run code, screenshot the viewport, import library assets")

The goal: a person has Blender open with their own scene. They turn on "Live link" in the three.ws extension, and an agent in Claude, Cursor, Grok Build or any MCP client reads that open scene, adds and changes objects and materials, runs Python, imports three.ws catalog assets and Forge generations, and gets a real screenshot of the person's viewport back. Today the agent can only drive a headless copy of Blender; this order connects it to the one the person is looking at.

First desktop suite: Blender (open source, testable on this machine). Other suites (the Omniverse Kit extension in `integrations/nvidia/omniverse-kit-extension/`) reuse the same wire protocol later; write the protocol so they can, but do not build them here.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-018` (not a branch) and delete it (`git push threews :refs/wip/studio-018`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5018 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 018, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "018" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- integrations/blender/ packages/blender-mcp/
grep -rn "live_link\|LiveLink\|BLENDER_MCP_LIVE\|9876" integrations/blender/ packages/blender-mcp/ | head
git show HEAD:packages/blender-mcp/README.md | sed -n '78,95p'      # the live-session tool table
ls packages/blender-mcp/src/tools/session/
which blender || ls /tmp/blender*/blender 2>/dev/null               # a Blender to test against?
which Xvfb xvfb-run
(cd packages/blender-mcp && npm test 2>&1 | tail -15)
```

If a live link already exists, measure it against the Definition of done and finish only what is missing.

## What is known (re-verify)

- **Blender extension** `integrations/blender/three_ws/` (manifest `blender_manifest.toml`, id `three_ws`, version 1.1.0, Blender 4.2+, GPL-3.0-or-later): `__init__.py` (panels and operators), `three_ws_client.py` (the vendored Python Forge client), `capture360_*.py`, `ply_reader.py`. Tests in `integrations/blender/tests/` (`run_blender_tests.sh`, `blender_timer_test.py`, `blender_live_check.py`, pytest `conftest.py`). Listing steps: `integrations/blender/SUBMITTING.md` (submission is an owner step).
- **Headless MCP server** `packages/blender-mcp` (`@three-ws/blender-mcp` 0.6.0): runs `blender -b` per call. Its live session (`src/lib/session.js`, `runSessionJob` serializing jobs against one `.blend` file) exposes `get_addon_status`, `get_scene_info`, `execute_blender_code`, `look`, `search_assets`, `import_asset`, `generate_3d` in `src/tools/session/*.js`, with names matching `mcp-for-blender` so blender-kiln can drive it. `get_addon_status` reports `up_to_date: true` "since there is no add-on". Python side: `src/py/runner.py`. Tests: `packages/blender-mcp/test/*.test.mjs` (`live-session.test.mjs` runs a real Blender over stdio MCP and skips when none is installed).
- The README notes that `mcp-for-blender` needs the GUI with its add-on listening on port 9876. That port belongs to another project: do not reuse it.
- `integrations/README.md` lists every plugin; `npm run check:integrations` validates the listing packages.

## Design (decided; record it in the docs)

- **Add-on side**: a "Live link" toggle in the three.ws sidebar panel starts a server bound to `127.0.0.1` only, on a fixed default port (pick one unused by known Blender add-ons, configurable in preferences), driven by `bpy.app.timers` so every scene change runs on Blender's main thread. Newline-delimited JSON requests `{ id, token, op, args }` and responses `{ id, ok, result | error }`. A random token is generated per Blender session, shown in the panel with a Copy button and written to a mode-600 file (`<Blender user config>/three_ws/live_link.json` with port and token) so a local MCP server on the same machine can find it. Off by default; it stops when the toggle is off or Blender quits.
- **Ops**: `status`, `scene_info` (same fields and filters as the headless `get_scene_info`), `execute_code` (runs inside one undo step, `bpy.ops.ed.undo_push` before, and on exception rolls back with undo so the scene is unchanged, mirroring the headless guarantee), `add_object`, `set_object`, `set_material`, `import_asset` (catalog GLB or Poly Haven, same placement rules as the headless tool), `import_glb` (a Forge result), `viewport_screenshot` (the user's own 3D viewport: `bpy.ops.screen.screenshot_area` with a context override on the largest VIEW_3D area, or an offscreen draw of that view; return PNG bytes base64, capped size).
- **Server side**: `packages/blender-mcp` gains a live mode. When the live-link file exists and the port answers `status` with the right token, the session tools route to the add-on instead of a headless process; `get_addon_status` then reports `mode: "live"`, the Blender version and the open file name. `look` with `view: "viewport"` returns the user's viewport screenshot; the existing multi-view renders still work in live mode by rendering in the user's Blender without saving any camera or light into their scene. Env `BLENDER_MCP_LIVE=off|auto|required` (default `auto`). When the link drops mid-session, the tool answers with a plain error naming the toggle, never a silent switch to the headless file.
- Security: localhost only, token required on every request, the token never leaves the machine, and `execute_code` is labelled in the tool description as running Python inside the user's Blender. No remote host can reach the port.

## Tasks

1. `integrations/blender/three_ws/live_link.py`: the server, op table and main-thread queue as designed. Register the toggle, port preference and token display in `__init__.py` with small edits. Add the `network` permission line to `blender_manifest.toml` only if the manifest requires it for a loopback socket (check the Blender extension docs and say which in the README). Bump the extension version (minor).
2. `packages/blender-mcp/src/lib/live-link.js`: discovery of the live-link file, a client with per-request timeouts, reconnect on the next call, and the `BLENDER_MCP_LIVE` switch. Route `get_addon_status`, `get_scene_info`, `execute_blender_code`, `look`, `import_asset`, `generate_3d` through it when live. Bump the package version (minor) and its CHANGELOG if it has one.
3. **Tests**:
   - Python: `integrations/blender/tests/test_live_link_protocol.py` (pure parsing, token check, op validation, size caps; runs under plain pytest without Blender).
   - Real Blender: download a Blender 4.2 LTS or newer Linux build to `/tmp` if none is installed (official tarball from download.blender.org), run it with the GUI under `xvfb-run` with software GL (`LIBGL_ALWAYS_SOFTWARE=1`), enable the extension from the repo folder, turn the link on by script, and run `packages/blender-mcp/test/live-link.test.mjs` over a real MCP stdio connection: status, scene_info, add a cube, set its material, execute code that raises (scene unchanged), import a catalog GLB, viewport screenshot (assert a non-empty PNG of the expected size). Skips cleanly when no Blender can run, like `live-session.test.mjs`.
   - The existing `npm test` in `packages/blender-mcp` and `integrations/blender/tests/run_blender_tests.sh` still pass.
4. **Docs**: a "Live link" section in `integrations/blender/README.md` (turn it on, what an agent can do, the token, how to turn it off, the security model) and in `packages/blender-mcp/README.md` (live mode, env switch, tool behaviour differences, an MCP config example for Claude, Cursor and Grok Build); a row note in `integrations/README.md`; roadmap row A3 status and checkbox in `docs/3d-studio-roadmap.md`; a `data/changelog.json` entry.
5. Package the extension zip locally (`blender --command extension build` from the folder, or the command `SUBMITTING.md` names) and attach the path in the report; uploading to extensions.blender.org and `npm publish` of the MCP package are owner steps.

Commit after each of: task 1 with the Python tests, task 2, task 3 (real-Blender test), task 4.

## Definition of done

- [ ] `pytest integrations/blender/tests/test_live_link_protocol.py` passes.
- [ ] `node --test packages/blender-mcp/test/live-link.test.mjs` passes against a real GUI Blender under Xvfb (not skipped), output pasted in the report, viewport PNG saved under `test-results/`.
- [ ] `cd packages/blender-mcp && npm test` passes.
- [ ] `get_addon_status` reports `mode: "live"` with the link on and the headless mode with it off (both asserted).
- [ ] The extension zip builds locally and its version is bumped.
- [ ] Roadmap row A3 shows **Have** with "Blender first" in its Today cell.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 018 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| No Blender on this machine | Download the official Linux tarball into `/tmp` (about 350 MB); no install, no root. |
| No display | `xvfb-run -a` with `LIBGL_ALWAYS_SOFTWARE=1`. If the GUI still cannot start, run the protocol and ops under `blender -b` with a timer loop, prove the screenshot op on an offscreen render, and log the GUI-only gap. |
| `bpy.app.timers` do not fire in background mode | Expected. That is why the real test runs the GUI under Xvfb. |
| `screenshot_area` needs a window context | Use `bpy.context.temp_override(window=..., area=..., region=...)` on the largest VIEW_3D area; fall back to an offscreen draw of that view's matrices. |
| Publishing the extension or the npm package | Owner step. Write the exact commands into the owner message. |
| `/home` is full | `git worktree add /tmp/studio-018 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5018 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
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
