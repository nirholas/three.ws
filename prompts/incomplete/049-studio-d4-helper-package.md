# `@three-ws/helpers`: one documented three.js helper package (controls, environments, contact shadows, 3D text, pinned HTML overlays, fit-to-bounds, staging) extracted from our viewers

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/049-studio-d4-helper-package.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/049-studio-d4-helper-package.md`.

**Priority:** P2 (Next) · **Area:** developer building blocks, npm packages · **Dev port:** 5049 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row D4 ("Helper set", Partial, M, Next)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/049-studio-d4-helper-package` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/049-studio-d4-helper-package`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5049 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/049-studio-d4-helper-package.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

Publishing to npm is owner-gated. This order builds, tests and packs the package and ends with the exact publish command as an owner step. It never runs `npm publish`.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "D4 " docs/3d-studio-roadmap.md

# Has the package landed?
ls packages/helpers/ 2>&1
npm view @three-ws/helpers version --cache /tmp/npm-cache 2>&1 | tail -2

# The pieces that live inside our viewers today
grep -n "^export" src/viewer/framing.js src/viewer/environment.js src/shared/cinematic-render.js src/render/studio-look.js src/render/index.js src/render/standards.js src/annotations.js src/viewer/lights.js
grep -n "OrbitControls\|_handleOrbitKeydown\|orbitBy\|dollyBy\|frameContent\|setFraming" src/viewer.js | head -20
ls public/scene-studio/fonts/
grep -rn "FlyControls\|PointerLockControls" src/ --include=*.js -l | head

# Who imports the pieces (they must keep working after extraction)
grep -rln "viewer/framing\|render/studio-look\|shared/cinematic-render" src/ | wc -l
grep -n "\"three\"" package.json
npm run audit:3d 2>&1 | tail -3
```

## What is known (re-verify)

- **The pieces exist but are scattered and internal** (checked 2026-12-18):
  - Fit-to-bounds framing: `src/viewer/framing.js` (`computeFramingExtent`, `computeFramingWidth`, `computeFitDistance`, `PAD_V`, `PAD_H`), used by `Viewer.frameContent()` and `setFraming()` in `src/viewer.js`.
  - Environment presets: `src/shared/cinematic-render.js` (`HDRI_PRESETS`, `HDRI_PRESETS_MOBILE`, `QUALITY_TIERS`, `detectQualityTier`, `applyCinematicDefaults`, `loadEnvironment(renderer, scene, preset)`) and `src/viewer/environment.js` (cube maps, 360 photo panoramas: `readPanoSource`, `loadPanoTexture`, `buildPanoLighting`).
  - Contact shadows: `updateGroundContactShadow(scene, target, existing, opacity)` in `src/shared/cinematic-render.js`.
  - Staging and the studio look: `src/render/studio-look.js` (`applyStudioLook`, `TONE_MAPPINGS`, `getStudioEnvironment`), `src/render/index.js` (`createRenderLoop`, `createFrameGovernor`, `handleContextLoss`), and the design tokens for 3D in `src/render/standards.js` (`STAGE`, lenses, damping; documented in `docs/3d-standards.md`; `npm run audit:3d` only lets the literal count go down).
  - Orbit controls with keyboard orbit and dolly: inside `src/viewer.js` (`OrbitControls`, `_handleOrbitKeydown`, `orbitBy`, `dollyBy`).
  - Pinned labels: `src/annotations.js` (`buildAnnotations`, `renderAnnotationCanvas`) draws annotation canvases; there is no general HTML overlay pinned to an object with occlusion.
  - 3D text: Scene Studio ships the helvetiker font (`public/scene-studio/fonts/helvetiker_bold.typeface.json`) for the editor's Add > Text; no shared helper.
  - Fly controls: none shared (verify with the grep above).
- **Packages** live under `packages/` (read `packages/README.md`): a non-private `package.json` publishes through `npm run publish:packages` (`scripts/publish-packages.mjs`, flags `--dry-run`, `--only <key>`, `--new`). `@three-ws/helpers` returned 404 on npm on 2026-12-18, so the name is free. The app pins `three` ^0.187.0.
- The roadmap wants this set usable by `<three-scene>` (D2) and the React package (D3). Neither depends on it existing, and this order does not depend on them.

## Tasks

1. **Package skeleton** `packages/helpers/`: `package.json` (`@three-ws/helpers`, 0.1.0, ESM with an `exports` map per helper for tree shaking, `sideEffects: false`, peer dependency `three` >=0.170 <0.200 after checking which APIs you use, Apache-2.0 like `packages/react`), `README.md`, `LICENSE`, `src/`, `test/`, a `build.mjs` (esbuild, like `packages/react/build.mjs`) emitting `dist/` plus `.d.ts` types. Add it to `packages/README.md`'s publishable table.
2. **Helpers** (each its own module, documented, no DOM access at import time):
   - `fitToBounds(camera, object, { padding, controls, animate })` built on the framing math moved from `src/viewer/framing.js`.
   - `createOrbitControls(camera, dom, opts)` with the damping and keyboard orbit and dolly from the viewer, and `createFlyControls(camera, dom, opts)` (WASD plus mouse look with pointer lock, touch drag fallback, speed from the standards).
   - `applyEnvironment(renderer, scene, preset | url | texture)` wrapping `loadEnvironment` and the panorama path, with the preset list exported.
   - `createContactShadow(scene, target, { opacity, blur, size })` built on `updateGroundContactShadow`, updating when the target's bounds change.
   - `createText3D(text, { font, size, depth, bevel, material })` with the helvetiker font shipped in the package (check the font's license and include it).
   - `pinHtml(object, element, { camera, renderer, occlude, offset })` (DOM overlay following an object, hidden when occluded by a depth-tested raycast or behind the camera), returning `dispose()`.
   - `stage(scene, { preset: 'studio' | 'product' | 'portrait' | 'night' })` that applies the look, lights and floor from `src/render/studio-look.js` and the standards in one call.
3. **One implementation:** move the shared math and logic into the package and make the app import it (via a relative import or a workspace entry in the root `package.json`, whichever the repo's build already supports cleanly) so there are not two copies. Behavior of `<agent-3d>` and every viewer must stay the same: keep the existing exports of `src/viewer/framing.js` and `src/shared/cinematic-render.js` as re-exports so no importer changes, and prove it with the existing tests (`grep -rl "framing\|cinematic" tests/` and run them) plus a before-and-after screenshot of the same model in `<agent-3d>`.
4. **Tests:** `node --test` per helper with real three.js objects (framing distances for known boxes, contact shadow follows bounds, text geometry bounds non-zero, `pinHtml` hides behind an occluder in a jsdom plus fake-camera projection test at the math layer); a Playwright example page `packages/helpers/examples/index.html` served on `5049` that uses every helper on one model and renders non-blank pixels.
5. **Pack:** `cd packages/helpers && npm run build && npm test && npm pack --dry-run --cache /tmp/npm-cache`, then `node scripts/publish-packages.mjs --dry-run --only helpers`.
6. **Docs:** `packages/helpers/README.md` (install, every helper with a copy-paste example) and a short `docs/helpers.md` linked from `docs/embedding.md`. Changelog entry.

## Definition of done

- [ ] `cd packages/helpers && npm test` passes.
- [ ] The app's existing framing and cinematic tests pass unchanged, and `npm run audit:3d` reports no increase.
- [ ] Before-and-after screenshots of the same GLB in `<agent-3d>` on `http://localhost:5049/` are pixel-close (state the diff measure you used), saved under `prompts/finish/_context/studio-shots/d4/`.
- [ ] The example page renders every helper (Playwright screenshot in the same folder).
- [ ] `npm pack --dry-run` and the publish dry run outputs are pasted in the report.
- [ ] Docs and changelog updated. Roadmap row D4 is ticked only after the owner publishes; until then add a dated `**Status:** built and packed, owner publish pending` line under this order's title and leave it in `prompts/incomplete/`.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Owner step (put it in the final batched message, never run it)

```bash
cd <three.ws checkout> && node scripts/publish-packages.mjs --only helpers
```

## Never blocked

| Blocker | Answer |
|---|---|
| Moving code risks the viewer | Move pure functions first, keep re-exports, and diff screenshots before every push. Anything stateful inside `Viewer` stays where it is and the package gets its own small implementation with a test. |
| The font's license is unclear | Use the three.js-distributed typeface font only with its license file; otherwise ship without a bundled font and take a font URL as a required option. |
| Workspace wiring breaks the root install | Use a relative import from the app into `packages/helpers/src/` instead, and note the choice. |
| Pointer lock in headless tests | Test fly controls' math (velocity from key state) in node; the browser check uses touch-drag mode. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/049-studio-d4-helper-package main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5049` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/049-studio-d4-helper-package`, log the state in the progress file, delete the ref later once the work is on main. |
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
