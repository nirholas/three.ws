# three.ws: agent ledger
Last run: 2026-12-14 · Status: in progress

## Project

three.ws gives AI agents a 3D body: rigged GLB avatars from text or a photo, the Forge (image and text to 3D), an LLM brain, Solana wallets, x402 pay-per-call APIs, MCP servers and SDKs. It is a 3.1 GB JavaScript monorepo (about 33,600 files): a Vite multi-page frontend (`pages/`, `src/`), one Node server (`server/index.mjs`) that serves the `api/**` handlers and reads its route table from `vercel.json`, GPU and CPU workers (`workers/`), and many published packages. Build: `npm run build` (Vite, 6 GB heap). Tests: `npm test` (vitest, then playwright). Rule checks: `npm run check:rules -- --paths <files>`. Production runs on the Oracle VM `three-ws-amd` behind a Cloudflare Tunnel (`docs/ops/oracle-production.md`). `CLAUDE.md` is the rulebook and overrides this ledger's checklist: no GitHub Actions, explicit-path staging, no em or en dashes, test-first bug fixes, and protected Forge lanes.

## Done

- 59961fb0b fix(wonder): a clean checkout failed `vite build` because commit 2a307af0 listed `pages/wonder.html` as an input without committing it. Added the page, `src/wonder/main.js`, `quiz.js`, `scenes/index.js`, `wonder.css` and `tests/wonder.test.js` (25 tests), and registered `/wonder` in `data/pages.json` and `STRUCTURE.md`.
- 903ea41d7 docs(pages): rebuilt the changelog, sitemap, llms and feature indexes. This also picked up the 2026-12-12 and 2026-12-13 entries that had never been built.
- (this commit) `tests/vite-inputs-exist.test.js`: fails when `vite.config.js` names an HTML input that is not in the tree, so this class of build break is caught by `npm test` instead of by a clean clone. Proven to fail with `pages/wonder.html` removed.
- (this commit) marketing/wonder-launch: launch kit with copy for X and parent/teacher communities, the claims the tests back, and a clip script. Loosened the scene-count test so adding a scene does not break it. Added this ledger.

## Verified

- `tests/wonder.test.js`: 25/25 pass against the full checkout (standalone vitest 3.2.7, Node 26.14.0). With `pages/wonder.html` removed the file fails, so it catches the original bug.
- Every HTML input named in `vite.config.js` now exists in the tree. The only missing one was `pages/wonder.html`.
- `/wonder` home page rendered in headless Chromium through a Vite dev server: four scene cards, correct layout, no console errors before the 3D step.
- `node scripts/check-rules.mjs` is clean on every changed file. Commit subjects follow the repo format.
- Secrets scan of the tracked tree: no `.env` files or private keys. The two PEMs under `public/cli/` contain no private key headers, no raw 64-byte key arrays are tracked, and every token-shaped string is a test fixture or a documented example.
- No outlook address appears in author or committer emails on main.
- `src/asset-studio/share.js` (the newest client code) reviewed for prototype pollution, URL injection and decompression abuse. No findings.

## Failed

- Exercising the 3D scenes in a browser: on this Cloud Shell, headless Chromium hangs on any WebGL page, even a bare three.js cube, under every GPU flag set tried. The tour, quiz highlighting and the scene drawing itself are covered by unit tests only. Check them by hand after deploy (steps in `marketing/wonder-launch/README.md`).
- Full `npm test` and `npm run build`: there was not enough disk (about 3 GB free on /tmp, 189 MB on /home) for the full dependency install. Run both on a machine with about 10 GB free.

## Skipped

- CI workflow: CLAUDE.md bans GitHub Actions.
- AGENTS.md, CLAUDE.md, llms.txt, CITATION.cff, SECURITY/CONTRIBUTING/CODE_OF_CONDUCT, server.json, glama.json, .well-known: all already present and maintained.
- `MonidHQ_2128934865928442306.mp4` (10.7 MB) and `result.json` in the root: committed at the owner's request (62d7b0cf0, a1ac75e4a), so left in place.
- Forge lanes: protected by the 2026-11-26 directive, and their GCP hosting is gone. Not touched.

## Awaiting owner

- Deploy so `/wonder` goes live: on the Oracle VM run `sudo bash /opt/three-ws/up.sh` (see `docs/ops/oracle-production.md`). Needs SSH access to `three-ws-amd`.
- After deploy, check the four scenes, the tour and the quiz on a phone and a laptop, then post the launch copy in `marketing/wonder-launch/README.md` from @trythreews.

## Backlog

1. (High impact, needs a machine with disk) Run the full `npm test` and `npm run build` and fix whatever fails. Nothing has run the whole suite since GCP builds stopped.
2. (High impact, medium effort) A health probe for Forge lanes: `/api/health` reports the sniper and KMS but not which image-to-3D lanes answer, so a dead lane is invisible.
3. (Medium impact, low effort) More Wonder scenes (bicycle, eye, wind turbine): one spec file each, checked by the existing tests.
4. (Medium impact, low effort) On-device read-aloud for the Wonder tour using `speechSynthesis` limited to voices with `localService === true`, so the no-network promise holds.
5. (Medium impact, medium effort) A demo-clip pipeline (image, then GLB, then turntable MP4) for social posts. It needs a host with working WebGL.

## Ideas for other repos

- `tests/wonder.test.js` "page keeps its promise" pattern: parse the page's HTML for every `src`/`href` the browser loads and assert all are same-site, plus import scanning for `fetch`/`sendBeacon`. Reusable for any privacy-promising page.
- `tests/vite-inputs-exist.test.js`: check that every Vite `rollupOptions.input` file exists. A missing input passes on the author's machine and fails on every clean clone.
