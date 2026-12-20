# coinbase 569: plan for three.ws credits as a stablecoin (plan document only; legal review is the owner's)

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/569-coinbase-credits-stablecoin-plan.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/569-coinbase-credits-stablecoin-plan.md`.

**Priority:** 4 · **Area:** Credits strategy (docs) · **Dev port:** 5569 (not used) · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 4 item "Credits as a stablecoin"; plan section 5

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/569-coinbase-credits-stablecoin-plan` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-569` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5569 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5569 npx vite --port 15569 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

three.ws credits are dollars inside our database today. As a token, credits could pay x402 endpoints directly, move between agents with a memo linking each transfer to the call it paid for, and be redeemed for USDC at par from a pool. Coinbase and Base ship the audited parts (an issuer codebase with ERC-3009, native B-20 tokens with a policy registry, a 1:1 swap pool). Issuing a token that represents dollars may be money transmission, so this order writes the **plan only**: options, trade-offs, what it would take, and the exact questions for a lawyer. No contract is written, deployed or minted, on any network.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*Credits as a stablecoin' docs/partners/coinbase-todo.md
ls docs/partners/ | grep -i -E 'stablecoin|credits'
grep -n -A30 '## 2. Stablecoins' docs/partners/coinbase-open-source-reference.md | head -60
grep -n -A10 'Credits as a stablecoin' docs/partners/coinbase-agentic-finance-plan.md
ls ~/reports 2>/dev/null | grep -i -E 'compliance|law' ; ls docs/compliance/ 2>/dev/null | head
grep -n -i -E 'money transmi' docs/coinbase-business.md docs/compliance/*.md 2>/dev/null | head
for r in coinbase/custom-stablecoin coinbase/stable-swapper base/base-std; do gh api repos/$r --jq '.full_name + " pushed " + .pushed_at' 2>/dev/null; done
grep -n -E 'credit_ledger|balance' api/_lib/credits.js | head -10
```

## What is known (re-verify)

- **Building blocks** (`docs/partners/coinbase-open-source-reference.md`, section 2): coinbase/custom-stablecoin (audited March and August 2026; beacon-proxy ERC-20 with ERC-3009 and ERC-2612, per-minter rate limits, blocklist, pause, memo mints; `deployB20` path; a Solana mint-controller program; "[I] works with x402 `exact` and the commerce-payments ERC-3009 collector as they are"); native B-20 tokens on Base (factory precompile live since 2026-06-25 on mainnet and Sepolia; roles, supply cap, `transferWithMemo`, policy registry for allowlists; **no ERC-3009**, so x402 `exact` would need Permit2); coinbase/stable-swapper (UUPS pool, 1:1 swaps, fee in bps, optional caller allowlist; Solana version audited).
- **Legal flag** already on main: the reference doc ("Legal: issuing a token that represents dollars may be money transmission. Get legal review before any mainnet issue.") and `docs/coinbase-business.md` ("Selling other people's work through this account ... can need a money transmitter license"). Compliance research lives in `docs/compliance/` (platform laws) if present; Step 0 checks.
- **Credits today:** one credit is one US dollar (`docs/ai-charges.md`); balance and ledger in `api/_lib/credits.js`; bought with SOL, USDC, $THREE or Coinbase.
- **Solana first:** our users are on Solana. The plan must weigh a Solana-native option (the issuer codebase's Solana mint-controller) against Base, and lead with whichever serves Solana users best; never propose moving credits off Solana as the default.
- **$THREE:** credits-as-a-token must not be framed as a second promoted coin. State plainly that it is a dollar-denominated balance, and that $THREE stays the platform's promoted coin.

## Tasks

1. **Plan** `docs/partners/coinbase-credits-stablecoin-plan.md`: problem and goal (what a token gives credits that the database does not); options compared in one table: (A) issuer ERC-20 on Base, (B) native B-20 on Base restricted by the policy registry to three.ws agents, (C) the Solana mint-controller path, (D) stay off-chain and use USDC directly (the do-nothing baseline); per option: audit status, x402 compatibility (ERC-3009 or Permit2), memo support, who can hold it, redemption at par (stable-swapper pool, reserves needed), operational load (minter keys, rate limits, pause), cost, and what changes in `api/_lib/credits.js`. A recommendation with the reasons, and what would change it.
2. **Legal questions** (a numbered list for counsel, not answers): money transmission at federal and state level for a closed-loop credit token vs an open, transferable one; whether restricting holders to three.ws agents (allowlist) changes the analysis; redemption at par and reserve requirements; stablecoin-specific rules in force as of the date (state the date and that it must be re-checked); consumer disclosures; the UK and EU angle if relevant to our users. Cite only primary sources you actually read today, with dates; where you have none, write the question without asserting law.
3. **Gates** spelled out at the end: legal review (owner), any testnet prototype only after that, any mainnet issue a separate owner decision; nothing in this order deploys or mints.
4. **Wire it:** link from `docs/partners/coinbase-agentic-finance-plan.md` (section 5) and from the to-do item. No changelog entry (internal doc).

## Definition of done

- [ ] `docs/partners/coinbase-credits-stablecoin-plan.md` exists with the options table, a recommendation, the legal question list, and the gates.
- [ ] Every factual claim about an upstream repo carries a link and the date read; no claim of law without a dated primary source.
- [ ] `grep -n -i -E 'partner|guarantee|risk-free' docs/partners/coinbase-credits-stablecoin-plan.md` prints nothing but the path segment `docs/partners`.
- [ ] `npm run check:rules -- --paths <files>` exits 0; `npm run audit:docs` passes.
- [ ] "Credits as a stablecoin" annotated in `docs/partners/coinbase-todo.md`: "plan written <hash>; owner: legal review" (tick it, since the build half is a plan).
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/569-coinbase-credits-stablecoin-plan`. |
| Tempted to prototype a token "just on testnet" | Not in this order: the plan says legal review comes first. |
| Unsure about the law | Write the question, not an answer; the owner takes it to counsel. |
| The plan wants to name a non-Coinbase stablecoin or protocol | Commit gate: keep that comparison in the working tree, commit the rest, list it in the owner message. |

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
