# Open queue completion audit, 2026-12-04

Every open order in `prompts/finish/` (122 files) and `prompts/awaiting-owner/` (105 files) was checked against the committed code, the tests, git history and the live site. The baseline was the [2026-11-27 audit](queue-audit-2026-11-27.md). Status lines in the orders were treated as claims to check.

- **Production** serves `85093ca87`, deployed 2026-12-04 (`GET https://three.ws/api/version`, revision `three-ws-api-00019-rkg`, project `three-ws`). The last audit saw `f0eed584f`, so every group-A "needs one deploy" order from 2026-11-27 now has its code live.
- **Local `main`** was at `ab910011a` (3 commits ahead of production, all deploy tooling).
- **Method:** 7 read-only audit passes (5 over `finish/`, 2 over `awaiting-owner/`). Each read the order's tasks and definition of done, then looked for implementing code, cited commits, targeted test runs, changelog and doc rows, public GETs, and read-only `gcloud run services describe` for env presence (names only).
- **Re-checked by the main session:** the 5 red test files (run at HEAD), the DONE orders' commits being ancestors of `85093ca87`, the forged region header on production, and the `healthz` subsystems.
- **Not checked:** the production database, browser walks, anything that POSTs or generates. Verdicts that depend on those say so.

## Verdicts

`finish/` (122):

- DONE: 6 (124, 125, 126, 127, 200, 458). Archived with this audit.
- MOOT: 1 (184: the deploy it was written to prepare has happened). Archived with this audit.
- CODE-DONE/OWNER: 10 (187, 204, 205, 451, 456, 702, 744, 907, 942, 977). These belong in `awaiting-owner/`.
- PARTIAL: 66.
- NOT-STARTED: 39.

`awaiting-owner/` (105):

- DONE: 0.
- LIVE-NEEDS-CHECK: 20. The code is live in `85093ca87`; only a browser, signed-in, generating or DB check is left: 105, 108, 109, 111, 113, 114, 117, 120, 121, 122, 169, 715, 731, 736, 741, 748, 755, 765, 949, 965.
- STILL-OWNER: 84. The owner step has not happened (worker not deployed, env var absent, wallet unfunded, listing or decision pending).
- REGRESSED: 1 (764: the typed-error conversion its status calls "written and tested" is not in the tree; 18 bare `new Error(` remain in `solana-agent-sdk/src`).

## Fix these first (verified defects)

1. **Region-restricted engines can be unlocked with a forged header on production.** `GET /api/forge?territory=1` returns `country_resolved:false` with `hunyuan3d`, `huggingface` and `modly_hunyuan` restricted. The same GET with `X-Client-Region: ZZ` returns `country_resolved:true` and `restricted_backends:[]`. The load balancer does not yet set `X-Client-Region:{client_region}` (order 119), so the API trusts a client-supplied copy. Until the owner sets that header, the server should not honour an inbound `X-Client-Region` at all (fail restricted).
2. **Four test files fail at HEAD, 52 tests** (`npx vitest run`, re-run by the main session):
   - `tests/forge-ar-links.test.js`, 4 of 31 (order 142): the Android Scene Viewer intent lacks the Google app package, `planArLaunch` does not land Android on `/ar/view`, and the USDZ is not grounded.
   - `tests/forge-batch-fairness.test.js`, 12 of 13 (order 146): `7d44258fff` committed the test; `api/forge-batch.js` has not changed since 2026-11-20.
   - `tests/api/forge-scene-objects.test.js`, 17 of 40 (order 159): `5f6aa808da` changed `api/_lib/forge-objects.js` and the test but not `api/forge-scene-objects.js`.
   - `tests/teams-forge-end-states.test.js`, 19 of 24 (order 155): test-only commit, sources unchanged.
3. **A fifth red file, and two helpers nothing calls.** `tests/api/a2f-fallback.test.js` fails 18 of 27 (re-run for this audit) because `api/a2f.js` never imports `api/_lib/a2f-fallback.js` (order 157, `bed80158c6`), so production `/api/a2f` has no lip-sync fallback despite the commit message. `api/_lib/garment-request.js` (`0fa10bca7d`, order 158) is imported by nothing. All of these, and defect 2, come from the 2026-11-27 19:35 UTC commit batch, which landed tests and helpers without the handler changes that wire them. The likeliest cause is an uncommitted diff swept away in the shared index.
4. **Shipped placeholder:** `docs/forge-photo-prep.md:88` is the literal text `MEASUREMENT_SECTION` (orders 123 and 809).
5. **Docs that point at nothing:** `distributions/winget/README.md` installs from `distributions/winget/manifests/...`, which is not in the repo, and `data/agent-cli-releases.json` has an empty `releases` object (order 837).
6. **Live page contradicting live state (unchanged since 2026-11-27):** `/insta360` shows four "Live" badges while `GET /api/pano-scene` returns both lanes `false` (orders 337, 346).
7. **Health reads "down" for crons switched off on purpose.** Since 2026-12-03 `api/_lib/cron-profile.js` defaults to `CRON_PROFILE=essentials`, so `mcp-probe` and the agent indexer no longer run. `healthz` reports `mcp_probe` and `agent_index` as down ("the cron is not running") instead of saying the profile holds them off. The scheduler tick itself runs every minute in `three-ws` and returns 200.
8. **Rule conflicts inside orders:** 751 task 3 and 942 (reorder or promote Forge lanes) conflict with `docs/ops/forge-protected-lanes.md`; 859 task 5 asks for an admin view, which the owner's no-admin-pages rule forbids (use a local CLI); 861 and 863 propose min-instance changes that collide with the 2026-11-25 spend cut; 457's script and doc still tell the reader to install a production xAI key.
9. **Status lines that contradict reality:** 124 to 127, 187, 205 and 451 still say "not yet in production" (they are live). 200 cites four shas that are not in history (real: `483f343905`, `0424659760`, `609eadf8cb`, `3c2dec6560`). 943 says only the GPU deploy remains, but the lane is deployed and fails 9 of 11 jobs. 907 says the bot is online; `healthz` says the host is gone (spend cut). 918 lists spectator chat and hot-streak push as unshipped; both shipped in `a92fc37f81`. 965 and 782 cite rewritten shas. 970 says "UNCOMMITTED"; it is committed and live. 262's latest status (38 locales) predates the 84 now listed. 117, 540, 605, 708 and 724 have no status line at all.
10. **Missing progress file:** orders 887 to 899 write to `prompts/finish/_context/realism-PROGRESS.md`, which does not exist.

## finish/: what remains per order

### Forge hardening (110 to 187)

- 110 failover truth table and the four untested failure shapes; the counted all-lanes-failed error; per-lane health payload.
- 112 limiter inventory, limit-size report, shared tool bucket test, changelog.
- 123 bench numbers into `docs/forge-photo-prep.md`, four-photo walkthrough, changelog.
- 128, 130, 131, 133, 134, 135, 136, 139, 140 code and tests landed 2026-11-27 with no changelog or docs entry; each also owes its recorded live walk. 133, 134 and 136 include worker changes that need a worker deploy.
- 137, 138, 141, 143, 147 not started.
- 142 fix the 4 red AR tests, then device emulation and changelog.
- 144 creations walk, undo and confirmations, honest failed rows, paging, anonymous claim.
- 145 hostile-text, comment-limit and report tests; removed-model cache purge; `docs/forged.md` correction.
- 146 implement batch fairness (the red test describes it).
- 148 recorded-file inspection, no-recorder fallback proof, showcase states.
- 149 live template run with timings, browser check, changelog.
- 150 drift guard between `src/forge-studio/` and `src/forge-*.js`.
- 151 entry-point hand-off test and audit.
- 152 per-error-class structured-answer test, client-budget test, inventory.
- 153 contract test with Idempotency-Key races, docs versus OpenAPI diff, CORS.
- 154 port ledger and drift guard for the ChatGPT clone.
- 155 implement the Teams end states (red test).
- 156 NIM address and bearer isolation test, not-connected browser pass.
- 157 wire `a2f-fallback.js` into `api/a2f.js`.
- 158 wire `garment-request.js` into `api/garment-forge.js`, fit-rule tests.
- 159 wire the error classes into `api/forge-scene-objects.js`.
- 160 run `scripts/forge-state-gallery.mjs`, commit the ledger, fix findings.
- 161, 162, 163, 171, 172, 174, 175 not started (175 now has three red files to triage).
- 164 framing sweep beyond deep props.
- 165 per-locale Forge string coverage test, RTL check.
- 166 test pinning the served `/forge` JSON-LD, old-name report, sitemap and social checks.
- 170 health reason contract tests, idle-lane and freshness states.
- 173 per-lane finalize tests, poll versus cron race, completion parity.
- 178 capacity arithmetic in a durable doc, safe-load-test doc, status line. Otherwise done.
- 179 rule-based fallback rewrite, fallback test, Studio unification.
- 180 `docs/forge-off.md`, next-event path.
- 181 local bridge foreign-origin refusal test, link status report.
- 182 background budget module and test, health state, docs.
- 183 fleet table, catalog bound to real worker answers.
- 185 territory coverage test that fails on an undecided new lane (see defect 1 for the live gap).
- 186 race test, account-scoped keys, idempotency on the other generation paths.
- 187 CODE-DONE/OWNER: one `npm run forge:funnel -- --days 7 --requests` run.

### Twin, i18n, console, insta360, grok-fix, MCP, mobile

- 204, 205 CODE-DONE/OWNER: fps measured on real hardware (GPU laptop, physical phone).
- 262 finish `am` (693 untranslated keys), the small gaps in 59 locales, 858 empty values; `npm run i18n:lint` reports 1282 problems.
- 275 run the console sweep (last doc 2026-09-09) and fix.
- 337 combined-image verify build, record digests in `deploy/insta360/images.json`.
- 347 contract audit table, GPU verify report, launch doc `[RESULT:` markers, campaign close.
- 451 CODE-DONE/OWNER: the local-key `e2e:xai-mcp` proof only; production tool schemas are clean.
- 452 final assembly of the repost thread (posting is the owner's).
- 454 not started: the shared tool-schema portability module and sweep test.
- 456 CODE-DONE/OWNER: the `--prod-env` judging pass.
- 457 reword the script and doc to the no-key rule, then run the column with the local key.
- 702 CODE-DONE/OWNER: `npm publish` both packages, then `publish:mcp`. `audit:mcp-golden` passes now.
- 733 re-measure mobile vitals against the 12-04 build, then fix what is over budget.

### Plan, Microsoft, NVIDIA (744 to 879)

- 744 CODE-DONE/OWNER: SMPL-X commercial licence and Sapiens clearance.
- 750 not started (batch settlement).
- 751 measure only; the reorder needs an owner rescope.
- 754 citation validity, history and trend; the published report is dated 2026-08-10. The DoD names `/api/fact-check/benchmark`, the real route is `/api/fact-check-benchmark`.
- 756 the rail module, network ids, wiring, tests, docs.
- 759 run `scripts/memory-bench.mjs --subset 50 --write-doc`.
- 761 folded versus unfolded pixel-error script; owner re-bake.
- 768 data pull, training, 80% top-1 eval, then the UI mode.
- 789 a clean `npm run lint:ui:core` run.
- 809 measurement table (defect 4), changelog.
- 837 publish the release and commit the manifests (defect 5); the upstream PR is the owner's.
- 857 docs section and changelog only; all 84 locales are full.
- 859 100-decision eval doc, promotion decision, CLI in place of the admin view.
- 861, 862, 863 measured GPU numbers and docs.
- 866 booth doc, synthetic monitor, service worker, clip recorder.
- 867 changelog entry.
- 868 `docs/nvidia-brev-launchable.md`; image publish and Launchable are the owner's.
- 870 to 875 not started.

### NVIDIA design, realism, backlog, best3d (876 to 977)

- 876 to 879 and 887 to 899 not started.
- 907 CODE-DONE/OWNER: the host is down by the spend cut; restoring it is the owner's call.
- 918 wire `api/_lib/strategy-battle.js` (imported by nothing) to a route and page, add clone-the-champ into paper mode, correct the ideas list.
- 942 CODE-DONE/OWNER and must be rescoped to an opt-in lane under the protected-lanes rule.
- 943 diagnose why 9 of 11 multi-view jobs fail (the lane is not protected), failing test first.
- 977 CODE-DONE/OWNER: A100 quota and host deploy; `workers/longcat/weights.sha256` is still absent.

## awaiting-owner/: what the deploy changed

No order is archivable yet: each still needs its own live check or its owner step. The checks below are now possible because the code is live.

- **Live checks an agent can run:** 105 (`npm run forge:walkthrough` without `--skip-generate`; the skip-generate run passed 8 of 8), 108, 109 (`scripts/forge-intake-verify.mjs --base https://three.ws`), 111, 113, 114, 117, 120, 121, 122, 169 (takedown plan without `--apply`), 715 (`npm run verify:three-gate -- --no-forge`), 731, 736, 741, 748, 755, 765, 949, 965.
- **Vertex may be usable again:** the image lane reports ok in `three-ws`, so 731, 736 and 741 (parked on the billing hold) may now be agent-runnable. The director chain's vertex-gemini still answers 404.
- **Owner steps confirmed still open, grouped:**
  - Devnet payer `G57Hd6u15bnvt1iNH9HW7DmgJ6Sq1hkZuxgdMFp9R5N3` holds 0 SOL: 259, 605, 606, 622, 718, 770, 969, 973, 974, 978.
  - Services absent from both projects: `hq` (737, 746), `agora-citizens` (711, 766), `agent-screen-pool` (742), sandbox runner (701), `model-video2scene` (283), pano2splat (339).
  - Forge GPU lanes unconfigured: `trellis2` (116, 947), `anigen` (944), `partcrafter` (945), SAM 3D Objects (933).
  - `three-ws-api` still points `MODEL_TRELLIS_URL`, `GCP_TRIPOSG_URL`, `GCP_UNIRIG_URL`, `GCP_VIDEO2MOTION_URL` and `MODEL_PIXAL3D_URL` at old-project hosts (947).
  - Env not set: `THREE_TREASURY_WALLET`, `THREE_REWARDS_WALLET`, `PAYMENT_RECIPIENT_SOLANA` (282, 966; `three_token_rail` is down), `MCP_OAUTH_GITHUB_*` (266), `OPS_ALERT_EMAILS` (726), `USE_REDIS_SECRET` (724), Slack, WhatsApp and Twilio secrets (708), `FORGE_PAY_TO_KEEP` (932), Google OAuth (954), `X_MENTION_BOT_LIVE` (925), the reseal key (972).
  - R2 rejects the credential (`object_storage` degraded, GCS fallback serving): 338, 339, 713.
  - Load balancer header `X-Client-Region:{client_region}` (119; see defect 1).
  - DNS `world.three.ws` still CNAMEs to `ghs.googlehosted.com` (271).
  - x402 payer and sponsor fee wallets unfunded: `healthz` shows 0 settles and 2197 rejects, 2181 of them `payer_fee_unfunded` (902).
  - Publishing and listings: 343, 344, 345, 702, 762, 865, 919, 921, 935, 938, 946.
  - Decisions, licences and spend: 167 (pin the validated IP across 36 workers, including the protected TRELLIS worker), 721, 917, 922, 923, 924, 932, 937, 958, 968.
  - Signing, hardware, outside parties: 336, 739, 961, 979, 981, 982, 934, 936, 939.

## Where the orders went

- 124, 125, 126, 127, 184, 200 and 458 moved to [prompts/archive/](../../archive/README.md) with this audit.
- 187, 204, 205, 451, 456, 702, 744, 942 and 977 (CODE-DONE/OWNER) moved to [prompts/awaiting-owner/](../../awaiting-owner/README.md). Their owner steps are listed under each order above.
- 907 (CODE-DONE/OWNER) followed to `awaiting-owner/` in the second pass; renaming a file adds no new coin reference.
- The 105 PARTIAL and NOT-STARTED orders moved to [prompts/incomplete/](../../incomplete/README.md), which is now the agent queue. `scripts/work-orders.mjs` and `scripts/evolve.mjs` read it.
