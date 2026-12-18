# Studio S4: Merge several splats and meshes into one scene, in the splat viewer and in Scene Studio

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/034-studio-s4-mixed-splat-and-mesh-scenes.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/034-studio-s4-mixed-splat-and-mesh-scenes.md`.

**Priority:** P2. **Area:** Gaussian splats. **Dev port:** 5034. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row S4 ("Merge several splats and meshes into one scene: multi-asset scenes in the splat editor and in Scene Studio", size M, phase Next).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-034` (not a branch) and delete it (`git push threews :refs/wip/studio-034`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), run `git diff --staged` before each commit, never `git stash`, reset or revert files you did not change, re-read a file right before editing it, and commit your own finished work promptly. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: the test fails for the reported reason, then passes.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commit messages).
- Stop-and-ask gates (do everything else around them and batch every ask into ONE message at the end): production deploys, publishing packages or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and any commit whose diff references a crypto project other than $THREE.
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. When the checkout has no room, work in a worktree or a fresh `git clone --filter=blob:none` under `/tmp`, pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Own the stack: open-source code in our bundle or on our own servers. A new npm or pip dependency must carry a permissive license (MIT, BSD, Apache-2.0, ISC, MPL-2.0), be pinned, and be justified in the commit message.
- Public copy and docs promise only what the product really does. Every three.ws page honors Global Privacy Control.
- Production runs on the Oracle server `three-ws-amd`, deployed only through `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, and only by the owner. Nothing you push is live until the owner deploys; `curl -s https://three.ws/api/version` names the live commit. Say so in the report.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration gets a fresh UTC timestamp and is listed as an owner step.
- No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` plus every doc the change makes stale; run `npm run build:pages` after a changelog edit and stage what it regenerates).
- UI work meets a senior design review: hover, focus and active states, designed empty, loading and error states, keyboard accessible, usable at 400 px wide, verified in a real browser (headless Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader` when there is no GPU).
- Start a dev server only on this order's port: `npx vite --port 5034 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `034` (S4), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

**Live budget:** browser-only. No generations. Test assets: the procedural splat sample on `/splat`, splat files you write in tests, and public GLBs from `GET https://three.ws/api/forged`.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "S4 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
ls src/splat-scene/ src/splat-edit/ 2>&1
grep -n "^export" src/splat-stage.js
grep -rn "spark\|SplatMesh\|\.spz\|\.ply" src/scene-studio/*.js src/scene-studio/collab/*.js | head
grep -n "ObjectKey\|kind\|type" src/scene-studio/collab/doc-schema.js | head -20
grep -n "renderer\|WebGPU" src/scene-studio/vendor/js/Sidebar.Project.Renderer.js | head
npx vitest run tests/splat-viewer-page.test.js tests/scene-studio-environment.test.js 2>&1 | tail -4
```

## What is known (re-verify)

- **Splat side:** `/splat` (`pages/splat.html`, `src/splat-viewer.js`) shows one splat at a time through `src/splat-stage.js` `mountSplatScene(host, buffer, opts) -> { count, recenter, dispose, camera, controls, canvas, scene, mesh }`, Spark (`@sparkjsdev/spark`, a `SparkRenderer` added to a three.js `Scene`; splats are three.js objects, so meshes composite with them by depth in the same scene). WebGL2 only (`createRenderer` from `src/webgl-support.js`). An editor mode may exist in `src/splat-edit/` (roadmap row S3); reuse it if present, do not require it.
- **Scene Studio** (`/scene`): vendored three.js r184 editor (`src/scene-studio/vendor/`, never edited; sibling modules from `src/scene-studio/main.js`), imports through `src/scene-studio/loader.js` and `usd-import.js` with `AddObjectCommand`, autosave in IndexedDB, real-time co-editing over a Yjs document whose single schema is `src/scene-studio/collab/doc-schema.js` (objects, geometries and materials as JSON), Share through the "Embed this model" panel. The renderer can be switched between WebGL and WebGPU in Project settings (`vendor/js/Sidebar.Project.Renderer.js`); Spark needs WebGL2.
- GLB cannot carry splats in a way every viewer reads. Khronos has a draft splat extension (`KHR_gaussian_splatting`); check its status before using it, and never claim compatibility you have not tested.

## Tasks

1. **Scene manifest.** `src/splat-scene/manifest.js` (pure): a versioned JSON format `{ kind: "three-ws-scene", version: 1, items: [{ id, type: "splat"|"mesh", src, name, position, quaternion, scale, visible }], camera?, background? }` with `validateManifest`, `serializeScene`, and URL rules (only `https:` or same-origin, size caps). Shared by both surfaces.
2. **Splat viewer: many items.** On `/splat`, an "Add" menu (splat file or URL, GLB file or URL), a layers list (rename, show and hide, delete, reorder, focus), a transform gizmo per item (move, rotate, scale, with snapping), frame-all, and save or open the composition as a manifest file (download and upload; hosting is a different roadmap row). Each splat is its own Spark mesh under one `SparkRenderer`; meshes get the site's lighting from `src/shared/cinematic-render.js`. Keep `src/splat-viewer.js` changes to a mount call: `src/splat-scene/layers.js` owns the UI.
3. **Scene Studio: splat objects.** A sibling module `src/scene-studio/splat-import.js`: dropping or importing `.ply`, `.spz`, `.splat`, `.ksplat` or `.sog` adds a Spark splat object through `AddObjectCommand` (undo, outliner, gizmo all work), loading Spark lazily. Persist it by source URL (or a stored blob for a local file) in autosave and in the collab schema: add a `splat` object kind to `src/scene-studio/collab/doc-schema.js` with a schema version bump and a migration of older docs, so a co-editor sees the same splat. When the project renderer is WebGPU, show a notice that splats render with WebGL and switch or hide them honestly.
4. **Export rules.** GLB export from Scene Studio states clearly which splat items it leaves out; the manifest export includes them. If `KHR_gaussian_splatting` is usable with our loaders, add it behind a clearly labeled option with a round-trip test; otherwise document why not.
5. **Tests.** `tests/splat-scene-manifest.test.js` (validation, URL rules, round trip), `tests/scene-studio-splat-import.test.js` (command, undo, autosave serialization, collab schema migration), Playwright `tests/e2e/splat-mixed-scene.spec.js` in SwiftShader on both surfaces: one splat plus one GLB, move each, save, reload, same layout.
6. **Docs:** `docs/splat.md` (layers, manifest), `docs/scene-studio.md` and `docs/scene-studio-co-editing.md` (splat objects, schema version), changelog entry, tick S4.

## Definition of done

- `npx vitest run tests/splat-scene-manifest.test.js tests/scene-studio-splat-import.test.js` passes; `npx playwright test tests/e2e/splat-mixed-scene.spec.js` passes.
- Screenshots of a mixed scene on both surfaces at desktop and 400 px are in the scratchpad and listed in the report, with the frame time for 2 splats plus 5 meshes in SwiftShader.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-034*'` prints nothing.
- The progress-log entry is appended to `prompts/finish/_context/studio-PROGRESS.md` and pushed.
- This file is moved with `git mv` to `prompts/archive/` in its own closing commit, or carries a dated `**Status (YYYY-MM-DD):**` line naming the owner step that remains.

## Never blocked

| If this happens | Do this, do not ask |
|---|---|
| `/home` is full | Work in `/tmp` (a worktree or `git clone --filter=blob:none https://github.com/nirholas/three.ws`), `npm ci --cache /tmp/npm-cache`, push after every piece. |
| Push rejected (non-fast-forward) | `git pull --rebase`, re-run your tests, push again. Never force. |
| Another session edited the same file | Re-read it, re-apply your smallest diff, commit at once. |
| A test you did not touch is red | Show it red at Step 0. Fix it only if it blocks your own verification; otherwise name it under "Found, not fixed". |
| No GPU or no WebGPU in headless Chromium | WebGL: `--use-gl=swiftshader --enable-unsafe-swiftshader`. WebGPU: the software-adapter launcher in `scripts/lib/bench-browser.mjs` (`--adapter swiftshader`). |
| Verifying needs a production deploy | Not a blocker. Prove it with tests and your dev server, and list the deploy as an owner step with the exact `deploy/oracle/up.sh` command. |
| A worker is `unconfigured` in production | Build the path behind its env var, prove it by running the worker on this machine (or in a local container), and list hosting it on Oracle as an owner step. |
| The work seems to need a paid service, an account or a rented GPU | Stop-and-ask gate. Build everything around it and put the single ask in the final message. |
| An install fails for disk or network | Use `/tmp/npm-cache` (or `pip --cache-dir /tmp/pip-cache`), retry once, then record the failure and continue with what is installed. |
| A request answers 429 with a wait | Wait the stated time once. Never hammer. |
| The QA session is needed and expired | `npm run audit:web:login`. Never run `audit:web:provision` when `.env` already holds the pair. |
| Sorting several large splats drops the frame rate | Measure; use Spark's own multi-splat sorting and LOD; cap total splats with a clear message. |
| An older collab document has no `splat` kind | The schema migration handles it; a test proves an old document opens unchanged. |
| `docs/scene-studio-co-editing.md` does not exist | Put the schema note in `docs/scene-studio.md` instead. |

## Report

End the session with this, as short lists (no tables, no em or en dashes):

1. **Step 0:** the trimmed output, and what it showed already existed (and therefore was skipped).
2. **Commits pushed:** hash and subject of each, plus `git log origin/main --oneline -5`.
3. **Tests:** each command run and its pass or fail summary; measurements with numbers.
4. **Live vs main:** the commit production runs (`/api/version`) and the plain statement that nothing from this order is live until the owner deploys.
5. **Owner steps:** batched in one list, each with its exact command (deploys, migrations, hosting a worker, anything gated).
6. **Judgment calls:** one line each.
7. **Found, not fixed:** file and evidence for each.
8. **Progress log:** the entry you appended.
