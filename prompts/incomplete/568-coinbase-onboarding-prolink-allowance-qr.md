# coinbase 568: onboarding: a Prolink QR code on an agent that grants a monthly allowance with one signature

**Status (2026-12-20):** Prolink allowance QR built (59bcd42698, 772e3008e9); owner: fund the live run (see the doc), deploy, scan with the Base app; Apple Pay needs Onramp approval, Base Verify a Coinbase key.

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/568-coinbase-onboarding-prolink-allowance-qr.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/568-coinbase-onboarding-prolink-allowance-qr.md`.

**Priority:** 4 · **Area:** Onboarding, spend permissions (Base) · **Dev port:** 5568 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 4 item "Onboarding" (the Prolink QR part only); plan section 11

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/568-coinbase-onboarding-prolink-allowance-qr` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-568` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5568 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5568 npx vite --port 15568 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

The lowest-friction way to fund an agent is one scan and one signature: a QR code beside the avatar that opens the Base app with a monthly allowance (for example $10 a month in USDC) for that agent, already filled in. Prolink links (`base.app/base-pay?p=...`) carry a spend-permission signature request compressed enough for a QR code, an NFC tag or a chat message. Once approved, the agent's spender key can pull up to the allowance each period, and the person can revoke it at any time.

**Out of scope (owner or Coinbase gated, no work here):** the Apple Pay guest onramp needs Coinbase's Onramp approval; Base Verify trials need a Coinbase key and Base Verify on mainnet. Mention them only as "later" in docs.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*Onboarding' docs/partners/coinbase-todo.md
grep -n -E '"@base-org/account"|"qrcode"|"viem"' package.json
npm view @base-org/account version time.modified --json 2>/dev/null | head -5
gh api 'repos/base/account-sdk/git/trees/HEAD?recursive=1' --jq '.tree[].path' | grep -i prolink | head
gh api repos/base/account-sdk/contents/packages/account-sdk/src/interface/public-utilities/prolink --jq '.[].name'
gh api 'repos/coinbase/spend-permissions/git/trees/HEAD?recursive=1' --jq '.tree[].path' | grep -i -E 'README|deploy' | head -5
grep -rn -i 'prolink\|spend.permission' api src --include=*.js -l | head
```

## What is known (re-verify)

- **Prolink** (`docs/partners/coinbase-open-source-reference.md`, "base/account-sdk"): protobuf-compressed links to `base.app/base-pay?p=...` carrying `sendCalls`, a spend-permission signature request, or an EIP-3009 signature request; source `packages/account-sdk/src/interface/public-utilities/prolink` (with `createProlinkUrl` and tests) in base/account-sdk (v2.6.0 on 2026-12-18). Use the published `@base-org/account` package's exported prolink utilities (an open-source library, not a paid API); pin an exact version at least two weeks old.
- **Spend permissions** (`coinbase/spend-permissions`): SpendPermissionManager (address `0xf852…67Ad` in the reference; copy the full address from the repo README and confirm it on Base Sepolia with `eth_getCode`), per-period allowance, `revokeAsSpender`, `approveWithRevoke` for upgrades. The spender is the agent's EVM key (`agent_identities.wallet_address`; see `api/_lib/agent-payout-wallets.js`) or a dedicated spender.
- **QR:** three.ws already depends on `qrcode` (^1.5.4). Use it; no new QR dependency.
- **Where it shows:** the agent's public page and, opt-in, the `<agent-3d>` embed (`src/element.js`) behind an attribute such as `allowance="10"`.
- **Activation:** after the person approves in the Base app, we learn of it by reading SpendPermissionManager state onchain for the permission hash (and events), never by trusting a redirect.

## Tasks

1. **Library** `api/_lib/allowance-prolink.js`: build the spend-permission request (account unknown until approval, spender = agent key, token = USDC on the target chain, allowance, period 30 days, start, end), encode it as a Prolink URL with `@base-org/account`, and compute the permission hash we will watch. Chain from config: Base Sepolia (84532) by default for testing; Base mainnet only by owner config.
2. **API:** `POST /api/agents/:id/allowance-link { monthly_usd }` (owner or visitor; rate-limited) → `{ url, qr_svg, permission_hash, chain_id }`; `GET /api/agents/:id/allowance/:hash` reads onchain status (pending, active with remaining this period, revoked). Routes in `vercel.json`.
3. **UI:** a "Fund this agent monthly" card on the agent page with the QR, the plain terms ("Up to $10 a month in USDC for this agent. Cancel any time in your wallet."), live status after scanning, and the embed attribute. Empty, loading, error states; keyboard and focus states.
4. **Proof on Base Sepolia:** with fresh keys, generate a link, approve it by signing the same request with a fresh Coinbase Smart Wallet on Base Sepolia from a script (the Base app cannot be driven headless: the script signs the identical payload the link carries), then spend once as the spender within the allowance, show an over-allowance spend reverts, revoke, show the next spend reverts. Fund with the CDP faucet via `@coinbase/cdp-sdk` and the existing CDP key if present.
5. **Tests:** link encoding round-trip (decode with the SDK's own decoder), permission hash matches the contract's `getHash` read on Sepolia (fixed vector), status reader for each state, route validation.
6. **Docs:** `docs/agent-allowance.md` (what the person approves, how to cancel, what the agent can and cannot pull, testnet now, mainnet by owner config, Apple Pay and Base Verify as later and gated); changelog entry.

## Definition of done

- [ ] `npx vitest run tests/allowance-prolink.test.js` passes.
- [ ] Base Sepolia script output: approve, in-limit spend, over-limit revert, revoke, post-revoke revert, with tx links.
- [ ] Card renders with a scannable QR at `http://localhost:15568` (Vite with `DEV_API_PROXY=http://localhost:5568`, API on `PORT=5568 node server/index.mjs`), no console errors; a phone scan of the QR opens the Base app link (owner check if no phone here: put it in the owner list).
- [ ] Docs and changelog; `npm run audit:docs` and `npm run check:rules -- --paths <files>` pass.
- [ ] "Onboarding" annotated in `docs/partners/coinbase-todo.md`: "Prolink QR done <hash>; Apple Pay onramp: owner (Onramp approval); Base Verify: Coinbase key + mainnet" (leave the box unticked, since two parts remain gated).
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/568-coinbase-onboarding-prolink-allowance-qr`. |
| `@base-org/account` does not export the prolink helpers | Read the package's exports; if prolink is internal, port the encoder from the pinned upstream source with its license header and a round-trip test against the SDK's decoder or upstream test vectors. |
| SpendPermissionManager not on Base Sepolia | Run the proof on an anvil fork of Base mainnet with fresh keys; say so. |
| Adding a dependency feels heavy | It is the official open-source SDK for this exact feature; pin it and lazy-load it on the page. |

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
