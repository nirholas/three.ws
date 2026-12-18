# coinbase 553: Agent Tab server side: tables, service, `/api/tab/*` routes, settle cron and docs

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/553-coinbase-agent-tab-server.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/553-coinbase-agent-tab-server.md`.

**Priority:** 2 · **Area:** Agent Tab (API, database, cron) · **Dev port:** 5553 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 2 items "Migration", "Service", "Routes", "Cron", "Docs"

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/553-coinbase-agent-tab-server` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-553` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5553 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5553 npx vite --port 15553 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

Agent Tab lets a visitor sign once, gasless, for a ceiling such as $2; three.ws holds it in Base's audited AuthCaptureEscrow, charges per use, pays creators on each capture and voids the rest back. The money logic is done and fork-tested (`api/_lib/agent-tab/escrow.js`, `meter.js`, commit 99be7a0109). Nothing stores a tab or exposes it yet. This order ships the smallest usable unit: a tab can be opened, activated with the visitor's signature, charged, read, settled by a cron and closed, all through real routes against Base Sepolia. Running the migration on production, funding the operator key, the treasury address and the deploy are owner steps.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
git log --oneline -5 -- api/_lib/agent-tab/ api/tab/ 2>/dev/null
curl -s https://three.ws/api/version; echo
grep -n -E '\*\*(Migration|Service|Routes|Cron|Docs)\.' docs/partners/coinbase-todo.md
ls api/_lib/agent-tab/ api/tab/ 2>/dev/null
ls api/_lib/migrations/ | grep -i agent_tab || echo "no agent_tabs migration yet"
ls api/cron/agent-tab-sweep.js docs/agent-tab.md 2>/dev/null
grep -n 'agentTab' api/_lib/rate-limit.js || echo "no agentTab limiter yet"
grep -n -E 'api/tab|agent-tab-sweep' vercel.json || echo "no tab routes or cron in vercel.json"
grep -n -E 'labor-escrow-sweep' vercel.json
node scripts/apply-migrations.mjs 2>&1 | tail -5   # db:status: what the configured DATABASE_URL has applied (read-only)
```

Whatever already exists that matches the contract in `_context/coinbase-00-CONTEXT.md` ("Agent Tab: the shared contract"), keep and extend; do not rename. Build only what is missing.

## What is known (re-verify)

- **The contract** for table names and columns, service exports, route shapes, env vars, the `x-agent-tab` header and the cron path is in `prompts/finish/_context/coinbase-00-CONTEXT.md`. Other orders (billing hook, signing button, demo page, testnet run) build to the same contract, so follow it exactly; if you must deviate, update that contract section in the same commit and say why.
- **Escrow helpers** (`api/_lib/agent-tab/escrow.js`): `buildPaymentInfo` (defaults: 15 min sign window, 24 h tab, 30 day refund, `feeReceiver` zero so the operator names a fee receiver per capture), `serializePaymentInfo` / `deserializePaymentInfo`, `paymentInfoHash`, `receiveAuthorizationTypedData`, `operatorClient({ publicClient, walletClient, chainId })` with `authorize`, `capture`, `void`, `refund`, `state`.
- **Meter helpers** (`meter.js`): `normalizeCharge`, `planCaptures` (requires `minFeeBps === 0`), `shouldSettle`, `headroom`, `TabExhaustedError`, `usd`.
- **Fork test** `scripts/agent-tab-fork-test.mjs`: the reference flow, with fresh keys, `anvil_setStorageAt` on USDC slot 9 to fund test payers, `anvil --fork-url https://base-rpc.publicnode.com --port 8547`. Gas: about 161k to authorize, 69k to 158k per capture.
- **Route conventions:** `api/credits/coinbase.js` (auth via `getSessionUser` / `authenticateBearer`, `cors`, `method`, `wrap`, `readJson`, `rateLimited`, `json`, `error` from `api/_lib/http.js`; limits from `api/_lib/rate-limit.js`, where `coinbaseTopup` is `getLimiter('coinbase:topup', { limit: 20, window: '1 h' })`). Static paths are routed by file; dynamic segments need explicit entries in the `routes` array of `vercel.json` (see `/api/agents/([^/]+)/earnings`). The production server (`server/index.mjs`) interprets that same array.
- **Visitors may be signed out.** A tab is identified by `payer` (their wallet) and proven by the tab token; `visitor_user_id` is set only when a session exists. Open is rate-limited per IP and per payer.
- **Migrations:** latest on main are `20261216200000_coinbase_topups.sql`, `20261217100000_credit_holds.sql`, `20261217110000_coinbase_purchases.sql`; style is `create table if not exists` with comments on top. The contract name is `20261218120000_agent_tabs.sql`.
- **Cron:** `api/cron/labor-escrow-sweep.js` is the model (standalone file, `vercel.json` `crons` entry `*/5 * * * *`, functions block). Cron auth: `docs/ops/cron-auth.md`. **No cron runs in production today** (`docs/ops/oracle-production.md`, "Scheduled jobs").
- **Docs to touch:** new `docs/agent-tab.md`; a row for tabs in `docs/ai-charges.md` ("What is charged" or a new "Paying with a tab" note); `docs/partners/coinbase-agentic-finance-plan.md` "Not done yet" list.
- Does not exist yet (checked 2026-12-18): `api/_lib/agent-tab/service.js`, `api/tab/`, `api/cron/agent-tab-sweep.js`, `docs/agent-tab.md`, the migration.

## Tasks

1. **Migration** `api/_lib/migrations/20261218120000_agent_tabs.sql` per the contract, with a header comment explaining both tables. Apply it only to a local or throwaway Postgres (`DATABASE_URL` pointing at it, then `node scripts/apply-migrations.mjs --apply --file 20261218120000_agent_tabs.sql`). If no local Postgres is available, start one in `/tmp` (`initdb`/`pg_ctl`, or the repo's own test-database helper if it has one) rather than skipping the check.
2. **Service** `api/_lib/agent-tab/service.js` with the contract's exports. Rules: `openTab` builds terms with `buildPaymentInfo` (operator and receiver from config, `maxFeeBps` from config, `minFeeBps` 0), stores them, returns typed data and a one-time token; refuse `max_usd` outside $0.50 to $50 unless env overrides. `activateTab` verifies the signature with viem `verifyTypedData` before sending anything onchain, refuses an expired sign window, and treats an already-authorized hash (escrow `state`) as success (idempotent). `chargeTab` is idempotent on `call_id` and uses a row lock so two concurrent charges cannot pass headroom together. `settleTab` captures per `planCaptures` group and records each `capture_tx`; a failed capture leaves its charges pending for the next run. `closeTab` settles with `closing: true`, then voids. Every onchain call goes through `operatorClient`.
3. **Routes:** `api/tab/open.js`, `api/tab/activate.js`, `api/tab/[id].js` (GET and `POST .../close`), plus the `vercel.json` route entries and `limits.agentTab`. Close requires the tab token (or the payer's session). Errors are written for people: `agent_tab_not_configured` (503), `tab_exhausted` (402 with remaining), `bad_signature` (400), `sign_window_closed` (409), `not_found` (404).
4. **Cron** `api/cron/agent-tab-sweep.js`: settle tabs whose pending charges reach the threshold, and settle-then-void tabs within 10 minutes of `authorizationExpiry`; mark tabs past expiry with nothing held as `expired`. Bounded batch per run, one failure never stops the rest, structured log line per tab. Register it in `vercel.json` like `labor-escrow-sweep`, and keep `tests/cron-dispatcher-routing.test.js` and `npm run check:cron-drift` (if it runs offline) green.
5. **Tests** (offline with a local Postgres, or with the repo's DB test pattern if it has one; check `tests/credit-coinbase.test.js` for how DB-backed tests are written): `tests/agent-tab-service.test.js` covers open → activate (signature verified, bad signature refused) → charge (exhaustion, idempotent `call_id`, concurrent charges) → settle grouping → close, with the operator client injected so unit tests need no chain. Then one **real** run against an anvil fork of Base mainnet with fresh keys (reuse the fork test's funding trick) through the routes on `PORT=5553 node server/index.mjs`, and save the transcript in the report. Never anvil default accounts.
6. **Docs:** `docs/agent-tab.md` for owners and visitors (what a tab is, what the visitor signs, what happens to the rest, reclaim after expiry without us, fees and creator shares, the API with curl examples, env vars, how to switch it on, the owner steps). Add the tab row to `docs/ai-charges.md`. `STRUCTURE.md` row for `api/tab/`. `data/changelog.json` entry marked as off until configured (follow the changelog skill). `npm run audit:docs`.

## Definition of done

- [ ] Migration applies cleanly twice in a row to a non-production database (idempotent); output in the report.
- [ ] `npx vitest run tests/agent-tab-service.test.js` passes; `tests/cron-dispatcher-routing.test.js` passes.
- [ ] Fork run through the HTTP routes: open, activate, three charges, settle, close; the report shows the tx hashes and the payer's USDC before and after.
- [ ] `curl -s -X POST localhost:5553/api/tab/open` without config returns `503 agent_tab_not_configured`.
- [ ] `docs/agent-tab.md` exists; `docs/ai-charges.md` has the tab row; `npm run audit:docs` passes; changelog entry added.
- [ ] `npm run check:rules -- --paths <files>` exits 0.
- [ ] The five to-do items ticked in `docs/partners/coinbase-todo.md` with commit hashes.
- [ ] Everything committed and pushed: `git log origin/main --oneline -5`.

## Never blocked

| Blocker | Answer (act, do not ask) |
|---|---|
| `/home` is full | Clone into `/tmp` with `--filter=blob:none`, `npm ci --cache /tmp/npm-cache`, push every verified piece. |
| Push rejected | `git pull --rebase` and push again; never force. If the rebase conflicts in a file you did not touch, take theirs; in `coinbase-todo.md` keep every tick from both sides. |
| Another session is editing the same file | Re-read right before editing, change only your lines, commit those paths alone. |
| A key, operator wallet or Coinbase account is missing | Build key-ready behind `503 <feature>_not_configured`, prove it on Base Sepolia or a local fork with fresh keys, and put the owner step in the final message. Never stall. |
| 429 or a flaky RPC | Back off and retry; switch between `https://sepolia.base.org` and `https://base-sepolia-rpc.publicnode.com` (mainnet forks: `https://base-rpc.publicnode.com`). |
| Unrelated tests already fail on main | Record the baseline on a clean `main` first; report them under "Found, not fixed"; your own tests must pass. |
| The diff would name a crypto project outside the Coinbase docs' scope | CLAUDE.md commit gate: keep those lines in the working tree, commit the rest, list them in the owner message. |
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/553-coinbase-agent-tab-server`. |
| No local Postgres | Start one under `/tmp` (`initdb -D /tmp/pg553 && pg_ctl -D /tmp/pg553 -o "-p 55553" start`) and point `DATABASE_URL` at it. Never the production URL. |
| `anvil` not installed | `curl -L https://foundry.paradigm.xyz \| bash` into `/tmp` (set `FOUNDRY_DIR=/tmp/foundry`), or run the Base Sepolia part with a fresh key if CDP faucet funds are available. |
| The billing-hook or button order already built part of the service | Keep their code if it matches the contract; extend it; never rename exports. |
| Operator key or treasury missing in production | Expected: the routes answer 503 until the owner sets `AGENT_TAB_OPERATOR_KEY` and `AGENT_TAB_TREASURY`. Owner list. |

## Report

The final message contains, in this order:

1. Step 0 output, shortened to what changed your plan.
2. Commits pushed (`git log origin/main --oneline -5`) and the paths each touched.
3. Test output (the command and its pass/fail summary).
4. What is live vs only on main. Nothing is live until the owner deploys with `deploy/oracle/up.sh`; show `curl -s https://three.ws/api/version`.
5. Owner steps, batched in ONE list (deploy, migration on production, funding, accounts, public PRs, messages to Coinbase, any commit-gate approvals).
6. Judgment calls, one line each.
7. "Found, not fixed".

No trailing questions.
