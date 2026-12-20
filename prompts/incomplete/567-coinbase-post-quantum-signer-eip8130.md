# coinbase 567: an ML-DSA-44 post-quantum `IAuthenticator` for Base native accounts (EIP-8130), tested on the Base Sepolia Keystore

**Status (2026-12-20):** fork-proven (0b97256484, 76ad754cf0); owner: fund deployer 0x09A5442F373Ba9Fb40888E83c4270e8E1cdcF737 with about 0.0002 Sepolia ETH, then `RPC=https://sepolia.base.org node scripts/pq-eip8130-sepolia.mjs`.

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/567-coinbase-post-quantum-signer-eip8130.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/567-coinbase-post-quantum-signer-eip8130.md`.

**Priority:** 4 · **Area:** Contracts (Solidity, Foundry), testnet only · **Dev port:** 5567 (not used) · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 4 item "Post-quantum signer"; plan section 10

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/567-coinbase-post-quantum-signer-eip8130` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-567` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5567 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5567 npx vite --port 15567 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

a16z's "cryptography gets built for change", and Coinbase's own MPC library now warns against 256-bit curve keys. Base's EIP-8130 lets any signature scheme deployed as a contract sign native transactions through `IAuthenticator.authenticate(hash, data)`; Base's examples only include a stand-in for ML-DSA. We already have an ML-DSA-44 onchain verifier from our PQ agent wallets. Wrapping it as an `IAuthenticator` and proving it against the live Base Sepolia Keystore makes three.ws the first real post-quantum signer for Base accounts. Testnet only: EIP-8130 is unaudited, Sepolia-only, and the mainnet upgrade (Everest) has no date.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*Post-quantum signer' docs/partners/coinbase-todo.md
ls contracts/src/ contracts/test/ 2>/dev/null | head -40; sed -n 1,20p contracts/foundry.toml
ls contracts/src/eip8130 2>/dev/null || echo "no eip8130 contracts yet"
# Upstream EIP-8130, pinned: record the commit you build against
gh api repos/base/eip-8130/commits/HEAD --jq '.sha + " " + .commit.committer.date'
gh api repos/base/eip-8130/contents/src/interfaces/IAuthenticator.sol --jq .content | base64 -d
gh pr view 114 -R base/eip-8130 --json state,title,updatedAt,mergedAt 2>/dev/null
gh api 'repos/base/eip-8130/git/trees/HEAD?recursive=1' --jq '.tree[].path' | grep -E 'broadcast/Deploy.s.sol/84532' | head
# Our ML-DSA-44 verifier: local checkout if present (optional), else GitHub
ls ~/pq-agent-wallets/contracts/src 2>/dev/null || echo "no local ~/pq-agent-wallets (optional)"
gh api 'repos/nirholas/pq-agent-wallets/git/trees/HEAD?recursive=1' --jq '.tree[].path' | grep -E '^contracts/src/|^shared/mldsa' | head -20
which forge || echo "foundry not installed"
```

## What is known (re-verify)

- **Interface** (base/eip-8130 `src/interfaces/IAuthenticator.sol`, MIT): `function authenticate(bytes32 hash, bytes calldata data) external view returns (bytes32 actorId)`; returns the actor id derived from the signature data, or `bytes32(0)` if invalid. The Keystore (`src/Keystore.sol`) holds each account's actors (authenticator, scope bits, expiry).
- **Base Sepolia deployment** (`broadcast/Deploy.s.sol/84532/*.json` upstream): Keystore `0x8130b291…00ac`, PolicyManager `0x81304…0ac1`, SessionPolicy `0x813058cc…5e55` per the reference doc. Copy full addresses from the broadcast JSON, never from the shortened doc; confirm with `eth_getCode` on `https://sepolia.base.org`.
- **ABI churn:** PR #114 ("Minimal Keystore", updated 2026-12-15) renames scopes (to ADMIN, OPERATOR, SPONSOR, POLICY) and adds a threshold authenticator; **the current ABI will change**. Pin to the commit Step 0 prints, record it in the contract header and the doc, and keep the authenticator independent of Keystore internals (it only implements `IAuthenticator`), so only the registration script needs updating after #114.
- **Our verifier source:** public repo `nirholas/pq-agent-wallets` (MIT): `contracts/src/PQAgentAccount.sol`, the ML-DSA-44 verifier under `contracts/src/vendor/` (`MLDSA44Verifier.sol`, `IMLDSAVerifier.sol`, NTT helpers), and `shared/mldsa-blob.js` (encodes a public key and signature into the calldata blob). `~/pq-agent-wallets` may exist locally (optional); GitHub is the source of truth. Keep upstream license headers and record the source commit.
- **JS side:** three.ws pins `@noble/post-quantum` 0.8.0 (ML-DSA-44 key generation and signing).
- **three.ws contracts:** Foundry project at `contracts/` (`src = "src"`, solc 0.8.24, remappings for OpenZeppelin and forge-std). Check the vendored verifier's pragma against 0.8.24.
- **Gas:** onchain ML-DSA-44 verification is expensive; measure it. If one `authenticate` call cannot fit Base Sepolia's block gas limit, report the number and the limit, and keep the contract plus tests (a real finding for Coinbase), rather than faking a pass.

## Tasks

1. **Contract** `contracts/src/eip8130/MLDSA44Authenticator.sol`: implements `IAuthenticator` (vendored interface copied with its license header to `contracts/src/eip8130/IAuthenticator.sol`, pinned commit noted). `data` carries the ML-DSA-44 public key and signature in the blob format of `shared/mldsa-blob.js`; `actorId` is `keccak256(publicKey)` (document the choice); verification delegates to the vendored ML-DSA-44 verifier (copied under `contracts/src/eip8130/vendor/` with license and source commit, or imported via a pinned git submodule if the repo uses submodules for contracts).
2. **Foundry tests** `contracts/test/eip8130/MLDSA44Authenticator.t.sol`: valid signature returns the actor id; one flipped bit in hash, signature or key returns zero; wrong length returns zero (never reverts unexpectedly); gas report. Signatures generated by a script with `@noble/post-quantum` from fresh keys and written as test fixtures (fresh, test-only keys).
3. **Base Sepolia proof** `contracts/script/eip8130/DeployMLDSA44Authenticator.s.sol` plus a Node runner `scripts/pq-eip8130-sepolia.mjs`: deploy the authenticator with a fresh funded testnet key, call `authenticate` from the Keystore's perspective via `eth_call`, and, if the pinned Keystore ABI allows registering an actor without Everest, register an ML-DSA actor for a fresh account and show a Keystore read that resolves it. Record tx hashes and gas.
4. **Docs:** `docs/pq-eip8130-authenticator.md` (what it is, testnet only, pinned commits, gas measured, what changes after PR #114, how to rerun) and one dated line in `docs/partners/coinbase-open-source-reference.md` under EIP-8130. Changelog entry only if the repo logs contract experiments there (check the changelog skill).

## Definition of done

- [ ] `cd contracts && forge test --match-path 'test/eip8130/*'` passes; gas numbers in the report.
- [ ] Base Sepolia deployment address and the `authenticate` call result in the report (or the measured gas versus block limit if it cannot fit, with the contract and tests still committed).
- [ ] Upstream commits pinned in the contract header and the doc.
- [ ] No mainnet transaction; keys only in `~/.config/three-ws/pq-eip8130/` (mode 600).
- [ ] `npm run check:rules -- --paths <files>` exits 0; `npm run audit:docs` passes.
- [ ] "Post-quantum signer" ticked in `docs/partners/coinbase-todo.md` with the commit hash (testnet).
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/567-coinbase-post-quantum-signer-eip8130`. |
| Foundry missing | `FOUNDRY_DIR=/tmp/foundry curl -L https://foundry.paradigm.xyz \| bash` then `/tmp/foundry/bin/foundryup`; keep it in `/tmp`. |
| No Base Sepolia ETH for the deploy | CDP faucet via `@coinbase/cdp-sdk` with the existing CDP key; else commit everything and put "fund <address> with Base Sepolia ETH, then run `node scripts/pq-eip8130-sepolia.mjs`" in the owner list. |
| Solidity version mismatch with the vendored verifier | Set a per-file pragma the repo's foundry config can compile (or a profile), never edit the verifier's math. |
| PR #114 merged before you finish | Pin to the post-merge commit, update the registration script, note both commits. |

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
