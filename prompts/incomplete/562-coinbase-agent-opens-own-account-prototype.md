# coinbase 562: prototype "an agent opens its own account" with the Wallet MCP key sign-in (prototype only, not shipped)

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/562-coinbase-agent-opens-own-account-prototype.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/562-coinbase-agent-opens-own-account-prototype.md`.

**Priority:** 4 · **Area:** Agent wallets (prototype) · **Dev port:** 5562 (not used) · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 4 item "An agent opens its own account"; plan section 4

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/562-coinbase-agent-opens-own-account-prototype` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-562` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5562 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5562 npx vite --port 15562 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

Brian Armstrong's line on 2026-12-17: an agent should be able to open its own account. Coinbase Wallet MCP already turns any raw EVM key into a gas-sponsored Coinbase Smart Wallet through EIP-7702, with no Coinbase account. If third parties may use that sign-in, a new three.ws agent gets a working wallet in one step. The API is undocumented and may not be open to us, so this order builds a **prototype** that is ready to try the moment Coinbase says yes, and ships nothing to users.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*An agent opens its own account' docs/partners/coinbase-todo.md
mkdir -p /tmp/cb-agents && gh api repos/coinbase/agents/contents/skills/wallet-mcp/scripts/agent-wallet.mjs --jq .content | base64 -d > /tmp/cb-agents/agent-wallet.mjs
wc -l /tmp/cb-agents/agent-wallet.mjs
grep -n -E 'byok|cdp-siwe-login-v1|projectId|7702|idempotencyKey' /tmp/cb-agents/agent-wallet.mjs | head -40
gh api repos/coinbase/agents/contents/skills/wallet-mcp/README.md --jq .content 2>/dev/null | base64 -d | grep -n -i -E 'experimental|local agent wallet|terms' | head
ls prototypes/ experiments/ 2>/dev/null | head; grep -n -i 'third parties may use' docs/partners/coinbase-2026-12.md
```

If Step 0 shows Coinbase has documented or opened the sign-in for third parties, note it in the report; this order still stays a prototype (shipping is a new decision).

## What is known (re-verify)

- **The flow** (`docs/partners/coinbase-open-source-reference.md`, "Wallet MCP with your own key", from `skills/wallet-mcp/scripts/agent-wallet.mjs` near line 5824 on 2026-12-18): `POST /byok/challenge {address}`, then `/byok/verify` with a signature over `keccak("cdp-siwe-login-v1" ‖ projectId ‖ keccak(msg))`; the server sets the key up as a Coinbase Smart Wallet via EIP-7702 (delegation proxy and implementations listed in the reference); the same MCP tools then work under a rolling 24-hour USD limit; `idempotencyKey` guards replays for 24 hours. Line numbers drift: find the code by the strings in Step 0.
- **Unknowns ([I] in the reference):** whether third parties may call this server API; it is marked Experimental. That is why **any live call to Coinbase's server is a stop-and-ask**: it would register our agent key with a service whose terms for third parties are unknown, which is close to creating an account. Everything else (reading their client code, reimplementing the message construction, unit tests, an EIP-7702 delegation on an anvil fork of Base mainnet) is fine.
- **Ask tracked elsewhere:** "whether third parties may use the Wallet MCP key sign-in" is one of our asks (`docs/partners/coinbase-2026-12.md`, "What to ask for").
- **Agent keys in three.ws:** agents have custodial EVM wallets (`agent_identities.wallet_address`; see `api/_lib/agent-payout-wallets.js` and `api/_lib/x402/wallet-custody.js`). The prototype uses a fresh key, never a real agent's.

## Tasks

1. **Read** `agent-wallet.mjs` end to end for the sign-in, the session it returns, how tools are called with it, and how 7702 setup is triggered. Write a short protocol note `docs/partners/coinbase-wallet-mcp-byok-notes.md`: each request and response shape, the signed message construction, where `projectId` comes from, limits, replay protection, and the open questions for Coinbase. Cite upstream paths and the commit you read.
2. **Prototype module** `prototypes/wallet-mcp-byok/` (a self-contained folder with its own README and `package.json`, outside the product bundle): `signIn({ account, projectId, baseUrl })` building the exact message and signature, `withSession` for MCP tool calls, and a CLI `node prototypes/wallet-mcp-byok/cli.mjs --dry-run` that prints every request it would send without sending it.
3. **Tests:** run their message construction once from `/tmp/cb-agents/agent-wallet.mjs` (a child process, or by extracting the function) for a fixed test key and fixed inputs, and paste the resulting hash and signature into the test as a fixed vector with a comment naming the upstream commit; our implementation must produce identical bytes. Do not vendor their code into the repo. No network in tests.
4. **Fork proof of the 7702 part:** on an anvil fork of Base mainnet with a fresh key, sign and send an EIP-7702 authorization delegating to the Coinbase Smart Wallet delegation proxy named in the reference (copy the full address from base/eip-7702-proxy), then show the account executes a batched call. This proves our side of the setup without touching Coinbase's server.
5. **Gate the live call:** the CLI refuses to send without `--live` and prints "Live sign-in calls Coinbase's undocumented server API. Ask Coinbase first (see coinbase-2026-12.md asks)." Put "approve one live sign-in with a fresh key, after Coinbase answers" in the owner list.

## Definition of done

- [ ] `docs/partners/coinbase-wallet-mcp-byok-notes.md` and `prototypes/wallet-mcp-byok/` exist; README says prototype, not shipped.
- [ ] `node --test prototypes/wallet-mcp-byok/test/*.test.mjs` (or vitest) passes, including the byte-for-byte message test.
- [ ] Fork 7702 proof output with tx hashes in the report; fresh keys only.
- [ ] `node prototypes/wallet-mcp-byok/cli.mjs --dry-run` prints the full request sequence; no live call was made (state it).
- [ ] `npm run check:rules -- --paths <files>` exits 0.
- [ ] Item in `docs/partners/coinbase-todo.md` annotated "prototype done <hash>; shipping waits on Coinbase" (box stays unticked until the owner decides).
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/562-coinbase-agent-opens-own-account-prototype`. |
| Their script is minified or bundled | Search by the strings in Step 0; read around them; note the upstream commit. |
| Tempted to try one live sign-in "just to see" | Don't. It is the stop-and-ask in this order; owner list. |
| The 7702 proxy address cannot be confirmed from upstream | Read it from base/eip-7702-proxy README or deployments; `eth_getCode` on the fork must show code. |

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
