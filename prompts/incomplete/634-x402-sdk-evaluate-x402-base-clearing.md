# Evaluate `@x402/base` (the "clearing" payment scheme on Base) and write the decision down

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/634-x402-sdk-evaluate-x402-base-clearing.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. The deliverable is one evaluation document; no product code changes and no dependency is added.

**Priority:** P3 (optional; nothing needs it) · **Area:** x402 / research · **Dev port:** 5634 · **Written:** 2026-12-18 · **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md`, "Upstream" item "Optional: evaluate `@x402/base`".

## Operating clause (binding)

- Read `CLAUDE.md` at the three.ws repo root first (and `AGENTS.md` in any other repo this order touches). It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. In a three.ws checkout the push target is the `threews` remote (`git push threews main`); in a fresh clone it is `origin`, same URL `https://github.com/nirholas/three.ws`. No other remote. Work that does not build yet: push a snapshot to a hidden ref `git push <remote> HEAD:refs/wip/634-x402-sdk-evaluate-x402-base-clearing` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree, so commit your own finished work promptly. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first (failing test, then fix, then the test passes, committed together).
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint on mainnet, creating accounts, destroying data that cannot be regenerated. Testnets, forks and local validators are fine.
- Commit gate on other crypto projects (CLAUDE.md): pasting this order approves commits whose diff names only the payment rails this order already works on (x402, USDC, Base, Base Sepolia, Solana, the `@x402/*` packages including `@x402/base`). Any other crypto project (a new token, chain or protocol name) is still a stop-and-ask before that commit.
- Secrets never go into git and never into the transcript. Keys live in mode-600 files under `~/.config/<project>/`. Never read other sessions' environment variables or process lists to find a key.
- Disk: `/home` is usually full on this machine. Clone or build in `/tmp` (a fresh clone with `--filter=blob:none`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Solana is the home chain: lead the report with the Solana position when there is one.
- Public copy and docs promise only what the code really does. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for or install one.
- Forge protected lanes (`docs/ops/forge-protected-lanes.md`): this order does not touch Forge; never change a working lane.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs, for user-visible changes). If a credential, quota or test blocker appears, load `.claude/skills/self-unblock-playbook/SKILL.md` before considering any stop.
- Dev port: **5634** (not needed: this order writes a document and runs throwaway checks outside the repo).
- When every definition-of-done line is verified, `git mv prompts/incomplete/634-x402-sdk-evaluate-x402-base-clearing.md prompts/archive/634-x402-sdk-evaluate-x402-base-clearing.md` in its own closing commit and push. If only an owner step remains, leave the file in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/x402-sdk-PROGRESS.md` when you stop, finished or not: the order file name, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry. When the item is done, tick its box in `docs/ops/x402-sdk-upgrade-2026-12.md` with the commit hash.

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git pull --rebase
ls docs/ops/ | grep -i clearing; git log --oneline -5 --all -- 'docs/**/*clearing*'
npm view @x402/base versions dist-tags description dependencies --json --cache /tmp/npm-cache
gh api repos/x402-foundation/x402/contents/specs/schemes/clearing --jq '.[].name'
curl -s -m 20 https://x402.org/facilitator/supported | jq -c '[.kinds[] | .scheme] | unique'
grep -rn "clearing" --include=*.js --include=*.ts --include=*.md api cloudflare/x402-facilitator/src docs specs 2>/dev/null | head -20
```

If an evaluation document for `@x402/base` already exists on main, update it to today's facts (new version, new facilitator support) instead of writing a second one.

## What is known (re-verify)

- `@x402/base` 2.34.0 is on npm ("x402 Payment Protocol Base Implementation"), depends on `@x402/core ~2.34.0`, `@x402/evm ~2.34.0` and `viem`, and exports `.`, `./clearing/client` and `./clearing/server`. No facilitator export was listed on 2026-12-18; check whether a later version adds one.
- The scheme spec lives upstream at `specs/schemes/clearing/scheme_clearing.md` and `specs/schemes/clearing/scheme_clearing_base.md` on `x402-foundation/x402` `main`. Upstream example facilitators are under `examples/typescript/facilitator/` (basic, upto, batch-settlement, auth-capture, builder-code); check for a clearing one.
- The public x402.org facilitator's `/supported` on 2026-12-18 listed `exact`, `upto` and `batch-settlement` (Base Sepolia for the latter two) and no `clearing` kind.
- The 2.35 changelog candidates mention "the release of clearing reservations when a creation hook fails", so clearing involves reservations created by hooks; read the code to describe the lifecycle precisely.
- three.ws today: the main server speaks x402 v2 (`api/_lib/x402-spec.js`) with `exact` on Solana and EVM rails, batch settlement is documented in `docs/x402-batch-settlement.md`, and the self-hosted facilitator is `cloudflare/x402-facilitator` (pins `@x402/*` 2.34.0). Solana is the home chain (CLAUDE.md "Solana first"): a Base-only scheme is a secondary surface by definition.

## Tasks

1. Read the two clearing spec files, the `@x402/base` source (`npm pack @x402/base` into `/tmp/x402-sdk-634/` and read `dist/esm`, or the upstream `typescript/packages/mechanisms/base/` tree), and every upstream example or test that uses it. Write down: who holds funds when, what is reserved and released, what the facilitator must do, settlement cadence, failure and refund paths, and what a client signs.
2. Compare clearing with what three.ws already runs: `exact` (per-call EIP-3009 / Solana transfer), `upto` and `batch-settlement` (read `docs/x402-batch-settlement.md` and the code it points to). For each three.ws paid surface type (one-shot paid API calls, metered LLM proxy, MCP tool calls, streaming), say whether clearing would be better, the same, or worse, and why, in one line each.
3. Facilitator support: which facilitators list `clearing` on `/supported` today (x402.org; the CDP facilitator needs auth, so say unknown unless a key file exists under `~/.config/`; `cloudflare/x402-facilitator` code). What `cloudflare/x402-facilitator` would need to offer it.
4. Optional measurement, outside the repo: if the package ships a working client and server and a local facilitator path, run them against a Base Sepolia fork or Base Sepolia itself with fresh keys only (never anvil defaults) in `/tmp/x402-sdk-634/`. Record what worked. Skip this if it would need a funded key, and say so.
5. Write `docs/ops/x402-base-clearing-evaluation-2026-12.md` (under 250 lines): summary verdict in the first three lines (adopt now / adopt when X / do not adopt, with the trigger that would change it), how clearing works, comparison table, facilitator support, cost of adoption (packages, facilitator work, tests), risks, and the Solana-first position (is there a Solana equivalent upstream; if not, say clearing cannot be the default rail). Cite upstream file paths and commit SHAs you read.
6. Link the new doc from `docs/ops/x402-sdk-upgrade-2026-12.md` on the `@x402/base` line and tick it with the commit. Progress log entry, commit, push. No changelog entry (internal document).

## Definition of done

- [ ] `docs/ops/x402-base-clearing-evaluation-2026-12.md` exists on `origin/main`, under 250 lines, verdict in the first three lines, every claim traceable to a cited upstream path or a command output.
- [ ] `grep -nP '[\x{2013}\x{2014}]' docs/ops/x402-base-clearing-evaluation-2026-12.md` prints nothing.
- [ ] No `package.json` or lockfile changed (`git show --stat` of your commits).
- [ ] The upgrade doc line links the evaluation and is ticked; progress log entry appended; `git log origin/main --oneline -5` shows the commits.

## Never blocked

| Blocker | Answer |
|---|---|
| The spec and the package disagree | The code is what runs: describe the code, note the spec difference with both paths. |
| No facilitator supports clearing | That is a finding, not a blocker; it goes in the verdict's trigger ("adopt when a facilitator we run or trust lists it"). |
| The measurement needs funded testnet USDC | Skip Task 4, say so; the evaluation stands on the code reading. |
| Upstream repo moved or renamed | `gh search repos x402 --owner x402-foundation` and `npm view @x402/base repository.url`. |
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
