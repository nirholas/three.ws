# coinbase 565: proactive commerce: the watch agent pre-signs a purchase that lands only when its condition holds

**Upstream (2026-12-20):** signature enforcement is still not on: `--validity-signature-mode` defaults to `Off` in base/base `crates/builder/cli/src/args.rs`. Of the hardening PRs, [#7027](https://github.com/base/base/pull/7027) merged 2026-12-18 and [#7026](https://github.com/base/base/pull/7026) merged 2026-12-19; [#7021](https://github.com/base/base/pull/7021) and [#7036](https://github.com/base/base/pull/7036) (the `txpool_content` leak) are still open. Source: order 570's check.

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/565-coinbase-proactive-commerce.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/565-coinbase-proactive-commerce.md`.

**Priority:** 4 · **Area:** Watch agent, Base conditional transactions · **Dev port:** 5565 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 4 item "Proactive commerce"; plan section 6

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/565-coinbase-proactive-commerce` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-565` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5565 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5565 npx vite --port 15565 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

a16z's "buy before you ask": the wearable agent signs a purchase now ("when my USDC arrives", "when this balance drops below X") and the chain itself holds it until the condition is true, with no keeper service of ours. Base's `base_sendRawTransactionValidity` does that with balance, storage-slot, block and nonce predicates. Until Base **enforces** the signed predicates, someone could strip them and land the transaction unconditionally, so mainnet use waits; the build and tests run on Base Sepolia or a local stand-in.

## Step 0: re-derive the current state (decides the scope)

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*Proactive commerce' docs/partners/coinbase-todo.md
ls examples/watch-agent/src/ examples/watch-agent/public/
grep -n -i 'validity\|conditional' examples/watch-agent/src/*.js | head
# Does each network answer the method? ("Invalid params" means it exists; "method not found" or a filter error means it does not)
for rpc in https://mainnet.base.org https://sepolia.base.org; do echo "== $rpc"; curl -s -X POST $rpc -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"base_sendRawTransactionValidity","params":[]}'; echo; done
# Is signature enforcement on? Read upstream, today
gh search code 'validity_signature' --repo base/base --json path --jq '.[].path' | head
gh pr list -R base/base --state all --search 'validity' --limit 15 --json number,title,state,mergedAt --jq '.[]|"\(.number) \(.state) \(.mergedAt) \(.title)"'
gh release list -R base/base --limit 5
```

**Decision rule:** if upstream code and release notes show signature enforcement is `required` (not `off` or `optional`) on Base mainnet, record the evidence; the build still runs on Base Sepolia only in this order, and mainnet use becomes an owner decision. If enforcement is not on, build and test on Base Sepolia (if the method answers there) or on a local devnet stand-in only. Either way no mainnet transaction.

## What is known (re-verify)

- **The method** (`docs/partners/coinbase-open-source-reference.md`, "Conditional transactions"): `base_sendRawTransactionValidity(rawTx, { validity: [predicates], validity_signature })`; predicates on a balance, a storage slot (with mask), a block number or a nonce, compared with `< <= = != > >=`; the builder holds the tx until true and drops it at expiry; predicates can carry an EIP-712 signature (domain "Base Transaction Validity"). On 2026-12-18 mainnet answered "Invalid params" (method exists); **signature enforcement was rolling out with default `off`**; hardening PRs #7021, #7026, #7027, #7036 (the last fixes private validity txs leaking into `txpool_content`).
- **The watch agent:** `examples/watch-agent/` (web app with voice, a payments dial, Apple Pay top-up page in `public/topup/`, server in `src/server.js`, commands in `src/commands.js`, tests in `test/watch.test.mjs`; the Apple Watch app in `watchos/` has never been compiled). Proactive purchases plug in as a new command and a dial state.
- **Leak risk:** until #7036-style fixes are live, a pre-signed tx may be visible in `txpool_content`. On testnet that is acceptable; document it.
- **Keys:** fresh keys only; the agent's signing key in the example lives in its own config, never in git.

## Tasks

1. **Library** `examples/watch-agent/src/conditional.js`: build a predicate set (balance of USDC at an address reaches X; block after N; nonce equals K), EIP-712-sign the predicates per the upstream type definitions (read the type from base/base, cite the path and commit), and send with `base_sendRawTransactionValidity`; track status until included or expired.
2. **Command:** "Buy <item> when my USDC arrives" in `src/commands.js` maps to a pre-signed USDC transfer (or a checkout payment the example already knows) with a balance predicate and an expiry; the dial shows "waiting for condition", "landed" with the tx link, or "expired".
3. **Test on the real network you are allowed to use:** if Base Sepolia answers the method, run with fresh keys and faucet funds (CDP faucet via `@coinbase/cdp-sdk` with the existing CDP key if present): sign, send, then satisfy the condition by sending USDC to the watched address, and show the held tx lands only after. If Sepolia does not answer, run against a local stand-in that implements the predicate check over anvil (clearly a test harness under `test/`), and say so.
4. **Unit tests** in `examples/watch-agent/test/`: predicate encoding, EIP-712 hashing against a fixed vector from upstream test data, expiry handling, the command flow.
5. **Docs:** the example's README gains "Buy when a condition holds (testnet)": what it does, the enforcement caveat with the date checked, the leak caveat, and that mainnet waits for enforcement; `docs/partners/coinbase-open-source-reference.md` "Conditional transactions" gets a dated line with what Step 0 measured.

## Definition of done

- [ ] Step 0's enforcement evidence (links, commit or release) in the report and the reference doc.
- [ ] `cd examples/watch-agent && npm test` passes.
- [ ] A conditional run on Base Sepolia (or the documented local stand-in) shows the tx held, then landing after the condition; output in the report.
- [ ] No mainnet transaction was sent (state it).
- [ ] `npm run check:rules -- --paths <files>` exits 0.
- [ ] "Proactive commerce" ticked in `docs/partners/coinbase-todo.md` with the commit hash, noting "testnet; mainnet waits for enforcement" (or a dated status line if only that remains).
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/565-coinbase-proactive-commerce`. |
| Sepolia does not support the method | Use the local stand-in harness for tests and say so; the watch-list order rechecks Sepolia support. |
| Upstream EIP-712 type is unclear | Read it from base/base source and tests; cite path and commit; never guess field order. |
| Tempted to try mainnet because the method answers there | Don't: enforcement is the gate, and any mainnet tx is the owner's. |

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
