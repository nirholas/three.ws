# coinbase 555: an "Open a tab" button for `<agent-3d>` embeds: sign once, see the balance, close

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/555-coinbase-agent-tab-embed-signing-button.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/555-coinbase-agent-tab-embed-signing-button.md`.

**Priority:** 2 · **Area:** `<agent-3d>` web component, Agent Tab · **Dev port:** 5555 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 2 item "Signing button"

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/555-coinbase-agent-tab-embed-signing-button` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-555` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5555 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5555 npx vite --port 15555 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

A visitor on any site that embeds an agent should be able to pay for their own conversation without an account: connect a wallet, sign one gasless message for a ceiling, chat, watch what is left, and close to get the rest back. This order adds that control to the `<agent-3d>` element and sends the tab with each chat request.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A3 '\*\*Signing button' docs/partners/coinbase-todo.md
ls api/tab/ api/_lib/agent-tab/ 2>/dev/null
grep -n -E 'api/tab' vercel.json || echo "no tab routes yet"
grep -n -E "customElements.define|observedAttributes|_apiBase\(\)" src/element.js | head
grep -n -i -E 'eth_requestAccounts|eth_signTypedData|window.ethereum|eip6963' src/element.js src/shared/*.js | head
grep -rn 'x-agent-tab' src api --include=*.js | head
curl -s https://three.ws/api/version; echo
```

## What is known (re-verify)

- **The element:** `src/element.js` (about 4,600 lines) defines `customElements.define('agent-3d', Agent3DElement)` near the end, with `observedAttributes`, `attributeChangedCallback`, and `this._apiBase()` for API calls (for example `/api/agents/:id/embed-policy`, `/api/agents/:id/skill-access`). Find where the chat request is sent and where the element renders its chat UI before adding anything.
- **The tab API** (contract in `_context/coinbase-00-CONTEXT.md`): `POST /api/tab/open { agent_id, payer, max_usd }` → `{ tab, typed_data, token }`; `POST /api/tab/activate { tab_id, signature }`; `GET /api/tab/:id`; `POST /api/tab/:id/close`. The chat request proves the tab with `x-agent-tab: <tab_id>.<token>`. Typed data is `ReceiveWithAuthorization` on USDC (`receiveAuthorizationTypedData` in `api/_lib/agent-tab/escrow.js`); bigints arrive as decimal strings and the wallet call is `eth_signTypedData_v4` with the JSON-stringified typed data, `EIP712Domain` included in `types`.
- **If the routes are missing on main** (Step 0), build the minimal server side this button needs, to the contract and at the contract's paths: the migration, `service.js` with `agentTabConfig`, `openTab`, `activateTab`, `getTab`, `closeTab`, and the three route files plus their `vercel.json` entries and `limits.agentTab`. Skip charging, settling and the cron (another order). Test it the way the contract describes (fresh keys, anvil fork).
- **Wallet discovery:** prefer EIP-6963 (`eip6963:requestProvider`) over `window.ethereum` so multiple wallets work; switch the wallet to the tab's chain (`wallet_switchEthereumChain`, then `wallet_addEthereumChain` for Base Sepolia 84532 or Base 8453) before signing.
- **Opt-in:** owners enable it per embed. Use an attribute such as `tab="on"` plus the agent's setting from `embed-policy`, so no existing embed changes behavior. The element must keep working with no wallet installed (button hidden or explains what is needed).
- **Persistence:** keep `{ tab_id, token, chain_id, expires_at }` in `sessionStorage` per agent id, wrapped in try/catch, so a reload does not lose the tab; never `localStorage` for the token.

## Tasks

1. **Server pieces** only if missing (see above).
2. **UI in the element:** a compact "Open a tab" control in the chat area: amount picker ($1, $2, $5, custom within the server's limits), a one-line explanation ("You sign once. Unused money comes back when you close or after 24 hours."), then the wallet flow: request account, switch chain, `POST /api/tab/open`, `eth_signTypedData_v4`, `POST /api/tab/activate`. States: idle, connecting, waiting for signature, activating (real request), active (balance left from `GET /api/tab/:id`, refreshed after each reply), closing, closed (amount returned and the void tx link to the chain's explorer from `CHAINS`), and every error (rejected signature, wrong chain, `503 agent_tab_not_configured`, `tab_exhausted`) with a next step. Hover, active and focus states; keyboard reachable; works in the element's light and dark themes; respects the element's existing i18n pattern if it has one.
3. **Send the tab:** every chat request the element makes adds `x-agent-tab` while a tab is active. When the server says the tab is exhausted, show "Tab used up" with Close and Open again.
4. **Close:** `POST /api/tab/:id/close`, then show the returned amount. Also show the escape hatch: after expiry the visitor can reclaim held money themselves (link to `docs/agent-tab.md`, or the plan doc if that page does not exist yet).
5. **Tests:** a unit test for the typed-data serialization (bigint strings, `EIP712Domain` present) and the header builder; an e2e test (Playwright, existing config) that loads a page with `<agent-3d tab="on">` against `PORT=5555 node server/index.mjs` backed by an anvil fork, injects an EIP-1193 provider backed by a fresh viem account (a test harness, not product code), opens a $1 tab, sends one message, sees the balance drop, closes.
6. **Docs:** the `<agent-3d>` attribute reference (find it: `grep -rln "observedAttributes\|agent-3d" docs | head`) documents `tab`; `docs/agent-tab.md` gets a "For visitors" section (create the file with it if missing); changelog entry.

## Definition of done

- [ ] With `tab` unset, `<agent-3d>` renders and behaves exactly as before (existing element tests pass).
- [ ] The e2e test passes and its run shows authorize and void tx hashes on the fork.
- [ ] Manual check in a real browser at `http://localhost:15555` (Vite with `DEV_API_PROXY=http://localhost:5555`) with a wallet on Base Sepolia, or the injected provider if no wallet is available: no console errors; screenshots of active and closed states in the report.
- [ ] Docs and changelog updated; `npm run audit:docs` and `npm run check:rules -- --paths <files>` pass.
- [ ] "Signing button" ticked in `docs/partners/coinbase-todo.md` with the commit hash.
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/555-coinbase-agent-tab-embed-signing-button`. |
| No browser wallet in this environment | Use an injected EIP-1193 provider backed by a fresh viem account in the test harness; say so in the report. |
| `src/element.js` is being edited by another session | Put the tab UI in its own module (`src/agent-tab/tab-control.js`) and touch `element.js` only at the mount point and the chat request. |
| Bundle size budget fails | Lazy-load the tab module only when `tab="on"`. |
| The server routes appear mid-run from another order | Pull, drop your duplicates, use theirs if they match the contract. |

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
