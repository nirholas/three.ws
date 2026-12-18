# Studio S3: An editor mode on /splat: select (box, sphere, brush), delete, crop, transform, color adjust, undo, and save the edited splat

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/011-studio-s3-splat-editor.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/011-studio-s3-splat-editor.md`.

**Priority:** P1. **Area:** Gaussian splats. **Dev port:** 5011. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row S3 ("Splat editor: brush, box and sphere select, delete, crop, transform, color adjust, undo. Editor mode on `/splat`", size L, phase Now).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-011` (not a branch) and delete it (`git push threews :refs/wip/studio-011`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5011 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `011` (S3), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.
- **This row is sized L.** If it cannot finish in one session, ship the usable, tested first slice named in Tasks, push it to main, log exactly what is left in the progress log, and leave this file in `prompts/incomplete/` with a dated `**Status (YYYY-MM-DD):**` line. Step 0 detects what already exists, so a later run of this same file continues where this one stopped instead of redoing it.

**First slice (ships first, pushed on its own):** Edit mode on `/splat` with box and sphere select, delete selection, crop to selection, undo and redo, and Save as `.ply`, all tested. **Then, in order:** brush select (screen-space radius, add and subtract), transform (move, rotate, scale a selection or the whole splat with a gizmo), color adjust (brightness, contrast, saturation, hue, opacity on a selection), Save as `.spz`, and selection invert and select-all.

**Live budget:** browser-only work. No server calls, no generations.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "S3 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
ls src/splat-edit/ 2>&1; grep -n "edit\|Edit" src/splat-viewer.js pages/splat.html | head -20
grep -n "export\|SparkRenderer\|SplatMesh\|PackedSplats\|createLodSplats" src/splat-stage.js | head -30
ls node_modules/@sparkjsdev/spark/dist/ 2>/dev/null | head; grep -o "class [A-Za-z]*Splat[A-Za-z]*\|SplatEdit[A-Za-z]*\|forEachSplat\|setSplat\|getSplat\|transcodeSpz\|SpzWriter" node_modules/@sparkjsdev/spark/dist/*.module.js 2>/dev/null | sort | uniq -c | head -30
grep -n '"@sparkjsdev/spark"' package.json; grep -n "SPARK_VERSION" src/splat-spark-cdn.js
npx vitest run tests/splat-viewer-page.test.js tests/splat-files.test.js tests/splat-hotspots.test.js tests/splat-keyboard.test.js 2>&1 | tail -5
```

If `src/splat-edit/` exists from an earlier run, read the progress log entry and continue from the first unfinished slice.

## What is known (re-verify)

- `/splat` is `pages/splat.html` plus `src/splat-viewer.js` (775 lines: load by `?src=`, upload or sample; idle, fetching, decoding, sorting, error states; HUD; download). It mounts through `src/splat-stage.js` `mountSplatScene(host, buffer, { fileType, fileName, flip, background, lod, maxSplats, onSorting, onContextLost, label })`, which returns `{ count, recenter, dispose, camera, controls, canvas, scene, mesh }` and owns the only render loop (`scene.setOnFrame` is the hook `src/splat-hotspots.js` rides). Renderer is Spark (`@sparkjsdev/spark` in `package.json`, `SparkRenderer` added to the scene, `createLodSplats` for big scenes) on WebGL2 via `createRenderer` from `src/webgl-support.js`. `src/splat-viewer.js` also hosts the hotspot timeline and a 360 backdrop.
- Helpers: `src/splat-files.js` (names, MIME types, `sniffSplatFileType`), `src/splat-fetch.js`, `src/splat-keyboard.js` (keyboard camera), `src/splat-capability.js` (WebGL2 detection), `src/splat-preview.js` (still preview without Spark). A PLY reader for splat scans exists at `src/splat-avatar/scan/ply.js`; the mesh-to-splat writer at `src/forge-studio/lab/mesh-to-splat.js` (`meshToSplatBuffer`) shows how we write splat bytes.
- Tests: `tests/splat-viewer-page.test.js`, `tests/splat-files.test.js`, `tests/splat-hotspots.test.js`, `tests/splat-keyboard.test.js`, `tests/e2e/splat-hotspots.spec.js`. Docs: `docs/splat.md`.
- Spark exposes the splat data on the mesh (packed splats with per-splat center, scales, quaternion, color and opacity); confirm the exact accessors at Step 0 from the installed build, and prefer its public API over reaching into internals.

## Tasks

1. **Data model.** `src/splat-edit/model.js`: wrap the loaded mesh's packed splats in an editable model with a `Uint8Array` selection mask and a `Uint8Array` deleted mask, plus a spatial index (a uniform grid or octree over centers) so selection on 1,000,000 splats stays under 100 ms on this machine's CPU (measure and report). Deleting hides by setting opacity to zero in the render data and marks the mask; Save drops deleted splats for real.
2. **History.** `src/splat-edit/history.js`: command objects with `apply` and `revert`, storing only changed indices and their prior values (never a full copy), a bounded stack, Ctrl or Cmd+Z and Shift+Ctrl or Cmd+Z, and toolbar buttons.
3. **Selection tools.** `src/splat-edit/select.js`: box (drag a screen rectangle; a splat is in when its projected center is inside and it is in front of the camera), sphere (a draggable, resizable sphere gizmo in world space), and later brush (screen-space radius painted over projected centers). Modes: replace, add (Shift), subtract (Alt). Visual feedback: selected splats tinted through Spark's per-splat color path, a live count in the HUD.
4. **Operations.** `src/splat-edit/ops.js`: delete, crop to selection (delete the rest), invert, select all, then transform (apply a Matrix4 to centers, rotate quaternions, scale scales) and color adjust (in linear space on the DC color, with opacity), each a history command.
5. **Save.** `src/splat-edit/write-ply.js`: the standard 3D Gaussian Splatting PLY layout (`x y z nx ny nz f_dc_0..2 [f_rest_*] opacity scale_0..2 rot_0..3`, binary little endian, logit opacity and log scale as the format expects), round-trip tested against the loader. Then `.spz` (use Spark's or Niantic's open SPZ writer if available in the installed build, else implement the published format). Download names from `splatDownloadName` in `src/splat-files.js`.
6. **UI.** An "Edit" toggle in the `/splat` toolbar that reveals a tool rail (Select box, Select sphere, Brush, Move, Rotate, Scale, Color), an operations bar (Delete, Crop, Invert, Undo, Redo, Save), keyboard shortcuts listed in a help popover, designed empty (nothing loaded), busy (saving a large file, with real progress) and error states, focus management, and phone width (touch drag for box select). Keep the code out of `src/splat-viewer.js` except a small mount call: `src/splat-edit/panel.js` exports `mountSplatEditor(scene, { host, fileName })` returning `{ dispose }`.
7. **Tests.** Vitest for model, history, select (projection math with a fixed camera), ops and the PLY round trip (`tests/splat-edit-*.test.js`); Playwright `tests/e2e/splat-editor.spec.js` in SwiftShader: load the procedural sample, box-select, delete, undo, crop, save, and reload the saved file to check the count.
8. **Docs:** an "Editing" section in `docs/splat.md`, changelog entry, roadmap S3 updated (ticked only when every tool above ships).

## Definition of done

- First slice: `npx vitest run tests/splat-edit-*.test.js tests/splat-viewer-page.test.js` and `npx playwright test tests/e2e/splat-editor.spec.js` pass, and the 1,000,000-splat selection time is in the report.
- Full row: brush, transform, color adjust and `.spz` save also pass their tests and the e2e covers one of each.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-011*'` prints nothing.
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
| Spark offers no public per-splat write API in the installed version | Rebuild the packed splats from the edited arrays and swap the mesh (measure the cost); do not patch `node_modules`. |
| A big scene uses Spark LOD splats (`createLodSplats`) | Edit the source splats, then rebuild LOD once on leaving edit mode; disable LOD while editing and say so in the HUD. |
| SwiftShader is too slow for a 1,000,000-splat e2e | Use the procedural sample in e2e and measure the large case in a Node vitest on the CPU model and index only. |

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
