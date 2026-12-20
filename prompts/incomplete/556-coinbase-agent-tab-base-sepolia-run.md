# coinbase 556: run Agent Tab end to end on Base Sepolia with a fresh testnet operator key

**Status (2026-12-20):** fork rehearsal passed (ec4b0eae82); owner: fund the operator and payer that `npm run agent-tab:sepolia` prints (or set the CDP key), then run it for the live Sepolia proof.

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/556-coinbase-agent-tab-base-sepolia-run.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/556-coinbase-agent-tab-base-sepolia-run.md`.

**Priority:** 2 · **Area:** Agent Tab (testnet proof) · **Dev port:** 5556 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 2 item "Testnet run"

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/556-coinbase-agent-tab-base-sepolia-run` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-556` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5556 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5556 npx vite --port 15556 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

The escrow flow passed on an anvil fork, where we forged USDC balances. A real testnet run proves it with real signatures, real blocks and real faucet USDC: the same contract addresses as mainnet, so the only change for mainnet is the operator key, the treasury and the chain id. It is also what the Coinbase meeting demo will point at.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*Testnet run' docs/partners/coinbase-todo.md
ls scripts/agent-tab-*.mjs api/_lib/agent-tab/ api/tab/ 2>/dev/null
ls -la ~/.config/three-ws/agent-tab/ 2>/dev/null || echo "no saved testnet keys"
for rpc in https://sepolia.base.org https://base-sepolia-rpc.publicnode.com; do
  curl -s -X POST $rpc -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"eth_getCode","params":["0xf96815976523E00e65Be8f34cA5e64b4f41EB19c","latest"]}' | head -c 120; echo; done
grep -n -E 'CDP_API_KEY_ID' api/_lib/x402-spec.js | head -3
node -e "import('@coinbase/cdp-sdk').then(m=>console.log(Object.keys(m).slice(0,30)))"
grep -n -A30 '## Agent Tab: status' docs/partners/coinbase-agentic-finance-plan.md | head -40
```

If the plan doc already records a dated Base Sepolia run with tx hashes, rerun the script once to confirm it still passes, record the new run, and close out.

## What is known (re-verify)

- **Same addresses on Base Sepolia:** escrow `0xf96815976523E00e65Be8f34cA5e64b4f41EB19c` and the collectors in `api/_lib/agent-tab/escrow.js` are CREATE2 deployments on both chains; `CHAINS[84532]` has Base Sepolia USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` with EIP-712 domain name `USDC`. Step 0's `eth_getCode` must return bytecode; if it returns `0x`, stop the onchain part and report it (that would contradict the reference doc).
- **Reference flow:** `scripts/agent-tab-fork-test.mjs` (authorize, replay refused, four charges into three captures paying two creators at 70% and a clamped 80%, fee cap and over-capture refused, void returns the rest, refund from the operator's own USDC, reclaim after expiry by the payer). On a real chain you cannot set storage or warp time, so: fund with faucet USDC, and prove reclaim with a tab opened with a short `tabSeconds` (for example 120 s) and wait it out.
- **Keys:** fresh keys only, generated with `generatePrivateKey()`; operator, payer, treasury and two creators. Save them to `~/.config/three-ws/agent-tab/sepolia.json` (mode 600) so a rerun reuses the funded accounts. Never anvil or hardhat default accounts.
- **Funding:** the operator needs a little Base Sepolia ETH for gas; the payer needs test USDC (a few dollars) and no ETH (the signature is gasless); the operator needs about $1 of test USDC for the refund step. The CDP faucet is scriptable through `@coinbase/cdp-sdk` (`requestFaucet` on the EVM client, networks `base-sepolia`, tokens `eth` and `usdc`) with the CDP key we already use for x402 (`CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`); confirm the method name in the installed SDK. Browser faucets are an owner step.
- **Service and routes** (`api/_lib/agent-tab/service.js`, `api/tab/*`) may or may not exist (Step 0). This order does not need them: it drives the escrow helpers directly like the fork test. If they exist, add a second pass through the HTTP routes on `PORT=5556 node server/index.mjs` with `AGENT_TAB_CHAIN_ID=84532` and a non-production database.

## Tasks

1. **Script** `scripts/agent-tab-sepolia-run.mjs` (npm script `agent-tab:sepolia`): loads or creates the five keys, prints their addresses, checks balances, and requests faucet funds through the CDP SDK when a balance is short and the CDP key is present (with a clear message and exit code 2 when funds are short and no faucet works, listing the addresses to fund). Then the full flow from the fork test, adapted to a live chain (waits for receipts, retries on RPC errors with backoff, alternates the two public RPCs), asserting every balance change, and a final reclaim on a short tab. Prints a summary table with every tx hash as a `https://sepolia.basescan.org/tx/...` link and the gas used per step.
2. **HTTP pass** (only if the routes exist): the same open, activate, charge, settle, close through the API, with the visitor's signature produced by the payer key.
3. **Run it** until it passes. Record the run in `docs/partners/coinbase-agentic-finance-plan.md` under "Agent Tab: status" (date, block range, tx links, gas, what was shown), and in `docs/agent-tab.md` if it exists (a "Proven on Base Sepolia" line).
4. **Owner hand-off for mainnet:** in the plan doc, one short list: fund a new operator key with about $5 of Base ETH, set a treasury address, set `AGENT_TAB_CHAIN_ID=8453`, run the migration, deploy. No prompt files for these.

## Definition of done

- [ ] `npm run agent-tab:sepolia` exits 0 on Base Sepolia; the output (with tx links) is in the report.
- [ ] Every assertion from the fork test that applies on a live chain also passes here, plus the real-time reclaim.
- [ ] Keys are in `~/.config/three-ws/agent-tab/sepolia.json` with mode 600 and appear nowhere in git (`git grep -n -i 'privateKey.*0x[0-9a-f]\{64\}'` finds nothing new).
- [ ] The plan doc records the run; "Testnet run" ticked in `docs/partners/coinbase-todo.md` with the commit hash.
- [ ] `npm run check:rules -- --paths <files>` exits 0.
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/556-coinbase-agent-tab-base-sepolia-run`. |
| No CDP key here, or the CDP faucet refuses | Commit the script, push, and put "fund these Base Sepolia addresses from a browser faucet: <addresses>, then run `npm run agent-tab:sepolia`" in the owner list. Leave a dated status line under the title. |
| Faucet rate limit | One request per token per address; reuse the saved keys on reruns instead of making new ones. |
| A step reverts | Decode the revert with viem against `ESCROW_ABI`, compare to the fork test's expectation, fix the script (not the escrow helpers) unless the helpers are wrong; a helper bug is test-first. |
| Reclaim must wait for expiry | Open that tab with `tabSeconds` of 120 and `signWindowSeconds` of 60, then wait on block timestamps, not wall clock. |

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
