# coinbase 554: a visitor's Agent Tab pays for their messages, with an owner markup paid to the owner

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/554-coinbase-agent-tab-billing-hook-markup.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/554-coinbase-agent-tab-billing-hook-markup.md`.

**Priority:** 2 · **Area:** AI billing, Agent Tab · **Dev port:** 5554 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 2 items "Billing hook" and "Owner markup"

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/554-coinbase-agent-tab-billing-hook-markup` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-554` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5554 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5554 npx vite --port 15554 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

Today an embedded agent's model is paid by its owner, and a visitor's message is paid only if the owner set a dollar budget at `/spend`; otherwise a free model answers (`docs/ai-charges.md`, "Who pays when an agent uses its own model"). With an Agent Tab, the visitor pays for themselves from USDC they signed for once. The owner may add a markup that is paid to them on every capture. Our own margin (the `AI_CHARGES` rules) stays exactly as it is.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
git log --oneline -5 -- api/_lib/ai-billing.js api/_lib/agent-tab/
grep -n -E '\*\*(Billing hook|Owner markup)\.' docs/partners/coinbase-todo.md
ls api/_lib/agent-tab/ api/tab/ 2>/dev/null; ls api/_lib/migrations/ | grep -i agent_tab
grep -n -E '^export (async )?function' api/_lib/ai-billing.js
grep -rn 'openAgentCharge' api --include=*.js | grep -v '^api/_lib/ai-billing.js'
grep -rn 'markup_bps\|meta.tab\|x-agent-tab' api src --include=*.js | head
grep -rn 'getInferenceBudget' api/_lib --include=*.js | head -3
npx vitest run tests/ai-billing.test.js 2>&1 | tail -5
```

## What is known (re-verify)

- **The hook point:** `openAgentCharge({ agent, callerId, ...call })` in `api/_lib/ai-billing.js`. It resolves the rule (`resolveAiCharge`), returns `unbilled(rule)` for free rules, returns `null` (free model answers) when a visitor calls and the agent has no budget (`getInferenceBudget(agent.meta)`), otherwise calls `openAiCharge({ ...call, userId: agent.user_id, agent })`, which holds credits, then `settle()` takes the real price via `priceAiCall` and `chargeInference`, then `close()` releases the hold. The returned object shape (`billed`, `rule`, `settle`, `close`) is what every caller uses.
- **Callers** (GitHub code search, 2026-12-18): `api/chat.js`, `api/agent-ask.js`, `api/_lib/agent-brain.js`, `api/llm/anthropic.js`. Each must pass the visitor's tab (from the `x-agent-tab: <tab_id>.<token>` header) down to `openAgentCharge`; find where each reads the request.
- **Pricing stays ours:** `priceAiCall({ rule, ... })` already applies our multiplier (default 1.2x, `docs/ai-charges.md`). The visitor pays `price * (1 + markup_bps / 10000)`; the platform keeps `price` exactly as today; the owner gets the markup.
- **How the owner gets paid:** one tab can pay a creator on each escrow capture through the fee leg (`planCaptures` in `api/_lib/agent-tab/meter.js`). The contract (`_context/coinbase-00-CONTEXT.md`, "Owner markup") records each charge with `creator = owner payout address` and `creatorShareBps = floor(markup_bps * 10000 / (10000 + markup_bps))`, which `normalizeCharge` clamps to the tab's signed `maxFeeBps`. Payout address: `meta.tab.payout_address`, else the first `0x` address from `agentPayoutWallets(agentId)` (`api/_lib/agent-payout-wallets.js`: paid-service payout addresses, the agent's EVM wallet). No EVM address means no markup is charged, and the settings UI says why.
- **Agent settings:** markup lives at `meta.tab.markup_bps` (0 to 10000) on the agent row. Find where an owner edits agent meta today (`grep -rn "meta" api/agents/ | grep -i -E 'patch|update' | head`; `/spend` is `pages/spend.html` + `src/spend-page.js`, API `api/spend/me.js`) and add the field there with validation.
- **The service may not exist yet.** The server order builds `api/_lib/agent-tab/service.js`, the `agent_tabs` / `agent_tab_charges` migration and routes. If Step 0 shows they are missing, build the minimal pieces this hook needs, to the contract and at the contract's paths: the migration file, and in `service.js` at least `agentTabConfig`, `findActiveTab` and `chargeTab` (with the same names and semantics the contract gives), so the server order finds and extends them. Do not build routes or the cron here.

## Tasks

1. **Service pieces** (only if missing): migration `api/_lib/migrations/20261218120000_agent_tabs.sql` and `service.js` exports `agentTabConfig`, `findActiveTab`, `chargeTab`, `getTab`, to the contract.
2. **Hook.** Add an optional `tab` argument (`{ id, token }`) to `openAgentCharge`. When the caller is not the owner, `agentTabConfig()` is set, and `findActiveTab({ agentId: agent.id, tabId, token })` returns an active tab: return a charge object with the same shape whose `settle()` prices the call exactly as today (`priceAiCall`, same served-vs-picked rules), multiplies by the markup, converts to USDC units (round half up to the unit), and calls `chargeTab` with `call_id` = the call id, `creator`/`creatorShareBps` for the markup, memo `<provider>/<model>`. `close()` is a no-op (no credit hold). If the tab cannot cover the expected price, fall through to today's path (owner budget, else free model) and tell the visitor through the existing response field the caller uses for billing notices, never a silent failure. Never charge both the tab and the owner for one call.
3. **Callers.** Parse `x-agent-tab` once in a small helper (`api/_lib/agent-tab/header.js`, exported `readTabHeader(req)`), and pass it through the four callers. CORS for the embed origins must allow the header (check `cors()` options in each route).
4. **Owner markup setting.** Validate and store `meta.tab.markup_bps` and optional `meta.tab.payout_address` (checksummed EVM address) through the existing agent-settings path; show it in the owner UI that edits that agent's spending (the `/spend` page is the likely home) with the effective visitor price for one example message and the payout address that will receive it, plus the empty state "Add an EVM payout address to earn a markup".
5. **Tests:** extend `tests/ai-billing.test.js` (or add `tests/ai-billing-agent-tab.test.js`): visitor with active tab is billed to the tab, not the owner, and no credit hold is taken; markup math (0, 1000, 10000 bps; rounding); share bps formula and clamp to `maxFeeBps`; no payout address means no markup; exhausted tab falls back to today's behavior; owner talking to their own agent is unchanged; a crisis message still gets a free answer (existing rule). Run the whole `tests/ai-billing*.test.js` set.
6. **Docs:** `docs/ai-charges.md` "Who pays when an agent uses its own model" gains the tab case and the markup; `docs/agent-tab.md` gains an "Owner markup" section (create the file with that section and a one-paragraph intro if it does not exist); changelog entry (off until configured).

## Definition of done

- [ ] `npx vitest run tests/ai-billing.test.js tests/ai-billing-agent-tab.test.js` (or the file you extended) passes.
- [ ] `grep -rn 'readTabHeader' api` shows all four callers wired.
- [ ] Local proof on `PORT=5554 node server/index.mjs` with a non-production database and a tab row created through the service on an anvil fork (fresh keys): a visitor chat request with `x-agent-tab` records an `agent_tab_charges` row with the marked-up amount and the owner's address; without the header the behavior is unchanged. Commands and rows in the report.
- [ ] Owner setting saved and shown in the UI, exercised in a browser at `http://localhost:15554` (Vite with `DEV_API_PROXY=http://localhost:5554`), no console errors.
- [ ] Docs and changelog updated; `npm run audit:docs` and `npm run check:rules -- --paths <files>` pass.
- [ ] "Billing hook" and "Owner markup" ticked in `docs/partners/coinbase-todo.md` with commit hashes.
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/554-coinbase-agent-tab-billing-hook-markup`. |
| The server order is mid-flight on `service.js` | Pull, re-read, add only the exports you need with the contract's names; if they now exist, use theirs. |
| A caller has no access to the request headers | Thread the parsed tab through the call chain from the route that has `req`; never read a global. |
| Agent meta update path is unclear | Use the route the `/spend` page already uses for `meta` budget fields (that is where owners set visitor spending today). |
| Markup rounding disagreement | Round the visitor price up to the USDC unit, the platform share exact, the remainder to the owner; test it. |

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
