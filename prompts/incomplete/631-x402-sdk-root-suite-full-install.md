# Run the three.ws root test suite on a full `npm ci` and prove the x402 2.34 lockfile works

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/631-x402-sdk-root-suite-full-install.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. The install and the run happen in a fresh clone under `/tmp`, never in the shared worktree.

**Priority:** P1 (the root lockfile change was checked by diff only) · **Area:** x402 / build health · **Dev port:** 5631 · **Written:** 2026-12-18 · **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md`, "Verification" item "Run the root suite on a host with a full `npm ci`".

## Operating clause (binding)

- Read `CLAUDE.md` at the three.ws repo root first (and `AGENTS.md` in any other repo this order touches). It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. In a three.ws checkout the push target is the `threews` remote (`git push threews main`); in a fresh clone it is `origin`, same URL `https://github.com/nirholas/three.ws`. No other remote. Work that does not build yet: push a snapshot to a hidden ref `git push <remote> HEAD:refs/wip/631-x402-sdk-root-suite-full-install` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree, so commit your own finished work promptly. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first (failing test, then fix, then the test passes, committed together).
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint on mainnet, creating accounts, destroying data that cannot be regenerated. Testnets, forks and local validators are fine.
- Commit gate on other crypto projects (CLAUDE.md): pasting this order approves commits whose diff names only the payment rails this order already works on (x402, USDC, Base, Solana, the `@x402/*`, `@coinbase/x402` and `@coinbase/cdp-sdk` packages). Any other crypto project (a new token, chain or protocol name) is still a stop-and-ask before that commit.
- Secrets never go into git and never into the transcript. Keys live in mode-600 files under `~/.config/<project>/`. Never read other sessions' environment variables or process lists to find a key.
- Disk: `/home` is usually full on this machine. Clone or build in `/tmp` (a fresh clone with `--filter=blob:none`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Solana is the home chain: lead the report with the Solana position when there is one.
- Public copy and docs promise only what the code really does. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for or install one.
- Forge protected lanes (`docs/ops/forge-protected-lanes.md`): this order does not touch Forge; never change a working lane.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs, for user-visible changes). If a credential, quota or test blocker appears, load `.claude/skills/self-unblock-playbook/SKILL.md` before considering any stop.
- Dev port: **5631**, only if a test needs a dev server (`npx vite --port 5631 --strictPort`).
- When every definition-of-done line is verified, `git mv prompts/incomplete/631-x402-sdk-root-suite-full-install.md prompts/archive/631-x402-sdk-root-suite-full-install.md` in its own closing commit and push. If only an owner step remains, leave the file in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/x402-sdk-PROGRESS.md` when you stop, finished or not: the order file name, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry. When the item is done, tick its box in `docs/ops/x402-sdk-upgrade-2026-12.md` with the commit hash.

## Step 0: re-derive the current state

```bash
df -h /home /tmp                                   # the install needs roughly 10 to 15 GB free on /tmp
git pull --rebase                                  # in your three.ws checkout
grep -n "full .npm ci" -A2 docs/ops/x402-sdk-upgrade-2026-12.md
tail -20 prompts/finish/_context/x402-sdk-PROGRESS.md
node --version; npm --version
gh api repos/nirholas/three.ws/contents/package.json -H "Accept: application/vnd.github.raw" | jq '.engines, (.dependencies + .devDependencies | with_entries(select(.key|test("x402|cdp"))))'
gh api "repos/nirholas/three.ws/commits?path=package-lock.json&per_page=5" --jq '.[] | .sha[0:10] + " " + .commit.committer.date[0:10] + " " + (.commit.message|split("\n")[0])'
```

If the progress log already records a green `test:gate` on a full install at a commit at or after the newest `package-lock.json` change, rerun only Task 3 at today's `main` and close out.

## What is known (re-verify)

- Commit `0049e4c` moved the root, `mcp-server` and `mcp-bridge` to `@x402/evm` 2.34 (removing a second, older `@x402/core` nested under evm) and `@coinbase/cdp-sdk` 1.64.1 to 1.65.0. The root `package-lock.json` change was checked by diff only, because that host had no disk for a full install.
- Root `package.json`: `engines.node` is `24.x`; `.npmrc` sets `legacy-peer-deps=true`; npm workspaces cover about 70 packages (`mcp-bridge`, `mcp-server`, `packages/*`, SDKs). Root x402 dependencies: `@x402/core`, `@x402/evm`, `@x402/svm`, `@x402/fetch`, `@x402/axios`, `@x402/extensions`, `@x402/mcp` (all `^2.34.0`), `@coinbase/x402` `^2.1.0`, `@coinbase/cdp-sdk` `^1.65.0`, plus `x402-skill-md` (which still pulls the legacy `x402` 1.2.0 transitively, on purpose; it is not used to serve or pay).
- `npm run test:gate` runs `scripts/test-gate.mjs`: vitest on `tests/solana-confirm.test.js`, `tests/http-cache-control.test.js`, `tests/agent-custody-guards.test.js`, `tests/agent-wallet-vanity.test.js`, `tests/api/x402.test.js`, `tests/api/three-token-leaderboard.test.js`, `tests/api/healthz.test.js`. These are offline-safe by design.
- `npm run test:core` is `vitest run` over 4,000+ files in `tests/`; some need a live DB, RPC or credentials. The x402 slice is `tests/api/x402*.test.js`, `tests/*x402*.test.js` and `tests/api/ca2x402-resolve.test.js`.
- `@x402/evm` pins `@x402/core` with `~` (minor): if anything resolves a different minor, the lockfile nests a second core again. After the install, `npm ls @x402/core --all` must show one version (2.34.x) everywhere except packages that pin their own lockfile outside the workspace (`cloudflare/x402-facilitator`, `packages/vscode-x402`, `robinhood/hood-api`).
- The host's Node may not be 24 (this machine ran Node 26 on 2026-12-18). Use Node 24 for the run to match `engines` (`npx -y node@24 --version` works, or `fnm`/`nvm` into `/tmp`); if you cannot, run on the host Node and say so.

## Tasks

1. Fresh clone in `/tmp`: `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/x402-sdk-631/tw` (no sparse checkout; the suite needs the tree). `cd` there.
2. `npm ci --cache /tmp/npm-cache` exactly as committed (no `npm install`, which would rewrite the lockfile). If it fails, the lockfile is broken: capture the first error, fix the lockfile with the smallest change (`npm install --package-lock-only --cache /tmp/npm-cache` and review the diff), verify `npm ci` from the fixed lockfile in another clean clone, commit `package-lock.json` alone, push.
3. Gate: `npm run test:gate`. Must be green. A failure here is a deploy blocker: reproduce it, decide whether the x402 2.34 bump caused it (rerun on the commit before `0049e4c` in a second clone), and fix it test-first if it is ours.
4. Dedupe proof: `npm ls @x402/core --all 2>&1 | grep -o "@x402/core@[0-9.]*" | sort | uniq -c` and `npm ls @x402/evm @coinbase/cdp-sdk zod --all | head -80`. Record the counts; one `@x402/core` version is the claim from `0049e4c`.
5. x402 slice: `npx vitest run tests/api/x402 tests/agent-trade-x402.test.js tests/agents-x402-invoke-replay.test.js tests/api-user-wallet-x402-guards.test.js tests/api/ca2x402-resolve.test.js`. Then the workspaces that depend on x402: `node --test "mcp-bridge/tests/**/*.test.mjs"` (from the root or `npm test -w mcp-bridge`), `npm test -w packages/x402-mcp`, `npm test -w packages/ibm-x402-mcp`, `npm test -w packages/three-ws-cli`.
6. Full core suite: `npm run test:core 2>&1 | tee /tmp/x402-sdk-631/core.log`. Classify every failing file as (a) needs a credential, DB or live service the host lacks, (b) fails the same way on the commit before `0049e4c` (pre-existing), or (c) new since the x402 bump. Only (c) is this order's to fix, test-first. List (a) and (b) under "Found, not fixed" with one line each.
7. Record the result: append to `docs/ops/x402-sdk-upgrade-2026-12.md` nothing but the ticked box with the commit you tested and the gate result; put the detailed numbers (pass/fail counts per step, the `npm ls` dedupe output) in the progress log. No `data/changelog.json` entry (nothing user-visible) unless you fixed a user-visible bug.
8. Delete `/tmp/x402-sdk-631` when done; it is large.

## Definition of done

- [ ] `npm ci` from the committed lockfile succeeds on a clean clone (command and last lines in the report), or the lockfile fix is pushed and a second clean `npm ci` succeeds.
- [ ] `npm run test:gate` prints `[test-gate] ✓ all critical-path tests passed` (paste the line).
- [ ] `npm ls @x402/core --all` shows a single 2.34.x version across the workspace tree (counts in the report).
- [ ] The x402 slice and the four x402 workspaces pass, or each failure is classified with evidence.
- [ ] `npm run test:core` result classified into (a), (b), (c); every (c) failure is fixed with a test, pushed.
- [ ] Upgrade doc box ticked with the tested commit; progress log entry with the numbers; `git log origin/main --oneline -5` shows them.

## Never blocked

| Blocker | Answer |
|---|---|
| Not enough space on `/tmp` | Remove only your own earlier `/tmp/x402-sdk-*` directories and `/tmp/npm-cache` if you created it; if still short, run `npm ci --omit=optional` and say so, or skip Playwright browsers (`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`). |
| `postinstall` fails (native build, git hook setup) | Read the failing script, fix the cause if it is in the repo; if it is the host (missing compiler), rerun with `--ignore-scripts` for the test run only and report which script failed. |
| Engine mismatch (Node 26 vs `24.x`) | Use Node 24 via `npx -y node@24` or a `/tmp` install of fnm; otherwise run on the host and state it. |
| The full suite takes hours | Run `npm run test:core -- --reporter=dot --maxWorkers=4` in the background and do Tasks 4 and 5 meanwhile. |
| A test needs a database or a live key | Class (a): list it, do not hunt for credentials. |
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
