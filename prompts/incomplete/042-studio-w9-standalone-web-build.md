# Standalone web build export: download any built scene or game as a zip that runs offline and installs as a PWA

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/042-studio-w9-standalone-web-build.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/042-studio-w9-standalone-web-build.md`.

**Priority:** P2 (Next) · **Area:** 3D studio, publishing · **Dev port:** 5042 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row W9 ("Export a built scene or game as a standalone web build (zip, PWA) and hosted link", Partial, M, Next)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/042-studio-w9-standalone-web-build` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/042-studio-w9-standalone-web-build`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5042 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/042-studio-w9-standalone-web-build.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "W9 " docs/3d-studio-roadmap.md

# Scene Studio's existing publish zip
grep -n "zipSync\|toZip\|jsdelivr\|app/index.html\|manifest\|serviceWorker" src/scene-studio/vendor/js/Sidebar.Project.App.js
ls public/scene-studio/app/
grep -n "zip\|publish\|Share" src/scene-studio/actions.js | head

# Scene Forge's hosting and downloads
grep -n "download\|glb\|usdz\|playLink\|encodeScene" src/scene-forge/main.js src/scene-forge/play.js src/scene-forge/live.js | head -20
grep -n "three/live\|three-live" scripts/copy-three-decoders.mjs | head

# Has a web-build export landed?
grep -rln "webmanifest\|web build\|standalone build" src/scene-studio src/scene-forge 2>/dev/null
ls src/shared/web-build/ 2>&1

# Optional runtime pieces a scene may need bundled (present or not)
ls src/shared/scene-components/ 2>&1
```

## What is known (re-verify)

- **Scene Studio already exports a zip** (`/scene`, vendored three.js r184 editor): `src/scene-studio/vendor/js/Sidebar.Project.App.js` builds it with `zipSync` from `three/addons/libs/fflate.module.js`, packing `editor.toJSON()` as `app.json`, the template `public/scene-studio/app/index.html` and `app.js` (a copy of `vendor/js/libs/app.js`; keep them in sync per `src/scene-studio/vendor/README.md`), and three.js builds fetched at export time from `https://cdn.jsdelivr.net/npm/three@0.${THREE.REVISION}.0/build/` (`three.core.js`, `three.module.js`, `three.webgpu.js`). The published page's EDIT button links back to three.ws/scene. It has no web app manifest, no service worker, no icons, and needs jsDelivr reachable at export time (checked 2026-12-18).
- **Scene Forge** hosts scenes at `/scene-forge/:id` and plays links at `/scene-forge/play#s=z:<deflate>` (`src/scene-forge/play.js`, `encodeScene` / `decodeScene` / `playLink` in `src/scene-forge/live.js`). The runtime is Google's `<three-live>` (Apache-2.0) served from `/three/live/` (`three-live-full.min.js`, `three-live-kits.min.js`, `three-live-ai.min.js`, the iframe sandbox page `three-live-sandbox.html`, and `xr/xr-live-full.min.js`), copied there by `scripts/copy-three-decoders.mjs`, not committed. Scene scripts run in an opaque-origin iframe sandbox; the sandbox page's route is the only place `unsafe-eval` is allowed. Scene Forge offers GLB and USDZ downloads but no runnable web build.
- The site itself has PWA pieces (`src/pwa/launch-files.js`, `src/pwa/protocol-link.js`) for three.ws; nothing for exported scenes.
- Desktop and mobile wrappers are explicitly "later" in the roadmap row: out of scope here.

## Tasks

1. **Shared builder** `src/shared/web-build/` (browser-side, fflate already in the app): `buildWebZip({ title, files, icon, startUrl, themeColor })` adds `manifest.webmanifest` (name, short_name, icons 192 and 512, `display: standalone`, `start_url: "./"`, theme and background colors), `sw.js` (precache every file in the zip by a content hash version, cache-first, clean old caches on activate; no network calls to any other host), the registration snippet, icons rendered from a capture of the scene canvas (scaled to 192 and 512 PNG, maskable safe zone), `README.txt` (how to host on any static host, how to open locally with `npx serve`), and `LICENSE-THIRD-PARTY.txt` listing every bundled runtime with its license text. Unit tests: manifest fields, the service worker's precache list equals the zip's file list, hashes change when content changes.
2. **Scene Studio:** a "Download web build (PWA)" item in the export menu (`src/scene-studio/actions.js`) that produces the editor's existing app bundle plus the PWA files. Serve the three.js builds from three.ws's own origin instead of jsDelivr at export time (copy `node_modules/three/build/*.js` into `public/scene-studio/three/` in `scripts/copy-three-decoders.mjs`, pinned to the installed version), so export works without a third-party CDN. Keep the vendored Publish button working; if you change `Sidebar.Project.App.js`, record it in `vendor/README.md`. When `src/shared/scene-components/` exists on main, bundle its runtime and the registered components into the zip as one ES module so physics, behaviors and audio keep working offline; when it does not, the zip is the plain player.
3. **Scene Forge:** a "Download web build" button on `/scene-forge/:id` and `/scene-forge/play` that writes a zip with `index.html` (a `<three-live>` element configured like `createLiveElement()` with the scene script inline as `<script type="text/three">`), the three-live runtime files the scene needs (plus `xr/` when the scene uses XR traits), the sandbox page, a `_headers` file and an `.htaccess` that give the sandbox page the same CSP the three.ws route gives it, and the PWA files from task 1. Bundling Google's Apache-2.0 files is allowed with their license and NOTICE included; include them.
4. **Offline proof:** a Node script `scripts/verify-web-build.mjs <zip>` that unzips into `/tmp`, serves it on a free port with a tiny static server, opens it in Playwright Chromium, waits for the service worker, goes offline (`context.setOffline(true)`), reloads, and asserts the canvas renders non-blank pixels. Run it on one export from each tool and keep the script for future use.
5. **Hosted link:** Scene Forge already has one. In Scene Studio, measure what the existing Share action returns (`src/scene-studio/actions.js`); if it yields a public URL that runs the scene, show it next to the download; if not, record that in the report under "Found, not fixed" rather than building a new hosting service here.
6. **Docs:** a "Web build" section in `docs/scene-studio.md` and `docs/scene-forge.md` (what is in the zip, how to host, offline behavior, licenses). Changelog entry.

## Definition of done

- [ ] `npx vitest run tests/web-build*.test.js` passes.
- [ ] `node scripts/verify-web-build.mjs <scene-studio-export.zip>` and `node scripts/verify-web-build.mjs <scene-forge-export.zip>` both print a pass, including the offline reload, for zips produced by Playwright clicking the new buttons on `http://localhost:5042/scene` and `http://localhost:5042/scene-forge/play#s=...`. Screenshots under `prompts/finish/_context/studio-shots/w9/`.
- [ ] `unzip -l` of each export shows `manifest.webmanifest`, `sw.js`, two icons, `README.txt`, `LICENSE-THIRD-PARTY.txt`, and no URL to jsdelivr or any non-three.ws host inside its files (`grep -r "https://" <unzipped dir>` reviewed, only documentation links).
- [ ] Chromium reports the unzipped build installable (manifest parsed with no errors through the CDP `Page.getAppManifest` call in the verify script).
- [ ] Docs and changelog updated; roadmap row W9 ticked (Status stays Partial if the Scene Studio hosted link is still missing, with the reason in the row).
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| `public/three/live/` missing locally | `node scripts/copy-three-decoders.mjs` after `npm ci` copies it. |
| A three-live file needed by a scene is not obvious | Load the scene in the dev server with DevTools network capture in Playwright and bundle exactly the files it fetched under `/three/live/`. |
| Service worker cannot register on `file://` | It never can. The README says to serve the folder; the verify script serves it over http. |
| Zip too large for the browser | Stream with fflate's async `Zip` API instead of `zipSync` and show progress tied to real bytes written. |
| The scene loads remote GLBs | Fetch them at export time into `assets/` and rewrite the URLs; if a host blocks CORS, say which asset stayed remote in the export dialog. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/042-studio-w9-standalone-web-build main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5042` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/042-studio-w9-standalone-web-build`, log the state in the progress file, delete the ref later once the work is on main. |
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
