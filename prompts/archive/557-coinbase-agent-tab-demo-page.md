# coinbase 557: Agent Tab demo page on Base Sepolia: sign once, chat, watch the payouts, close and get the rest back

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/557-coinbase-agent-tab-demo-page.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/557-coinbase-agent-tab-demo-page.md`.

**Priority:** 3 · **Area:** Agent Tab (demo page) · **Dev port:** 5557 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 3 item "Agent Tab demo"

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/557-coinbase-agent-tab-demo-page` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-557` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5557 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5557 npx vite --port 15557 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

For the Coinbase meeting we show, not tell: one page where a visitor signs once with no gas, chats with a 3D agent, sees every payout land onchain (the platform's share and the owner's or creator's share as separate legs), closes, and sees the unused money come back. It runs on Base Sepolia with test USDC, using the same escrow contract as mainnet, so it is honest about what it is.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*Agent Tab demo' docs/partners/coinbase-todo.md
ls api/_lib/agent-tab/ api/tab/ api/cron/agent-tab-sweep.js 2>/dev/null
grep -n -E '^export' api/_lib/agent-tab/service.js 2>/dev/null
grep -n -E 'api/tab' vercel.json || echo "no tab routes yet"
grep -rn 'x-agent-tab\|readTabHeader' api src --include=*.js | head
ls pages/ | grep -i -E 'tab|demo' ; grep -n '"/agent-tab' data/pages.json
grep -n "credits" vite.config.js | head -3; grep -n '"/credits"' vercel.json
curl -s https://three.ws/api/version; echo
```

## What is known (re-verify)

- **What may already exist** (other orders build to the contract in `_context/coinbase-00-CONTEXT.md`): the migration, `api/_lib/agent-tab/service.js`, `/api/tab/*` routes, the cron, the `<agent-3d tab="on">` control, and the billing hook that bills a visitor's tab from `openAgentCharge` (`api/_lib/ai-billing.js`) when `x-agent-tab` is sent. Use every piece that exists. Build only the missing pieces this page needs, to the contract and at its paths: open, activate, charge, settle, close, get, and the tab path of the billing hook (without the owner-markup settings UI). Do not fork a parallel "demo-only" charging path: the demo must exercise the real one.
- **Escrow helpers:** `api/_lib/agent-tab/escrow.js` (`CHAINS[84532]`, Base Sepolia USDC, explorer `https://sepolia.basescan.org`) and `meter.js` (`planCaptures`: one capture per fee receiver; `shouldSettle`).
- **Payout legs:** each capture pays `amount - fee` to the treasury (receiver) and `fee` to the named fee receiver. For the demo, the demo agent's owner markup (`meta.tab.markup_bps`, payout `meta.tab.payout_address`, contract "Owner markup") is the visible second leg; use a fresh Base Sepolia address for it.
- **Pages:** a page is `pages/<name>.html` + `src/<name>.js`, registered in the Rollup inputs of `vite.config.js`, routed in `vercel.json` (see how `/credits` maps to `/credits.html`), and listed in `data/pages.json`. Use path `/agent-tab` (check it is free).
- **Embed:** `<agent-3d>` is `src/element.js`. If the `tab` attribute exists, the page embeds `<agent-3d tab="on">`; if not, the page drives the same API itself and embeds the agent without it.
- **Cost honesty:** visitors pay test USDC, while the model call costs us real money. Pick the cheapest paid model that answers well, cap messages per tab (for example 20) and tab size ($2), and rate-limit per IP. Say on the page that it is Base Sepolia test money.
- **Settling for the demo:** the cron may not run in production (no crons run there today). The page settles on demand through the service (a "Pay out now" button that calls a settle route, or settle after each reply when pending passes a low demo threshold) so payouts are visible within seconds.

## Tasks

1. **Server pieces** only if missing (see above), plus, if needed, two small routes: `GET /api/tab/config` (`{ enabled, chain_id, min_usd, max_usd }`) and `POST /api/tab/:id/settle` (token-protected). Extend `GET /api/tab/:id` with `captures: [{ tx, amount_usd, fee_usd, fee_receiver }]` and `charges` (amount, memo, time). Update the contract section in `_context/coinbase-00-CONTEXT.md` in the same commit if you add these.
2. **Demo agent:** a real three.ws agent record for the demo (created through the normal API or a seed script under `scripts/`), with a paid model, `meta.tab.markup_bps` 2000 and a fresh testnet payout address. No mainnet anything.
3. **Page** `/agent-tab`: three panels on desktop, stacked on mobile: (a) the agent with chat; (b) "Your tab": held, spent, left, a live list of charges; (c) "Payouts": each capture with both legs and a Basescan link, and the final void with the amount returned. Steps across the top: Connect, Sign once, Chat, Close. Empty, loading (skeletons) and error states for each panel; every control has hover, active and focus states; GPC honored like other pages; no fake data, everything from the API.
4. **Run it for real** on Base Sepolia with a funded fresh payer (CDP faucet via `@coinbase/cdp-sdk` with the existing CDP key if present, else the owner funds the printed addresses): open $2, five messages, see at least two captures with two legs, close, see the void. Record tx links.
5. **Tests:** Playwright e2e against `PORT=5557 node server/index.mjs` (non-production DB) on an anvil fork of Base mainnet with fresh keys and an injected EIP-1193 test provider: the full flow renders the right numbers. Unit tests for any new server code.
6. **Docs:** `docs/agent-tab.md` gets a "Try it" section (create the file with it if missing); `docs/partners/coinbase-agentic-finance-plan.md` "For the meeting" points at `/agent-tab`; `data/pages.json` entry; changelog entry; `npm run build:pages` and `npm run audit:docs`.

## Definition of done

- [ ] `/agent-tab` works locally at `http://localhost:15557` (Vite with `DEV_API_PROXY=http://localhost:5557`) with no console errors; screenshots of each step in the report.
- [ ] A real Base Sepolia run: tx links for authorize, each capture and the void in the report.
- [ ] Playwright e2e passes; any new unit tests pass.
- [ ] Page registered in `vite.config.js`, `vercel.json`, `data/pages.json`; `npm run build:pages` and `npm run audit:docs` pass.
- [ ] `npm run check:rules -- --paths <files>` exits 0.
- [ ] "Agent Tab demo" ticked in `docs/partners/coinbase-todo.md` with the commit hash.
- [ ] Everything committed and pushed: `git log origin/main --oneline -5`. The page is live only after the owner deploys (and only on Base Sepolia until the owner sets mainnet config).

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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/557-coinbase-agent-tab-demo-page`. |
| Pieces from other Agent Tab orders land mid-run | Pull, keep theirs where they match the contract, delete your duplicates before committing. |
| No test USDC and no CDP faucet | Finish the page and the fork e2e; put "fund <payer address> with Base Sepolia USDC, then rerun step 4" in the owner list with a dated status line. |
| Model cost worries | Cheapest paid model, low caps, per-IP limit; report the cost per demo run. |
| No wallet in this environment | Injected EIP-1193 provider backed by a fresh viem account in tests; a real wallet run is an owner check before the meeting. |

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
