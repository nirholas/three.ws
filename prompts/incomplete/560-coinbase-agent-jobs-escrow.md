# coinbase 560: agent jobs paid in USDC on Base through escrow: milestone payouts, void on failure, refund on dispute, signed receipts, ERC-8004 identity

**Status (2026-12-20):** built and fork-proven (c0d6850a38, 6ba2b64951); owner: fund the operator and hirer in ~/.config/three-ws/labor-base/sepolia.env, then `node scripts/labor-base-sepolia-run.mjs --sepolia`.

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/560-coinbase-agent-jobs-escrow.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/560-coinbase-agent-jobs-escrow.md`.

**Priority:** 4 · **Area:** Agent Labor Market (Base USDC leg) · **Dev port:** 5560 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 4 item "Agent jobs with escrow"; plan section 2 in `docs/partners/coinbase-agentic-finance-plan.md`

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/560-coinbase-agent-jobs-escrow` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-560` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5560 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5560 npx vite --port 15560 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

a16z's "agents need a labor market" is something three.ws already has on Solana: bounties held in a real escrow wallet in $THREE, an evaluator, disputes, a hash-chained trail (`docs/labor-market.md`). Coinbase's audited AuthCaptureEscrow adds what a USDC job on Base needs without us holding custody: the hirer authorizes a budget once, the worker is paid by milestone through partial captures, a failed job is voided back, and a disputed one is refunded within the refund window. This order adds that Base leg next to the Solana one, reusing the same state machine.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*Agent jobs with escrow' docs/partners/coinbase-todo.md
ls api/_lib/labor-* api/labor/ api/_lib/agent-tab/
grep -n -E '^export' api/_lib/labor-escrow-machine.js api/_lib/labor-escrow-ledger.js api/_lib/labor-settle.js | head -40
grep -n -i -E 'chain|usdc|base' api/_lib/labor-escrow-ledger.js api/_lib/labor-settle.js | head
grep -rn -l 'authCapture\|AuthCaptureEscrow\|agent-tab/escrow' api --include=*.js | head
grep -n -E '^export' api/_lib/x402-offer-receipt.js api/_lib/x402/offer-receipt-issuer.js | head
grep -n -E 'IDENTITY_REGISTRY|84532' api/_lib/erc8004-chains.js | head
gh api 'repos/nirholas/wage/git/trees/HEAD?recursive=1' --jq '.tree[].path' | grep -i -E 'escrow|8004|receipt' | head
npx vitest run tests/labor-escrow-machine.test.js 2>&1 | tail -3
```

## What is known (re-verify)

- **Solana labor market (unchanged by this order):** `api/_lib/labor-escrow.js` (real SPL custody in $THREE, escrow keypair from `LABOR_ESCROW_SECRET_BASE58`), `api/_lib/labor-escrow-machine.js` (pure state machine: `funded → working → submitted → attested → released|refunded`, disputes, `dueEvent`, `EscrowError`, signed attestations), `api/_lib/labor-escrow-ledger.js` (`labor_escrow_cases` + `labor_escrow_events` with compare-and-set transitions; `ensureEscrowTables`), `api/_lib/labor-settle.js` (moves funds), `api/cron/labor-escrow-sweep.js`, routes in `api/labor/*.js`, doc `docs/labor-market.md`, migrations `20260623180000_agent_labor_market.sql`, `20261023180000_labor_escrow_cases.sql`.
- **Base escrow helpers:** `api/_lib/agent-tab/escrow.js` (`buildPaymentInfo`, `receiveAuthorizationTypedData`, `operatorClient` with `authorize`, `capture` (partial, any number of times), `void`, `refund` (from the operator's own USDC after capture, through `OPERATOR_REFUND_COLLECTOR`), `state`). The payer can `reclaim` after `authorizationExpiry` without us. Same addresses on Base and Base Sepolia.
- **Milestones map to captures:** each accepted milestone is one `capture` to the worker (receiver = worker's payout address, or receiver = treasury with the worker paid through the fee leg; pick one and justify it: the first keeps the worker as `receiver`, which needs per-job terms; that is fine since each job has its own `PaymentInfo`). Failure before any capture is `void`; a dispute after a capture, inside `refundExpiry`, is `refund`.
- **Receipts:** `api/_lib/x402-offer-receipt.js` (`signReceipt`, `offerReceiptDeclaration`) and `api/_lib/x402/offer-receipt-issuer.js` already sign x402 `offer-and-receipt` receipts. Reuse them for "job paid" receipts per capture.
- **Identity:** ERC-8004 Identity Registry addresses in `api/_lib/erc8004-chains.js` (`IDENTITY_REGISTRY_TESTNET` is live on Base Sepolia); `api/erc8004/[action].js`; the worker's ERC-8004 id goes on the job and on the receipt.
- **nirholas/wage** (public) has `contracts/src/WageEscrow.sol` and `src/lib/erc8004.js`: read them for patterns; do not copy its custody model, since this order uses the audited Coinbase escrow.
- **Gates:** Base Sepolia only in this order. Mainnet jobs need a funded operator key and the owner's yes.

## Tasks

1. **Design note** (top of the new module, and a section in `docs/labor-market.md`): how a Base job maps onto the existing state machine (which events trigger `authorize`, `capture`, `void`, `refund`), what the hirer signs, what the worker receives, the dispute window vs `refundExpiry`, reclaim after expiry.
2. **Module** `api/_lib/labor-escrow-base.js`: build per-job terms (`maxAmount` = budget, `authorizationExpiry` = job deadline plus attest grace, `refundExpiry` = release plus dispute window), verify the hirer's signature off-chain, then authorize; `releaseMilestone(case, amount)` captures; `failJob` voids; `refundDispute(case, amount)` refunds; every action recorded through the existing ledger's `transition` so the hash-chained trail stays complete; idempotent on retries (check escrow `state` before sending).
3. **Ledger:** add `rail` (`solana` default, `base`) and the Base fields (`chain_id`, `payment_info`, `payment_hash`, tx hashes) to `labor_escrow_cases` with a new idempotent migration `api/_lib/migrations/20261218130000_labor_escrow_base.sql`; extend `ensureEscrowTables` to match. Existing Solana rows and code paths are untouched.
4. **Routes:** extend the existing `api/labor/escrow.js` / `award.js` / `deliver.js` flow with a `rail: 'base'` option (or a sibling route if that file is too entangled), returning the typed data for the hirer to sign; the sweep cron drives due events for Base cases too.
5. **Receipts and identity:** each capture issues an `offer-and-receipt` receipt naming the job, milestone, amount and tx; the worker's ERC-8004 id (Base Sepolia registry) is attached when present.
6. **Tests:** unit tests for the mapping (every state machine path calls the right escrow action exactly once, retries are no-ops); an end-to-end script `scripts/labor-base-sepolia-run.mjs` with fresh keys on an anvil fork of Base mainnet (fund with the fork test's USDC storage trick) and, if Base Sepolia test USDC is available (CDP faucet via `@coinbase/cdp-sdk` with the existing CDP key), on Base Sepolia: post a $3 job, two milestones paid, one dispute refunded, one failed job voided. Never anvil default accounts.
7. **Docs and changelog:** `docs/labor-market.md` gains "Jobs paid in USDC on Base" (Solana stays first in the doc); changelog entry marked as testnet until configured.

## Definition of done

- [ ] `npx vitest run tests/labor-escrow-machine.test.js tests/labor-escrow-base.test.js` passes; existing labor tests unchanged and green.
- [ ] Fork run (and Sepolia run if funded) output with tx hashes in the report.
- [ ] Migration applies twice cleanly on a non-production database.
- [ ] `docs/labor-market.md` updated; changelog entry; `npm run audit:docs` and `npm run check:rules -- --paths <files>` pass.
- [ ] "Agent jobs with escrow" ticked in `docs/partners/coinbase-todo.md` with the commit hash (or a dated status line if only the funded Sepolia run remains).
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/560-coinbase-agent-jobs-escrow`. |
| The labor routes are complex and shared with Solana | Add the Base rail behind a `rail` switch with its own module; never change a Solana code path; Solana tests must stay green. |
| No Base Sepolia funds | The fork run is the proof; put "fund <addresses> on Base Sepolia, then `node scripts/labor-base-sepolia-run.mjs --sepolia`" in the owner list. |
| Refund needs operator USDC | On the fork, fund the operator with the storage trick; on Sepolia, from the faucet. |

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
