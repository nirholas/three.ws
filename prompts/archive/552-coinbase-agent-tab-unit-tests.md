# coinbase 552: unit tests for the Agent Tab escrow and meter helpers

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/552-coinbase-agent-tab-unit-tests.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/552-coinbase-agent-tab-unit-tests.md`.

**Priority:** 2 · **Area:** Agent Tab (tests) · **Dev port:** 5552 (no server needed) · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 2 item "Unit tests"

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/552-coinbase-agent-tab-unit-tests` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-552` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5552 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5552 npx vite --port 15552 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

`api/_lib/agent-tab/escrow.js` and `api/_lib/agent-tab/meter.js` passed one end-to-end run on a Base mainnet fork (commit 99be7a0109), but that run needs anvil and an RPC, so nothing in `npm test` guards them. Every later Agent Tab piece (service, routes, billing hook, cron) builds on these functions. A fast, offline test file pins their behavior so a refactor cannot silently change what a payer signs or how money is split.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
git log --oneline -3 -- api/_lib/agent-tab/
grep -n -A10 '\*\*Unit tests' docs/partners/coinbase-todo.md
ls tests/agent-tab*.test.js 2>/dev/null || echo "no agent-tab tests yet"
grep -n -E '^export' api/_lib/agent-tab/escrow.js api/_lib/agent-tab/meter.js
grep -n -E '"viem"|"vitest"' package.json
npx vitest run tests/ai-billing.test.js 2>&1 | tail -5   # baseline that vitest runs here
```

If `tests/agent-tab.test.js` exists and covers the six areas below, run it, fill any gap, and close out.

## What is known (re-verify)

- `escrow.js` exports: `ESCROW`, `ERC3009_COLLECTOR`, `OPERATOR_REFUND_COLLECTOR`, `CHAINS` (8453 and 84532 with USDC and EIP-712 domain names `USD Coin` / `USDC`), `MAX_FEE_BPS`, `PAYMENT_INFO_TYPEHASH`, `ESCROW_ABI`, `ERC20_ABI`, `randomSalt`, `buildPaymentInfo`, `serializePaymentInfo`, `deserializePaymentInfo`, `paymentInfoHash` (mirrors `AuthCaptureEscrow.getHash`: `keccak(abi.encode(chainId, escrow, structHash))`), `erc3009Nonce` (hash with payer zeroed), `receiveAuthorizationTypedData`, `feeBounds` (integer division like `_validateFee`), `operatorClient`.
- `meter.js` exports: `TabExhaustedError` (`code = 'tab_exhausted'`, `remaining`, `requested`), `headroom`, `normalizeCharge` (clamps `creatorShareBps` to the payer-signed `maxFeeBps`, memo cut to 200 chars), `planCaptures` (groups by creator, per-charge floored fee, creator groups first sorted by address, then the no-creator group; throws if `minFeeBps !== 0`), `shouldSettle` (threshold, closing, 600 s safety window), `usd`.
- The fork test `scripts/agent-tab-fork-test.mjs` asserted `paymentInfoHash(pi, 8453)` equals the live `getHash` on Base mainnet at fork block 71,940,049. **The fixed vector** for this unit test must come from the real contract, not from our own function: compute it once with a read-only `eth_call` to `getHash` on Base Sepolia (same escrow address, `https://sepolia.base.org`) or on Base mainnet (`https://base-rpc.publicnode.com`) for fixed, fully specified terms (fixed addresses, amounts, expiries, salt), and paste the returned bytes32 into the test with a comment naming the chain, block and RPC used. A read-only call costs nothing and needs no key.
- Vitest is the runner (`npm run test:core` = `vitest run`). Tests live in `tests/*.test.js`.

## Tasks

Write `tests/agent-tab.test.js` (offline: no RPC at test time) covering:

1. **Hash vector.** Fixed `PaymentInfo` (all twelve fields set explicitly, `salt` fixed) gives the pasted `getHash` result for chain 8453 (and for 84532 if you fetched it). `erc3009Nonce` equals the hash of the same terms with `payer` set to the zero address. `PAYMENT_INFO_TYPEHASH` equals `keccak256` of the exact type string.
2. **Typed data.** `receiveAuthorizationTypedData` returns the USDC domain per chain (name, version `2`, chainId, verifyingContract), `to = ERC3009_COLLECTOR`, `value = maxAmount`, `validBefore = preApprovalExpiry`, `nonce = erc3009Nonce`; it throws for an unsupported chain and for a non-USDC token. Sign it with a fresh `generatePrivateKey()` account and check viem `verifyTypedData` accepts it, and rejects it after any field changes.
3. **Terms validation.** `buildPaymentInfo` rejects bad windows, `minFeeBps > maxFeeBps`, `maxFeeBps > 10000`, zero or negative `maxAmount`, non-addresses; checksums addresses; defaults `feeReceiver` to zero and `token` to the chain's USDC. `serializePaymentInfo` then `deserializePaymentInfo` round-trips through `JSON.stringify` exactly.
4. **Fee bounds.** `feeBounds` floors like Solidity integer division, including amounts where the product is not a multiple of 10000, and `{min: 0n}` when `minFeeBps` is 0.
5. **Share cap.** `normalizeCharge` clamps a 9500 bps request to a tab signed at 8000; a creator of the zero address gets no share; a non-address creator throws; memo longer than 200 chars is cut.
6. **Grouping in `planCaptures`.** Four charges, two creators and one no-creator charge produce three captures in the documented order, each fee equal to the sum of per-charge floored shares and inside `feeBounds`; a fee-zero creator group gets `feeReceiver` zero; `minFeeBps !== 0` throws; the same input always yields the same order (run it shuffled).
7. **`TabExhaustedError`.** A charge above `headroom({ held, captured, pending })` throws it with `code`, `remaining` and `requested` set; a charge equal to headroom passes; `headroom` never goes below zero.
8. **`shouldSettle`** for zero pending, at threshold, below threshold far from expiry, below threshold inside the safety window, and `closing: true`. **`usd`** for `0n`, `1n`, `1_500_000n`, `2_000_000n`.

Then run `npx vitest run tests/agent-tab.test.js` and the whole core suite once (`npm run test:core`) to prove nothing else changed. No changes to `escrow.js` or `meter.js` unless a test exposes a real bug: then the failing test comes first, the fix second, and the report names it.

## Definition of done

- [ ] `npx vitest run tests/agent-tab.test.js` passes, all eight areas present.
- [ ] The hash vector's comment names the chain, RPC and block it was read from.
- [ ] `npm run test:core` result reported (baseline failures, if any, listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths tests/agent-tab.test.js` exits 0.
- [ ] "Unit tests" ticked in `docs/partners/coinbase-todo.md` with the commit hash; the "Agent Tab: status" section of `docs/partners/coinbase-agentic-finance-plan.md` gains one line naming the test file.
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/552-coinbase-agent-tab-unit-tests`. |
| Public RPC refuses the read-only `eth_call` | Try the other RPC in the table above, or Base mainnet `https://base-rpc.publicnode.com` (same escrow address). The call is free. |
| A test reveals a real bug in `escrow.js` or `meter.js` | Test-first: commit the failing test with the fix in one commit; describe it in the report. These files carry money logic: keep the fix minimal. |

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
