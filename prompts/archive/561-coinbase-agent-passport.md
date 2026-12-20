# coinbase 561: agent passport: a public, verifiable record of what an agent's key may spend, to whom and until when

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/561-coinbase-agent-passport.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/561-coinbase-agent-passport.md`.

**Priority:** 4 · **Area:** Agent identity and delegation (Base) · **Dev port:** 5561 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 4 item "Agent passport"; plan section 3

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/561-coinbase-agent-passport` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-561` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5561 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5561 npx vite --port 15561 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

a16z's "verifiable delegation across companies": anyone dealing with an agent should be able to check, without trusting us, which key acts for it, what it may spend, to whom and until when, and see that the owner can revoke it. Coinbase and Base ship the audited parts: spend permissions (per-period allowances on a Coinbase Smart Wallet) and account-policies (arbitrary call plans within limits, installed by one signature, always removable). Add an ERC-8004 entry, a basename and a builder code and the passport is complete. This order builds it on Base Sepolia; mainnet registration costs gas and is the owner's yes.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A8 '\*\*Agent passport' docs/partners/coinbase-todo.md
grep -rn -i -l 'passport' api src --include=*.js | head
grep -n -E 'IDENTITY_REGISTRY_TESTNET|id: 84532' api/_lib/erc8004-chains.js
grep -n -E '^export' api/_lib/x402-builder-code.js | head
grep -n -E '"@base-org/account"|"viem"' package.json
for r in coinbase/spend-permissions base/account-policies base/basenames; do echo "== $r"; gh api "repos/$r/git/trees/HEAD?recursive=1" --jq '.tree[].path' | grep -i -E 'README|deploy|broadcast/.*84532' | head -5; done
```

## What is known (re-verify)

- **Reference:** `docs/partners/coinbase-open-source-reference.md` sections "coinbase/spend-permissions" (manager `0xf852…67Ad`; `approveWithRevoke`, `revokeAsSpender`), "base/account-policies" (PolicyManager `0xFdE7…e15B`; anyone can deploy a Policy; install by signature; the account can always uninstall; only works where PolicyManager is an owner), "base/basenames" (`RegisterRequest` with records in one transaction; `Registry.setSubnodeRecord` for free subnames), "base/builder-codes" (`POST https://api.base.dev/v1/agents/builder-codes {"wallet_address": ...}`). Shortened addresses must be copied from each repo's README or deployment files, never typed from the doc. Confirm each contract's Base Sepolia deployment with `eth_getCode` before using it.
- **ERC-8004:** `api/_lib/erc8004-chains.js` (`IDENTITY_REGISTRY_TESTNET` live on Base Sepolia), `api/erc8004/[action].js`, `api/_lib/erc8004-registration-proof.js`.
- **Builder codes:** `api/_lib/x402-builder-code.js` (ERC-8021 suffix encode/parse, `declareBuilderCodeExtension`). Requesting a code from `api.base.dev` registers on Base's mainnet registry under a wallet address: treat that call as a stop-and-ask (a public registration), and build the code path key-ready.
- **Agent wallets:** an agent's EVM wallet is `agent_identities.wallet_address` (see `api/_lib/agent-payout-wallets.js`). The passport binds that key.
- **No passport code exists yet** (checked 2026-12-18: no `passport` module under `api/`).

## Tasks

1. **Record format** (`docs/agent-passport.md` and `api/_lib/agent-passport.js`): `{ agent_id, chain_id, acting_key, account, grants: [{ kind: 'spend-permission'|'policy', token, allowance, period, start, end, payees?, onchain_ref }], erc8004: { registry, agent_id }, basename?, builder_code?, revoke: { how, tx_target }, issued_at, sig }`, signed by the platform's attestation key that already signs attestations (find it: `grep -rn 'signAttestation\|ATTESTATION' api/_lib | head`) and checkable entirely from chain state: every grant points at an onchain object a verifier reads.
2. **Enforcement on Base Sepolia:** with fresh keys, an owner Coinbase Smart Wallet (factory per the reference doc) grants the agent key a spend permission (USDC, per-day allowance, end date); optional: install a Policy if account-policies is deployed on Base Sepolia. Prove: the agent spends within the allowance; a spend above it reverts; the owner revokes; the next spend reverts.
3. **Identity extras on Base Sepolia:** ERC-8004 registration for the agent (testnet registry) and a basename or subname on Base Sepolia if the testnet registrar exists (check); builder code: build the request function, do not call the mainnet API.
4. **API and page:** `GET /api/agents/:id/passport` returns the record plus a live verification block (each grant re-read from chain: active, remaining this period, revoked); a "Passport" panel on the agent's public page showing it in plain words ("This agent may spend up to $5 a day in USDC until 2027-01-31. The owner can revoke this at any time."), with a link to verify on Basescan. Route in `vercel.json`; page work per repo conventions; empty state for agents without a passport.
5. **Tests:** unit tests for record building, signature, and the verification logic with fixed chain reads; a script `scripts/agent-passport-sepolia.mjs` running task 2 and 3 on Base Sepolia (or an anvil fork of Base mainnet when no test funds: fresh keys only), with output saved in the report.
6. **Docs and changelog:** `docs/agent-passport.md`; changelog entry (testnet).

## Definition of done

- [ ] `npx vitest run tests/agent-passport.test.js` passes.
- [ ] The Sepolia (or fork) script output shows grant, in-limit spend, over-limit revert, revoke, post-revoke revert, ERC-8004 registration, with tx hashes.
- [ ] `GET /api/agents/<id>/passport` on `PORT=5561 node server/index.mjs` returns a verified record; the panel renders at `http://localhost:15561` with no console errors.
- [ ] Docs, `vercel.json` route, changelog; `npm run audit:docs` and `npm run check:rules -- --paths <files>` pass.
- [ ] "Agent passport" ticked in `docs/partners/coinbase-todo.md` with the commit hash, noting "mainnet registration: owner".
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/561-coinbase-agent-passport`. |
| A contract is not on Base Sepolia | Run that part on an anvil fork of Base mainnet with fresh keys and say which parts ran where. |
| The builder-code API would register on mainnet | Do not call it; ship the function and put "register builder code for <address>" in the owner list. |
| Basenames testnet registrar missing | Skip basename on testnet, keep the field optional, report it. |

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
