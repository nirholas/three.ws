# Make `@three-ws/onchain-agent-wallets` installable from npm: decide and apply the `@three-ws/metaplex-agent-mcp` range

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/632-x402-sdk-onchain-wallets-metaplex-range.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. It changes a manifest and proves the install; it publishes nothing.

**Priority:** P2 · **Area:** packages / Solana agent wallets · **Dev port:** 5632 · **Written:** 2026-12-18 · **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md`, "Releases" item "Publish `@three-ws/metaplex-agent-mcp` 0.2.2 ... Alternative: relax that dependency to `^0.2.1`" (only the Alternative; both publishes are owner runbooks).

## Operating clause (binding)

- Read `CLAUDE.md` at the three.ws repo root first (and `AGENTS.md` in any other repo this order touches). It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. In a three.ws checkout the push target is the `threews` remote (`git push threews main`); in a fresh clone it is `origin`, same URL `https://github.com/nirholas/three.ws`. No other remote. Work that does not build yet: push a snapshot to a hidden ref `git push <remote> HEAD:refs/wip/632-x402-sdk-onchain-wallets-metaplex-range` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree, so commit your own finished work promptly. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first (failing test, then fix, then the test passes, committed together).
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint on mainnet, creating accounts, destroying data that cannot be regenerated. Testnets, forks and local validators are fine.
- Commit gate on other crypto projects (CLAUDE.md): pasting this order approves commits whose diff names only the payment rails this order already works on (x402, USDC, Solana, Metaplex, the `@x402/*` packages). Any other crypto project (a new token, chain or protocol name) is still a stop-and-ask before that commit.
- Secrets never go into git and never into the transcript. Keys live in mode-600 files under `~/.config/<project>/`. Never read other sessions' environment variables or process lists to find a key.
- Disk: `/home` is usually full on this machine. Clone or build in `/tmp` (a fresh clone with `--filter=blob:none`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Solana is the home chain: lead the report with the Solana position when there is one.
- Public copy and docs promise only what the code really does. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for or install one.
- Forge protected lanes (`docs/ops/forge-protected-lanes.md`): this order does not touch Forge; never change a working lane.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs, for user-visible changes). If a credential, quota or test blocker appears, load `.claude/skills/self-unblock-playbook/SKILL.md` before considering any stop.
- Dev port: **5632** (not needed: this order runs node tests only).
- When every definition-of-done line is verified, `git mv prompts/incomplete/632-x402-sdk-onchain-wallets-metaplex-range.md prompts/archive/632-x402-sdk-onchain-wallets-metaplex-range.md` in its own closing commit and push. If only an owner step remains, leave the file in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/x402-sdk-PROGRESS.md` when you stop, finished or not: the order file name, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry. When the item is done, tick its box in `docs/ops/x402-sdk-upgrade-2026-12.md` with the commit hash.

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git pull --rebase
jq '{version, dependencies}' packages/onchain-agent-wallets/package.json
jq '{version, dependencies, exports}' packages/metaplex-agent-mcp/package.json
npm view @three-ws/metaplex-agent-mcp versions dist-tags --json --cache /tmp/npm-cache
npm view @three-ws/onchain-agent-wallets versions --json --cache /tmp/npm-cache
gh api repos/nirholas/three.ws/commits/29573b6c07 --jq '.commit.message'
git log --oneline -5 -- packages/onchain-agent-wallets/package.json packages/metaplex-agent-mcp/package.json
```

If npm now lists `@three-ws/metaplex-agent-mcp` 0.2.2, the current `^0.2.2` already installs: prove it with Task 4, write the decision as "keep `^0.2.2`", and close out.

## What is known (re-verify)

- `packages/onchain-agent-wallets/package.json` (version 0.1.2 on main; npm has 0.1.0 and 0.1.1) depends on `"@three-ws/metaplex-agent-mcp": "^0.2.2"`. npm has metaplex-agent-mcp up to 0.2.1 only (2026-12-18); main is 0.2.2. So an install of onchain-agent-wallets 0.1.2 from a packed tarball or from npm fails to resolve. `onchain-agent-wallets` is NOT a root npm workspace (`packages/metaplex-agent-mcp` is), so it never installs through the workspace link.
- The range was raised on purpose in commit `29573b6c07` (2026-12-10): "Every published metaplex-agent-mcp (0.1.x through 0.2.1) depends on zod ^3, and all of zod below 4.6.6 is affected by GHSA-mrhx-c7xc-m3w5 (memory exhaustion on oversized constrained collections). 0.2.2 moves to zod ^4.6.7." So relaxing to `^0.2.1` is a trade-off, not a free fix.
- What onchain-agent-wallets uses: only `packages/onchain-agent-wallets/src/tools/deploy-agent-onchain.js` imports from the package, and only `@three-ws/metaplex-agent-mcp/lib`: `buildUmi`, `buildAgentMint`, `sendAgentMint`, `agentLinks`, `txLink`, `toBase58Signature`.
- Measured while writing this order (re-verify): the npm 0.2.1 tarball's `src/lib/` differs from main's only by a comment in `src/lib/solana.js`; `exports` (`.`, `./lib`, `./lib/registration`, `./lib/mint`) are identical; `src/lib/*.js` import `bs58`, `@metaplex-foundation/*` and `../config.js` and never import `zod`. The zod imports in 0.2.1 are in `src/tools/*.js`, which onchain-agent-wallets never loads. Dependency differences 0.2.1 to main: `zod ^3.23.8` to `^4.6.7`, `@metaplex-foundation/mpl-toolbox ^0.10.0` to `^0.12.0`, `umi`/`umi-bundle-defaults ^1.5.1` to `^1.6.0`.
- `^0.2.1` also matches 0.2.2 once it is published, so a relaxed range upgrades itself on the next fresh install after the owner publishes 0.2.2.
- The standalone mirror `nirholas/onchain-agent-wallets` is at 0.1.1 and already declares `^0.2.1`; this order changes three.ws only.
- Tests: `node --test "test/**/*.test.mjs"` in `packages/onchain-agent-wallets` (22 tests: `guardrails`, `token-delegation`, `x402-selection`; `solana-bankrun` dev dependency).

## Tasks

1. Prove the current failure: in `/tmp/x402-sdk-632/`, `npm pack` `packages/onchain-agent-wallets` from a sparse clone, then in a clean directory `npm init -y && npm install <tarball> --cache /tmp/npm-cache`. Record the ETARGET/ERESOLVE line.
2. Decide by reading the code, and write the decision with its evidence into the report and into the package README's install or dependency note. Criteria, in order:
   a. API: does every name `deploy-agent-onchain.js` imports exist with the same signature and behavior in 0.2.1's `src/lib` (diff `npm pack @three-ws/metaplex-agent-mcp@0.2.1` against `packages/metaplex-agent-mcp/src/lib` on main)? If not, relaxing is wrong: keep `^0.2.2` and stop at the publish owner step.
   b. Security: with `^0.2.1`, a fresh install resolves 0.2.1 and installs zod 3 under it. Check whether that zod copy is ever loaded on any onchain-agent-wallets code path (preload a resolve hook with `node --import` that calls `module.registerHooks({ resolve(s, c, next) { const r = next(s, c); if (r.url.includes('/zod/')) console.error(r.url); return r } })`, then import the package entry and every tool module, and look for a zod 3 path). Check `npm audit --omit=dev` output for the installed tree. Weigh "installs today with a vulnerable but never-loaded zod 3 in the tree, self-heals on 0.2.2" against "does not install at all until the owner publishes 0.2.2".
   c. Behavior: the relaxed install must pass the package's full test suite (Task 4).
   The expected outcome from the facts above is to relax to `^0.2.1`, but you decide on what you measure.
3. If relaxing: change only that one line in `packages/onchain-agent-wallets/package.json`, and add a one-line note to `packages/onchain-agent-wallets/README.md` that metaplex-agent-mcp 0.2.1 brings zod 3 into the tree (never loaded by this package) until 0.2.2 is on npm. Do not bump `version` (publishing is the owner's runbook). Do not change `packages/metaplex-agent-mcp`.
4. Prove it: pack again, install the tarball in a clean `/tmp` directory from npm (no workspace link, no `file:` to the sibling), then run the package's tests against that install (copy `test/` beside the installed package or run `node --test` with the installed package resolved) and run `node -e "import('@three-ws/onchain-agent-wallets/lib').then(m => console.log(Object.keys(m)))"`. Also start the MCP server once over stdio (`printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check","version":"0"}}}' | node node_modules/@three-ws/onchain-agent-wallets/src/index.js`) and confirm it answers.
5. Run the in-repo tests too: `cd packages/onchain-agent-wallets && npm install --no-save --cache /tmp/npm-cache && npm test` in the `/tmp` clone.
6. Update `docs/ops/x402-sdk-upgrade-2026-12.md`: under the metaplex/onchain item, add one dated sub-line with the decision and the commit (leave the publish checkbox for the owner runbook). Progress log entry, commit, push. A manifest-only fix needs no `data/changelog.json` entry unless the skill says otherwise.

## Definition of done

- [ ] The report shows the Task 1 failure output and the written decision with the three criteria answered.
- [ ] If relaxed: `jq -r '.dependencies["@three-ws/metaplex-agent-mcp"]' packages/onchain-agent-wallets/package.json` prints `^0.2.1`, and a clean install of the packed tarball from npm succeeds (output in the report).
- [ ] The package's tests pass against the npm-resolved install and in the repo (counts in the report), and the stdio `initialize` call answers.
- [ ] If kept at `^0.2.2`: the reason is in the upgrade doc sub-line and the owner step "publish metaplex-agent-mcp 0.2.2" is in the owner list.
- [ ] `git log origin/main --oneline -5` shows the commit; progress log entry appended.

## Never blocked

| Blocker | Answer |
|---|---|
| `solana-bankrun` fails to install (native binary) | It is a dev dependency: run the tests that do not need it, and run the bankrun tests in the repo clone where it installed; report which ran where. |
| `npm audit` flags zod 3 | Expected under `^0.2.1`; it is part of criterion b, not a blocker. Report the advisory ID and whether the code path loads it. |
| A test needs a funded Solana key | These tests run on bankrun or offline; if one needs devnet, use a fresh keypair and the devnet faucet (`solana airdrop` or `requestAirdrop`), never a mainnet key. |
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
