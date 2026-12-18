# Prove hood-api's paid x402 leg for real on Base Sepolia: 402, pay, 200, settled on chain

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/629-x402-sdk-hood-api-paid-leg-base-sepolia.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. It pays testnet USDC to a local instance of our own server, which this order approves; nothing on mainnet is signed or paid.

**Priority:** P1 · **Area:** x402 / hood-api verification · **Dev port:** 5629 · **Written:** 2026-12-18 · **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md`, "Verification" item "`hood-api` paid leg".

## Operating clause (binding)

- Read `CLAUDE.md` at the three.ws repo root first (and `AGENTS.md` in any other repo this order touches). It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. In a three.ws checkout the push target is the `threews` remote (`git push threews main`); in a fresh clone it is `origin`, same URL `https://github.com/nirholas/three.ws`. No other remote. Work that does not build yet: push a snapshot to a hidden ref `git push <remote> HEAD:refs/wip/629-x402-sdk-hood-api-paid-leg-base-sepolia` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree, so commit your own finished work promptly. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first (failing test, then fix, then the test passes, committed together).
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint on mainnet, creating accounts, destroying data that cannot be regenerated. Testnets, forks and local validators are fine.
- Commit gate on other crypto projects (CLAUDE.md): pasting this order approves commits whose diff names only the payment rails this order already works on (x402, USDC, Base Sepolia, the `@x402/*` packages, Robinhood Chain). Any other crypto project (a new token, chain or protocol name) is still a stop-and-ask before that commit.
- Secrets never go into git and never into the transcript. Keys live in mode-600 files under `~/.config/<project>/`. Never read other sessions' environment variables or process lists to find a key.
- Disk: `/home` is usually full on this machine. Clone or build in `/tmp` (a fresh clone with `--filter=blob:none`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Solana is the home chain: lead the report with the Solana position when there is one.
- Public copy and docs promise only what the code really does. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for or install one.
- Forge protected lanes (`docs/ops/forge-protected-lanes.md`): this order does not touch Forge; never change a working lane.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs, for user-visible changes). If a credential, quota or test blocker appears, load `.claude/skills/self-unblock-playbook/SKILL.md` before considering any stop.
- Dev port: **5629**. The suite starts its own server on port 0; if you run hood-api by hand use `PORT=5629`.
- When every definition-of-done line is verified, `git mv prompts/incomplete/629-x402-sdk-hood-api-paid-leg-base-sepolia.md prompts/archive/629-x402-sdk-hood-api-paid-leg-base-sepolia.md` in its own closing commit and push. If only an owner step remains, leave the file in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/x402-sdk-PROGRESS.md` when you stop, finished or not: the order file name, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry. When the item is done, tick its box in `docs/ops/x402-sdk-upgrade-2026-12.md` with the commit hash.

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git pull --rebase                                  # in your three.ws checkout
W=/tmp/x402-sdk-629 && mkdir -p $W && cd $W
git clone --filter=blob:none --sparse https://github.com/nirholas/three.ws.git tw && cd tw
git sparse-checkout set --no-cone /robinhood/hood-api/ /docs/ops/ /prompts/ /CLAUDE.md
git log --oneline -3 -- robinhood/hood-api
grep -n "paid leg" -A3 docs/ops/x402-sdk-upgrade-2026-12.md
tail -20 prompts/finish/_context/x402-sdk-PROGRESS.md
ls -la ~/.config/hood-api/ 2>&1                     # a payer key from an earlier run of this order?
curl -s -m 20 https://x402.org/facilitator/supported | jq -c '[.kinds[] | select(.network=="eip155:84532") | .scheme]'
```

If `~/.config/hood-api/x402-test.env` exists, read only the variable names (`cut -d= -f1`), never print values. Derive the payer address from the key inside a node one-liner and check its Base Sepolia USDC balance (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`, 6 decimals) with viem `readContract` `balanceOf` on `https://sepolia.base.org`. A balance of at least 0.01 USDC means the owner already funded it: go straight to Task 4.

If the progress log or the upgrade doc already shows the paid leg passing with a settlement transaction hash, re-run Task 4 once to confirm and close out.

## What is known (re-verify)

- `robinhood/hood-api` moved to x402 protocol v2 on `@x402/hono` 2.34 in three.ws commit `b10a6a0`. `npm run test:x402` runs `test/x402.test.ts`, which starts the real app on port 0 (`createApp()` from `src/app.ts`) and talks to the live x402.org facilitator (default `X402_FACILITATOR_URL=https://x402.org/facilitator`, network `base-sepolia` = `eip155:84532`, see `CAIP2_NETWORK` in `src/lib/x402.ts`).
- The paid test reads `X402_PAY_TO` (enables the middleware) and `X402_TEST_PRIVATE_KEY` (the payer). Without the key it prints a skip warning and passes, which proves nothing. It pays `GET /v1/portfolio/0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9` (`PRICES.portfolio` = `$0.002`) through `wrapFetchWithPaymentFromConfig` from `@x402/fetch` with `ExactEvmScheme` from `@x402/evm`.
- Weak spot in the current test: it checks the `PAYMENT-RESPONSE` header only `if (paymentHeader)`. In protocol v2 a settled reply must carry it, so a missing header must fail the test. It also never checks the chain.
- The `exact` EVM scheme uses EIP-3009 `transferWithAuthorization`: the payer signs, the facilitator pays the gas. The payer needs testnet USDC only, no ETH.
- Funding: Circle's faucet (https://faucet.circle.com, Base Sepolia, USDC) needs a browser and a reCAPTCHA, so it is the one owner step. No CDP API key file exists under `~/.config/` (checked 2026-12-18); if one appears, `@coinbase/cdp-sdk` `cdp.evm.requestFaucet({ address, network: 'base-sepolia', token: 'usdc' })` funds the payer without a browser, and you may use it.
- Never use anvil or Hardhat default keys for anything: their addresses are publicly swept. Generate fresh keys.
- Install notes: on npm 12, `robinhood/hood-api` needs `npm ci --allow-remote=all` (one lockfile entry is a remote tarball). `@coinbase/x402` 2.1.0 still requires zod 3, served by the `vendor/zod-v3-3.25.76-compat.1.tgz` override; do not remove it.

## Tasks

1. `cd robinhood/hood-api && npm ci --allow-remote=all --cache /tmp/npm-cache`, then `npm run typecheck` and `npm test`. Record the baseline.
2. Keys (skip if Step 0 found a funded payer). Generate two fresh keys with viem `generatePrivateKey()`: a payer and a receiver. Write them to `~/.config/hood-api/x402-test.env` (create the directory `chmod 700`, the file `chmod 600`) as `X402_TEST_PRIVATE_KEY=...`, `X402_PAY_TO=<receiver address>`, `X402_RECEIVER_PRIVATE_KEY=...` (so the received testnet USDC stays recoverable), and `X402_NETWORK=base-sepolia`. Print only the two addresses.
3. Tighten the test before the real run (test-first): in `test/x402.test.ts`, the paid leg must (a) require the `PAYMENT-RESPONSE` header (fail if absent), (b) decode it with `decodePaymentResponseHeader` and require `success === true`, `network === 'eip155:84532'` and a 32-byte transaction hash, and (c) when the network is a testnet, read the receipt with viem `getTransactionReceipt` on Base Sepolia, require `status === 'success'`, and require the receiver's USDC `balanceOf` to have risen by at least the route's price in atomic units (`$0.002` = 2000). Keep the skip path for a missing key, but make the skip message name `~/.config/hood-api/x402-test.env`. Run it once without keys to show the skip still works; commit and push.
4. If the payer holds at least 0.01 USDC: `set -a; . ~/.config/hood-api/x402-test.env; set +a; npm run test:x402`. It must pass both tests. Copy the transaction hash and the decoded settlement into the report and open `https://sepolia.basescan.org/tx/<hash>` with `curl -s` to confirm it exists. Run it a second time to show a fresh payment settles again (a new nonce each time).
5. If the payer is not funded: finish Tasks 1 to 3, then stop at the owner step. Add `**Status (YYYY-MM-DD):** waiting on the owner to fund <payer address> with Base Sepolia USDC at faucet.circle.com, then rerun this order.` under the title and push.
6. Docs: in `robinhood/hood-api/README.md`, the test section names the key file location and what the paid test now proves (header, receipt, balance). In `docs/ops/x402-sdk-upgrade-2026-12.md` tick the "paid leg" box with the commit and the settlement transaction hash once Task 4 passed. Internal test hardening needs no `data/changelog.json` entry (judge per `.claude/skills/changelog-and-docs/SKILL.md`).
7. Progress log entry, commit, push.

## Definition of done

- [ ] `test/x402.test.ts` fails when a paid 200 has no `PAYMENT-RESPONSE` header and checks the receipt and receiver balance on Base Sepolia (diff in the report).
- [ ] `npm run typecheck` clean; `npm test` matches the Task 1 baseline.
- [ ] With the funded key: `npm run test:x402` passes, output shows `402` then `200`, the decoded settlement, and a transaction hash that resolves on `sepolia.basescan.org` (or, unfunded, the dated Status line naming the faucet step and the payer address).
- [ ] `~/.config/hood-api/x402-test.env` exists with mode 600 (`stat -c %a`), and `git grep -n "PRIVATE_KEY=0x"` in three.ws prints nothing.
- [ ] The upgrade doc box is ticked with the commit and transaction hash (only after a real settlement).
- [ ] `git log origin/main --oneline -5` shows the commits; the progress log has a dated entry.

## Never blocked

| Blocker | Answer |
|---|---|
| Payer unfunded | Do Tasks 1 to 3, generate and save the keys, write the Status line, and put the faucet step in the owner list with the payer address. That is a clean finish for this session. |
| `~/.config` write fails (ENOSPC on `/home`) | Free only your own files; if still full, save to `/tmp/hood-api-keys/x402-test.env` (mode 600) and add the owner step "move it to `~/.config/hood-api/`". Testnet USDC is free to replace if the file is lost. |
| Facilitator answers `invalid_exact_evm_payload_signature` | Decode the 402 header and the payment header and compare `extra.name`/`extra.version`, `asset`, `amount`, `payTo` with what the SDK signed; the bug is in our requirements, fix it test-first. |
| Facilitator answers an insufficient-funds reason | The faucet drop has not landed yet or went to another address: re-check `balanceOf` for the exact payer address. |
| x402.org facilitator 5xx | Retry with backoff over 10 minutes; if it stays down, record the status codes and leave the Status line. |
| `https://sepolia.base.org` rate-limits | Use another public Base Sepolia RPC (for example `https://base-sepolia-rpc.publicnode.com`) for the receipt and balance reads. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone), `npm ... --cache /tmp/npm-cache`, `TMPDIR=/tmp`. |
| `/tmp` wiped mid-task | Everything verified is already pushed (push after every piece). Re-clone and continue from `git log origin/main`. |
| Push rejected (non-fast-forward) | `git pull --rebase`, rerun the checks the rebase could affect, push again. Never force-push. |
| Another session edited the same file | Re-read it, rebase, keep both changes; never revert theirs. |
| npm 429 / registry flake | Retry with backoff (30 s, 60 s, 120 s); `npm ci --prefer-offline --cache /tmp/npm-cache` after one good fetch. |
| A key or account is missing | Do every keyless part, write the exact owner command, put it in the batched owner list, add the dated Status line. Never borrow a key from another session's env. |
| A test fails on code this order did not touch | Run it on the parent commit (`git stash` is banned: use a second clone or `git worktree add /tmp/...`). Same failure there: "Found, not fixed". New failure: it is yours, fix it test-first. |

## Report

The final message contains, in this order and nothing else:

1. Step 0 output (the commands and what they printed, trimmed to the lines that matter).
2. Commits pushed (`git log origin/main --oneline -5` in every repo touched), one line each on what it changed.
3. Test and check output for every Definition of done line.
4. What is live vs only on `main` (this order deploys nothing; say which deploy or publish would make it live).
5. Owner steps, batched in ONE numbered list with the exact command or click for each (or "none").
6. One line per judgment call.
7. "Found, not fixed": bugs outside this order's scope, with file and line.
