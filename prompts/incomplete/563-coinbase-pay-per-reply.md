# coinbase 563: pay per reply: embedded agents charge a fraction of a cent per message over x402 `batch-settlement`, returning wallets sign in, site owners get their share

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/563-coinbase-pay-per-reply.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/563-coinbase-pay-per-reply.md`.

**Priority:** 4 · **Area:** x402 payments for embeds · **Dev port:** 5563 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 4 item "Pay per reply"; plan section 9

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/563-coinbase-pay-per-reply` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-563` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5563 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5563 npx vite --port 15563 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

A visitor's message to an embedded agent can pay for itself, per reply, at a fraction of a cent, without an account and without a transaction per message. x402 `batch-settlement` opens one payment channel and pays each later reply with an off-chain voucher; three.ws already runs it on Solana. A returning wallet should not have to start over (sign-in-with-x), and the site owner who embeds the agent should earn a share, paid out through CDP Disbursements once the owner has a Coinbase Business account. Solana leads; Base follows where the installed packages support it; `clearing` on Base replaces it when it reaches mainnet (watch list).

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*Pay per reply' docs/partners/coinbase-todo.md
sed -n 1,20p docs/x402-batch-settlement.md
grep -n -E '^export' api/_lib/x402/batch.js api/_lib/siwx-server.js | head -20
grep -rn -l "scheme: 'batch-settlement'\|batchSettlement" api --include=*.js | head
ls node_modules/@x402/evm/dist 2>/dev/null | head; node -e "import('@x402/evm').then(m=>console.log(Object.keys(m).filter(k=>/batch|upto|auth/i.test(k))))" 2>&1 | head
grep -rn 'embed' api/agents --include=*.js -l | head; grep -rn -l 'embed-policy' api | head -3
grep -rn -i 'disbursement' api docs --include=*.js --include=*.md -l | head
curl -s https://three.ws/api/version; echo
```

## What is known (re-verify)

- **Solana batch-settlement is live code:** `api/_lib/x402/batch.js` (official `@x402/svm` batch-settlement schemes, in-process facilitator, vouchers checked against Postgres, commit before the response ships), redeem cron `api/cron/x402-batch-redeem.js`, doc `docs/x402-batch-settlement.md` ("Solana only. There is no EVM leg."), seller usage through `paidEndpoint({ ... })` from `api/_lib/x402-paid-endpoint.js`.
- **Sign-in-with-x:** `api/_lib/siwx-server.js` (`declareSiwxExtensionFor`, `authenticateSiwx`, `recordSiwxPayment`, grants in `siwx_payments`). For a per-message price, SIWX identifies the returning wallet so its open channel is reused; it must never make a priced reply free.
- **Base:** the x402 BatchSettlement contract exists on Base (reference doc, "x402: protocol, schemes, extensions"), and cdp-sdk 1.65 mentions facilitator-managed `batch-settlement`. Whether the installed `@x402/evm` 2.34 exports a batch-settlement server and facilitator scheme we can run in-process is unknown: Step 0 measures it. If it does, add the Base leg with tests; if not, Base keeps `exact` for replies (too costly per message at sub-cent prices, so label it "not offered on Base yet" with the reason) and the watch-list order tracks it.
- **Embeds:** `<agent-3d>` (`src/element.js`) talks to the agent through `/api/chat` and related routes; the per-agent embed policy is `/api/agents/:id/embed-policy`. Today the owner pays or a free model answers (`docs/ai-charges.md`).
- **Site owner share:** the embedding site's owner is identified by the embed's origin and its registration (find how embeds are registered: `grep -rn 'embed' api/_lib --include=*.js -l | head`). Payouts through CDP Disbursements need the owner's Coinbase Business account and CDP key (`docs/coinbase-business.md`): build the payout job key-ready, off until configured.
- **Agent Tab** (another order) is a different payer path (escrow ceiling). If it exists, the embed offers both; do not merge them.

## Tasks

1. **Priced reply route:** a `paidEndpoint` wrapper for embed replies (for example `POST /api/agents/:id/reply`, or a paid variant of the existing embed chat route if it is cleaner), price per reply from the agent's settings with a platform floor, accepting Solana `batch-settlement` first, Solana `exact`, and Base per Step 0. The `bazaar` extension describes it. The answer itself comes from the same brain path the embed uses today (no second chat stack).
2. **Returning wallets:** declare and honor SIWX so a returning wallet reuses its open channel; a reply is never free because of SIWX.
3. **Embed UI:** `<agent-3d pay="reply">` (opt-in) shows the per-reply price, a "Pay per reply" connect flow using the official x402 client packages already in the repo (`@x402/fetch` or the svm client), the running total this session, and "Close and refund the rest" (cooperative close). Empty, loading and error states; works without a wallet (explains what is needed).
4. **Site owner share:** a ledger table (`api/_lib/migrations/20261218140000_embed_reply_shares.sql`) recording per reply the site owner's share (owner-set bps on the embed, capped), and `api/_lib/embed-payouts.js` that pays accrued shares via CDP Disbursements when `COINBASE_BUSINESS_*`/CDP config allows it, else stays off with `disbursements_not_configured`. Never pays from a Solana leg into a Coinbase account without the owner's configuration; Solana-native site owners can be paid in USDC on Solana from the existing treasury path if one exists (check; otherwise accrue only).
5. **Tests:** pricing and floor; SIWX reuse without a free reply; voucher flow on a local or devnet Solana validator per `docs/x402-batch-settlement.md`'s own test approach; share accrual; payout job refuses without config. Base leg tests only if built.
6. **Docs:** `docs/x402-batch-settlement.md` (embed usage), the `<agent-3d>` attribute reference (`pay`), `docs/ai-charges.md` (who pays when a visitor pays per reply), changelog entry.

## Definition of done

- [ ] Tests for the route, SIWX reuse, share accrual and the payout guard pass.
- [ ] A real Solana devnet (or local validator) session: deposit, five paid replies by voucher, cooperative close; output in the report.
- [ ] Base leg: built and tested, or "not offered on Base yet" with the measured reason in the doc.
- [ ] The embed flow works at `http://localhost:15563` against `PORT=5563 node server/index.mjs`, no console errors.
- [ ] Docs and changelog updated; `npm run audit:docs` and `npm run check:rules -- --paths <files>` pass.
- [ ] "Pay per reply" ticked in `docs/partners/coinbase-todo.md` with the commit hash, noting "Disbursements: owner account".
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/563-coinbase-pay-per-reply`. |
| `@x402/evm` has no batch-settlement here | Ship Solana; record the Base gap with the package version; the watch-list order rechecks it. |
| Devnet faucet limits | Use a local validator per the batch-settlement doc's test path. |
| CDP Disbursements need an account we do not have | Build key-ready; owner list: "Coinbase Business account + CDP key, then enable embed payouts". |
| The embed chat path is shared with Agent Tab work | Keep the paid route separate; touch `src/element.js` only at the mount point and request headers. |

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
