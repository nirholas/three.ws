# Studio S5: Compress a splat on save, host it on our storage, and share it as a page, a link and an `<agent-3d>` embed

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/035-studio-s5-compress-host-and-embed-splats.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/035-studio-s5-compress-host-and-embed-splats.md`.

**Priority:** P2. **Area:** Gaussian splats. **Dev port:** 5035. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row S5 ("Compress and publish a splat (small file, share link, embed snippet). Today: loads compressed formats. To do: compress on save, host on our storage, share page and `<agent-3d>` support for splats", size M, phase Next).

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-035` (not a branch) and delete it (`git push threews :refs/wip/studio-035`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5035 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `035` (S5), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.

**Live budget:** no generations, no GPU. Storage writes happen only against your local dev setup or a test bucket path; never upload test splats to production storage. Compression runs in the browser (and optionally in Node for API uploads).

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "S5 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
grep -rn "spz\|compress" src/splat-*.js src/splat-edit/*.js 2>/dev/null | head -20
grep -n "^export" src/splat-spark-cdn.js src/splat-files.js src/splat-avatar/detect.js
grep -n "splat\|\.spz\|\.ply" src/element.js src/viewer.js | head -20
grep -n "^export" api/_lib/r2.js api/_lib/asset-store/store.js api/_lib/asset-store/routes.js | head -20
ls api/splat* api/_lib/splat* 2>&1
cat deploy/oracle/storage.sh | head -30
npx vitest run tests/splat-files.test.js tests/splat-fetch.test.js tests/splat-viewer-page.test.js 2>&1 | tail -4
```

## What is known (re-verify)

- **Viewing:** `/splat` loads `.ply`, `.spz`, `.splat`, `.ksplat`, `.sog` by `?src=` or upload (`src/splat-viewer.js`, `src/splat-stage.js`, `src/splat-fetch.js` with a byte budget, `src/splat-files.js` naming and sniffing). Download today hands back the bytes as loaded: no compression step.
- **Embed:** `<agent-3d>` (`src/element.js`, `src/viewer.js`) renders splat **avatars** (`src/splat-avatar/detect.js` `hasSplatAvatarExtension`, `isGvrmUrl`), loading Spark from a pinned CDN copy at first use (`src/splat-spark-cdn.js`, `SPARK_VERSION = '2.4.0'`) so the embed bundle stays small. A plain splat scene URL in `src=` is not supported; confirm at Step 0.
- **Storage:** `api/_lib/r2.js` (`putObject`, `publicUrl`, `getObjectBuffer`), an S3-compatible store; production storage moved to an Oracle bucket (see `deploy/oracle/storage.sh` and `docs/ops/oracle-production.md`). A general asset store with roles and policy exists in `api/_lib/asset-store/` (`store.js`, `routes.js`, `policy.js`, `ingest.js`). Splat avatar storage: `api/_lib/splat-avatar-store.js`. Auth for anything that persists: `requireCreator` from `api/_lib/creator-account.js`.
- **SPZ** (Niantic, MIT) is the compact format: about 10x smaller than PLY with quantized positions, scales, rotations and colors. Spark reads it; check whether the installed Spark build also writes it.

## Tasks

1. **Compress.** `src/splat-convert/compress.js` (create `src/splat-convert/` if absent; another order may also add readers there, so check and extend): PLY, `.splat` or `.ksplat` in, SPZ out (Spark's writer if exposed, otherwise the published SPZ v3 layout plus gzip via `CompressionStream`), with options for spherical-harmonics degree to keep and an optional opacity cull, in a module worker with real progress. Report input and output bytes and a quality check (re-decode and compare centers and colors within quantization tolerance).
2. **Host.** `POST /api/splat-upload` (or the asset store's route, if it already accepts arbitrary model types: reuse beats a new table): signed-in creators upload a compressed splat (size cap, content sniffed by bytes, not by name), stored under a per-user prefix with a content hash name, returning `{ id, url, viewer_url, embed }`. If a new table is needed, write the migration with a fresh UTC timestamp, do not apply it, and list it as an owner step. Deleting your own splat works.
3. **Share page.** `/splat/:id` (or `/splat?id=`) loads the hosted splat with an Open Graph image (render a still on upload in the browser and store it alongside), title and author, and a Share panel with link, `<agent-3d>` snippet and iframe snippet, matching the existing "Embed this model" panel's look.
4. **Embed support.** `<agent-3d src="https://.../scene.spz">` (and `.ply`, `.splat`, `.sog`) mounts a splat scene through the same lazy Spark CDN loader the avatar path uses, with orbit controls, the poster, and the element's existing loading and error states. Detect by extension or sniffed bytes. Document the attribute behavior in `specs/EMBED_SPEC.md`.
5. **Save flow on `/splat`.** "Publish" in the viewer (and in the editor mode if `src/splat-edit/` exists): compress, show before and after size, upload, show the link and snippets. Signed-out users get the sign-in prompt the site already uses (`src/shared/upload-sign-in.js`).
6. **Tests.** `tests/splat-compress.test.js` (round trip within tolerance, size reduction on a real PLY), `tests/api/splat-upload.test.js` (auth, cap, sniffing, ownership, delete), element test for splat `src`, Playwright `tests/e2e/splat-publish.spec.js` against your dev server with a local storage target.
7. **Docs:** `docs/splat.md` (publish, share, embed), `specs/EMBED_SPEC.md`, `docs/api-reference.md`, changelog entry, tick S5.

## Definition of done

- `npx vitest run tests/splat-compress.test.js tests/api/splat-upload.test.js tests/splat-files.test.js` plus the element test pass; `npx playwright test tests/e2e/splat-publish.spec.js` passes.
- The report lists PLY vs SPZ sizes and decode times for three splats (the procedural sample plus two real files).
- Owner steps listed: any migration (file name), and the deploy.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-035*'` prints nothing.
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
| No storage credentials on this machine | Exercise the upload route against a local S3-compatible store or the code path's test double at the network boundary; never write to production storage. |
| Spark does not expose an SPZ writer | Implement the published SPZ layout; the round-trip test against Spark's reader is the proof. |
| The embed bundle would grow | Keep Spark on the lazy CDN path; check `agent-3d` bundle size before and after and report both. |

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
