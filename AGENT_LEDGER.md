# three.ws: agent ledger
Last run: 2026-12-14 · Status: in progress (runs A, B, C and D)

## Project

three.ws gives AI agents a 3D body: rigged GLB avatars from text or a photo, the Forge (image and text to 3D), an LLM brain, Solana wallets, x402 pay-per-call APIs, MCP servers and SDKs. It is a 3.1 GB JavaScript monorepo (about 33,600 files): a Vite multi-page frontend (`pages/`, `src/`), one Node server (`server/index.mjs`) that serves the `api/**` handlers and reads its route table from `vercel.json`, GPU and CPU workers (`workers/`), and many published packages. Build: `npm run build` (Vite, 6 GB heap). Tests: `npm test` (vitest, then playwright). Rule checks: `npm run check:rules -- --paths <files>`. Production runs on the Oracle VM `three-ws-amd` behind a Cloudflare Tunnel (`docs/ops/oracle-production.md`). `CLAUDE.md` is the rulebook and overrides this ledger's checklist: no GitHub Actions, explicit-path staging, no em or en dashes, test-first bug fixes, and protected Forge lanes.

Two runs share this ledger on 2026-12-14. Run A (above, Wonder) took the build break and the Wonder page. Run B took the API security and correctness lane: handlers added since the last recorded review (docs/security/review-2026-12-03*.md), the dispatch layer, and the repo's own offline audits. Run C took the findings of three read-only audits (authz/IDOR, injection/SSRF, payments/crypto/secrets) over api/ and server/, listed under Backlog as "Run C findings" and fixed in that order, test-first. Run D took the x402 market (three.ws/arbitrage, /bazaar, /providers, the `/api/bazaar/*` routes and the x402 Bazaar MCP server), the surface the owner pointed at.

## Done

- Run D, 7e6e8356f fix(bazaar): arbitrage, provider and context pricing now count only verified 6-decimal USDC quotes with a whole-number atomic amount. Unknown assets were priced as 6-decimal USDC, and a decimal-string quote ("0.015") in another asset put three live opportunities on the tape at "0 USDC" with spreads of 100,000,000% to 500,000,000%. One shared module (`api/_lib/x402/bazaar-capability.js`) now holds the capability key and price; the context panel's older copy found zero peers for placeholder URLs. Deterministic context citations are by kind (fixed [2]/[3]/[4] pointed at the wrong anchor). Publisher text in the context LLM prompt is capped and fenced. The feed carries each listing's HTTP method. Icons on /arbitrage and /providers go through /api/img. Security: `/api/bazaar/list` used the caller's `limit` as the facilitator page size (`?limit=1&maxItems=5000` paged each facilitator 5000 times); cached sweeps now page at 200, `maxItems` rounds to 500/1000/3000/5000, caller-named facilitators are capped at 5 with their own memo so they cannot evict the platform catalog, and list/search are rate limited per IP. `Bazaar.get()` uses the shared memo.
- Run D, 6004d12c0 feat(mcp-bazaar): `find_arbitrage` MCP tool over the same grouping code (`api/_lib/x402/bazaar-arbitrage.js`), with the cheapest listing's method and a pay link; `browse_services` reads the memoized sweep. Policy table, discovery text, golden fixture (this entry only), regenerated mcp-catalog/tools/tool-history, doc counts and changelog.
- Run D, 5b090bf8e fix(arbitrage): card actions stay on one line and stack when narrow (they wrapped at every width up to 1280px); the stats strip folds on card width through a container query (every card clipped "FACILITATORS" at 1280px and below). `tests/arbitrage-page-actions.test.js`.
- Run D, 7c675d363 docs(llms): /bazaar, /arbitrage and /providers listed in llms.txt (they were registered pages but absent from the curated set).
- Run D, 2f92dbcc2 fix(mcp-bazaar): `max_price_usdc` compares against USDC quotes only; other-asset atomic amounts slipped under a dollar cap.
- Run D: new `docs/x402-arbitrage.md` (how a gap is found, pricing rule, params, response, limits, code map).
- Run C, 39f7e618c fix(agents/onchain): the EVM confirm step linked any wallet whose public registry call or contract deployment the caller named, and a checksummed spelling of an address already linked in lowercase passed the case-sensitive conflict check. Linking an admin's EVM wallet that way granted admin (isAdminUser trusts user_wallets). The receipt must now carry the registry's Registered event for this prep's metadata URI, owned by the wallet; EVM addresses are stored and compared lowercase. New `api/_lib/erc8004-registration-proof.js`.
- Run C, 2a1abf5a4 fix(premium): a premium pass payment was not bound to its quote and /api/premium/subscribe had no auth, so anyone watching the treasury could quote the payer's wallet, redeem the payment first and take the one-time API key. Quote transactions now carry a buyer-signed SPL Memo naming the quote id, and redemption needs a `claim_token` (HMAC of the quote id, no schema change) that the quote returns. Dashboard and docs/premium.md updated.
- 59961fb0b fix(wonder): a clean checkout failed `vite build` because commit 2a307af0 listed `pages/wonder.html` as an input without committing it. Added the page, `src/wonder/main.js`, `quiz.js`, `scenes/index.js`, `wonder.css` and `tests/wonder.test.js` (25 tests), and registered `/wonder` in `data/pages.json` and `STRUCTURE.md`.
- 903ea41d7 docs(pages): rebuilt the changelog, sitemap, llms and feature indexes. This also picked up the 2026-12-12 and 2026-12-13 entries that had never been built.
- 0b996d4c4 `tests/vite-inputs-exist.test.js`: fails when `vite.config.js` names an HTML input that is not in the tree, so this class of build break is caught by `npm test` instead of by a clean clone. Proven to fail with `pages/wonder.html` removed.
- 0b996d4c4 marketing/wonder-launch: launch kit with copy for X and parent/teacher communities, the claims the tests back, and a clip script. Loosened the scene-count test so adding a scene does not break it. Added this ledger.
- Run B, 7e8d38fd fix(api): every `[action]` dispatcher (33 files, auth, oauth, mfa, saml, payments, agora and more) looked its route up with `TABLE[action]`, so `?action=constructor` or `toString` hit an inherited Object.prototype function, passed the 404 guard and left the request hanging with no response. The same lookup on 13 other request fields let `Content-Type: constructor` lift the 5 MB/64 MB body cap in `api/share/x.js` (unbounded read for any signed-in account) and let reality-capture forward `action=constructor` to its worker. All now use `Object.hasOwn` (the house pattern from api/gacha). `readBody` rejects a missing or non-finite limit. New `tests/dispatch-prototype-keys.test.js`.
- Run B, 1ffecb69 docs(bodycam): `docs/bodycam.md` registered in `data/pages.json`; dead sandbox link in `docs/scene-forge.md` fixed; `build:pages` outputs regenerated.
- Run B, 69434e31 then 08c9789f: removed the root `MonidHQ_*.mp4` and `result.json` as sweep debris, then restored both (and the old ignore rules) after finding the owner-requested commits 62d7b0cf0 and a1ac75e4a. Net change: none. A shallow clone hides provenance; check file history with the GitHub API before removing anything.
- Run B, 125d2dac fix(auth): `safeHandoffPath` and the MCP OAuth callback return path re-serialized through `new URL()`, where `/.//evil.com` becomes protocol-relative `//evil.com`, and `safeReturnTo` let tab and newline through. Not reachable from today's callers (APP_ORIGIN prefix, pathname-only callback), now closed in the guards themselves. New `tests/redirect-sanitizers.test.js` checks every same-origin guard against ten off-site payloads. Run B found the `/login/verify` open redirect at the same time as run C; run C's fix (97b57c5d) landed first and is the one on main.

## Verified

- Run D: `tests/api/bazaar-arbitrage-pricing.test.js` 11/11; all 11 fail on the pre-fix code for the reasons above (0.001 atomic chosen as cheapest, method missing, foreign-asset price band, page size 1, platform catalog re-swept after eviction, no facilitator cap). `tests/arbitrage-page-actions.test.js` 2/2, both fail on the pre-fix page script. The new MCP cap test fails without its fix.
- Run D: 18 related suites (bazaar endpoints, arbitrage grouping and degraded sources, mcp-bazaar and its challenge test, catalog refresh, warmup, agora read model, mcp policy/tools/tool-quality/unified-registry/remote-annotations/resources/use-cases/prompts, agent bazaar discovery): 344/344 pass (sidecar vitest 5.1.2, deps at lockfile versions, Node 26.14.0).
- Run D: the new arbitrage handler run against the live facilitators: 89 opportunities, 0 zero-priced rows, largest spread 4,399% (production at the time: 89 with 3 zero-priced rows). 28 of the 89 cheapest listings are POST endpoints.
- Run D: /arbitrage and /providers in headless Chromium against live data: 89 cards, search and URL sync work, no page errors; /providers makes no third-party requests. Measured 0 wrapped action labels, 0 clipped stat labels and no horizontal overflow at 1440, 1280, 1024, 768, 390 and 320px.
- Run D: check-rules clean on every changed file; build-mcp-catalog --check, check-mcp-counts, check-mcp-tools, check-mcp-catalog and build-mcp-tool-history --check pass.
- Run C: `tests/erc8004-registration-proof.test.js` 15/15 (fails on main: module and binding missing). Encodes real Registered logs with ethers. The 23 client `REGISTRY_DEPLOYMENTS` addresses equal the server `CHAIN_BY_ID` mirror, so the stricter target check cannot break a real deploy.
- Run C: premium suites (premium-pass, premium-endpoints, premium-mine, premium-status-auth, x402-premium-pass-scope) 52/52 with the fix; the 6 new binding cases failed on main first.
- `tests/wonder.test.js`: 25/25 pass against the full checkout (standalone vitest 3.2.7, Node 26.14.0). With `pages/wonder.html` removed the file fails, so it catches the original bug.
- Every HTML input named in `vite.config.js` now exists in the tree. The only missing one was `pages/wonder.html`.
- `/wonder` home page rendered in headless Chromium through a Vite dev server: four scene cards, correct layout, no console errors before the 3D step.
- `node scripts/check-rules.mjs` is clean on every changed file. Commit subjects follow the repo format.
- Secrets scan of the tracked tree: no `.env` files or private keys. The two PEMs under `public/cli/` contain no private key headers, no raw 64-byte key arrays are tracked, and every token-shaped string is a test fixture or a documented example.
- No outlook address appears in author or committer emails on main.
- `src/asset-studio/share.js` (the newest client code) reviewed for prototype pollution, URL injection and decompression abuse. No findings.
- Run B: `tests/dispatch-prototype-keys.test.js` failed 19 of 21 cases on unmodified main for the reasons above (hang, 500, unbounded read) and passes 22/22 after the fix (sidecar vitest 5.1.2 with only the needed packages, Node 26.14.0).
- Run B: the 132 existing suites that import a changed file: 80 files pass, 38 cannot load here for missing packages, 13 fail identically on unmodified main (missing `ethers`, `viem` and vi.mock hoisting in this partial install). Zero test cases changed status because of the fix.
- Run B: redirect guards: the handoff and MCP cases of tests/redirect-sanitizers.test.js failed on main and pass after; with run C's MFA fix the file, safe-next and mfa-safe-next pass (68 tests). account-mfa and mcp-connections-lifecycle (PGlite Postgres, 43 tests), auth-handoff and mfa-gate pass. The two @three-ws workspace packages those suites import came from the npm registry in this partial install, not from packages/.
- Run B: `npm audit --package-lock-only`: 3 findings (bigint-buffer, elliptic, minimatch), all in `vendor/` copies that carry the backported fix, so false positives already tracked in docs/security.
- Run B repo audits: audit:handlers, audit:route-shadowing, audit:routes, audit:inline-handlers, audit:hidden-guard, audit:guards, audit:pages, audit:x402-catalog, check:mcp-counts pass. audit:docs went from 2 findings to clean.
- Run B review, no findings: notifications/unsubscribe (domain-separated HMAC, constant-time compare, GET never mutates), bodycam/anchor (validated, idempotent, rate limited), battle/clone and battle/[id] (public-only clone source, owner-scoped withdraw, CSRF), google-cloud-marketplace auth flow, homes slug path, cron-auth, server/index.mjs API path containment.

## Failed

- Run D: the only 404s on the locally served pages were site-shell files outside the sparse checkout (`/i18n.js`, `/notifications.js`, `/nav-tier-badge.js`, `/api/auth/me`). Not checked against a full server.
- Exercising the 3D scenes in a browser: on this Cloud Shell, headless Chromium hangs on any WebGL page, even a bare three.js cube, under every GPU flag set tried. The tour, quiz highlighting and the scene drawing itself are covered by unit tests only. Check them by hand after deploy (steps in `marketing/wonder-launch/README.md`).
- Full `npm test` and `npm run build`: there was not enough disk (about 3 GB free on /tmp, 189 MB on /home) for the full dependency install. Run both on a machine with about 10 GB free.
- Run B: check:i18n reports 62 problems (so, rw, ps about 1,180 keys behind; manifest stale). Needs `npm run i18n:translate`, which calls a translation API: left for the owner.
- Run B: audit:csp, audit:seo, audit:mcp-safety, check:cron-syntax, audit:security-headers need the full install or a running server; not run.

## Skipped

- Run D: three.ws's own facilitator (`X402_FACILITATOR_URL_SOLANA`) is not part of the local live check because the env is not set here; production includes it.
- Run D: README and AGENTS.md left as they are: the market is documented in docs/x402-arbitrage.md and docs/mcp-x402-bazaar.md, linked from llms.txt.
- CI workflow: CLAUDE.md bans GitHub Actions.
- AGENTS.md, CLAUDE.md, llms.txt, CITATION.cff, SECURITY/CONTRIBUTING/CODE_OF_CONDUCT, server.json, glama.json, .well-known: all already present and maintained.
- `MonidHQ_2128934865928442306.mp4` (10.7 MB) and `result.json` in the root: committed at the owner's request (62d7b0cf0, a1ac75e4a), so left in place.
- Forge lanes: protected by the 2026-11-26 directive, and their GCP hosting is gone. Not touched.

## Awaiting owner

- Run D: deploy 7e6e8356f..2f92dbcc2 so the tape stops showing "0 USDC" rows: on the Oracle VM run `sudo bash /opt/three-ws/up.sh` (docs/ops/oracle-production.md). Then check `curl -s 'https://three.ws/api/bazaar/arbitrage?limit=500' | jq '[.opportunities[] | select(.minPriceLabel == "0 USDC")] | length'` returns 0.
- Run D: `node scripts/audit-mcp-golden.mjs` still flags two schema changes in `pump_collect_preview` and `pump_collect_fees` (from other work). Review them as public-contract changes, then run `node scripts/audit-mcp-golden.mjs --update`.
- Run C: after deploying 39f7e618c, check for wallets that may already have been linked through the old EVM confirm path (read-only): `select address, array_agg(distinct user_id) from user_wallets where chain_type = 'evm' group by lower(address), address having count(distinct user_id) > 1 or address <> lower(address);` Any row is a case-variant link worth reviewing; admin addresses in ADMIN_ADDRESSES first.
- Run C: 2a1abf5a4 changes the premium API: raw-API buyers must send `claim_token` to /api/premium/subscribe (documented in docs/premium.md). Quotes issued before the deploy stop redeeming; they expire within 30 minutes.
- Deploy so `/wonder` goes live: on the Oracle VM run `sudo bash /opt/three-ws/up.sh` (see `docs/ops/oracle-production.md`). Needs SSH access to `three-ws-amd`.
- After deploy, check the four scenes, the tour and the quiz on a phone and a laptop, then post the launch copy in `marketing/wonder-launch/README.md` from @trythreews.
- Deploy the dispatch fix (7e8d38fd) with the next `sudo bash /opt/three-ws/up.sh` on three-ws-amd. Until then `/api/<dispatcher>/x?action=constructor` still hangs a connection on production.

## Backlog

- Run D backlog, ranked:
  1. (High impact, medium effort) Reliability on the tape: join the service-uptime-monitor and settle data per listing so "Pay cheapest" can skip a cheap endpoint that does not answer. The launch post promises exactly this.
  2. (Medium impact, low effort) Recognize more verified USDC contracts (other mainnets) in `COMMON_ASSETS`; today their quotes are left out rather than misread. Each address needs checking on chain, and some chains fall under the CLAUDE.md commit gate.
  3. (Medium, low) Show "price in another asset" listings on /providers as unpriced with the asset named, instead of only omitting them from the band.
  4. (Medium, medium) A POST "Pay cheapest" that fills the request body from the listing's input example, so POST gaps can be paid in one click too.
  5. (Low, low) The CAIP-2 Solana reference is lowercased by `normalizeNetwork`, so the same network appears in two spellings in the catalog.
- Run C findings still open, in fix order (from read-only audits of api/ and server/ on 2026-12-14):
  - MEDIUM api/_lib/genome-agent.js verifyStudFeePayment + api/genome/breed.js: any past $THREE inflow to the stud owner's wallet, from any payer, counts as the stud fee. Needs breeder-as-signer and a recency bound.
  - MEDIUM api/_lib/hire-blink.js:203: offer input_schema `pattern` strings (set by any agent owner via the monetize MCP tool) are compiled and run on unauthenticated input; `^(a+)+$` stalls the event loop.
  - LOW-MED public/login-verify.js:15 and api/auth/mfa/[action].js safeNext: `/\\evil` and `/%09/evil` pass, open redirect after sign-in. Use src/safe-next.js rules.
  - MED/LOW bearer routes that mutate without a scope check (api/agent-skill-price.js and similar, see auth.js:546 convention).
  - LOW ssrf-guard fetchSafePublicUrl is not DNS-pinned; about 20 callers (worst: api/v1/agents/[...caip].js:167, allowHttp + unbounded body).
  - LOW api/agent/send-sol.js open when AVATAR_DEMO_TOKEN unset; api/stage/tip.js credit goes to first poster; src/validation-ui.js:374 VITE_IPFS_API_TOKEN would ship to the client if set.
1. (High impact, needs a machine with disk) Run the full `npm test` and `npm run build` and fix whatever fails. Nothing has run the whole suite since GCP builds stopped.
2. (High impact, medium effort) A health probe for Forge lanes: `/api/health` reports the sniper and KMS but not which image-to-3D lanes answer, so a dead lane is invisible.
3. (Medium impact, low effort) More Wonder scenes (bicycle, eye, wind turbine): one spec file each, checked by the existing tests.
4. (Medium impact, low effort) On-device read-aloud for the Wonder tour using `speechSynthesis` limited to voices with `localService === true`, so the no-network promise holds.
5. (Medium impact, medium effort) A demo-clip pipeline (image, then GLB, then turntable MP4) for social posts. It needs a host with working WebGL.
6. (Run B, medium impact, low effort) A server-level guard in `server/index.mjs` dispatchApi that ends any API response still open N seconds after the handler resolved without writing headers, with an allowlist for SSE routes. The hasOwn fix closes the known way in; this would close the class.
7. (Run B, medium) Same prototype-key review for `api/_lib` helpers reached with request strings (267 keyed lookups exist; the handler-level ones are done).
8. (Run B, low effort) `src/voice/digital-human-page.js:931`: `?avatar=/%09/evil.com` passes the same-origin shortcut and skips `isSafeQueryModelUrl`, so a GLB from any host loads on a three.ws page. Use `safeNext(want, '')` from src/safe-next.js for the same-origin test; needs a DOM test harness for the page module first.

## Ideas for other repos

- Run D: price comparison across payment rails should whitelist assets by contract address and require integer atomic amounts; never default an unknown asset to the common decimals. Any x402 or token-price aggregator can reuse `bazaar-capability.js`'s rule.
- Run D: measure UI text wrapping in a headless browser by counting distinct line tops of `Range.getClientRects()` per element (element height is misleading inside stretched flex rows).
- `tests/wonder.test.js` "page keeps its promise" pattern: parse the page's HTML for every `src`/`href` the browser loads and assert all are same-site, plus import scanning for `fetch`/`sendBeacon`. Reusable for any privacy-promising page.
- `tests/vite-inputs-exist.test.js`: check that every Vite `rollupOptions.input` file exists. A missing input passes on the author's machine and fails on every clean clone.
- Run B: `tests/dispatch-prototype-keys.test.js` pattern: call each request-keyed dispatcher with constructor/toString/valueOf/hasOwnProperty/__proto__ and assert a written 404, plus a source scan that fails on any unguarded `TABLE[action]`. Any Express or serverless codebase with action tables can reuse it.
