# coinbase 570: check the Coinbase watch list (recurring, about monthly) and update the tasks it affects

**Status (2026-12-20):** all eight rows measured; nothing reached mainnet. Only change: validity hardening PRs #7027 and #7026 merged (#7021, #7036 open; enforcement default still `off`). Results in `docs/partners/coinbase-open-source-reference.md` section 9.

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/570-coinbase-watch-list-check.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/570-coinbase-watch-list-check.md`. **This order is recurring: it is never archived.** Each run adds a dated status line under the title and leaves the file in place.

**Priority:** Watch list (monthly) · **Area:** Upstream tracking (docs) · **Dev port:** 5570 (not used) · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, "Watch list"; `docs/partners/coinbase-open-source-reference.md` section 9

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/570-coinbase-watch-list-check` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-570` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5570 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5570 npx vite --port 15570 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

(For this order the close-out differs: do not `git mv` it to the archive. Add a dated `**Status (YYYY-MM-DD):**` line under the title with a one-line result, and append to the progress log as usual.)

## Why

Several Coinbase tasks wait on something upstream: a scheme reaching Base mainnet, a signature check switching on, a contract being deployed, a PR merging. Checked once a month, each change can unblock or reshape a task. This order measures every item from primary sources, records what changed with evidence, and edits the affected tasks so the next agent starts from the truth.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A12 '## Watch list' docs/partners/coinbase-todo.md
grep -n -A40 '## 9. Unreleased and upcoming' docs/partners/coinbase-open-source-reference.md | head -60
grep -n '^\*\*Status' prompts/incomplete/570-coinbase-watch-list-check.md   # the last run's result
```

## What to measure (one row each; primary sources only)

| # | Item | How to measure today | Tasks it affects |
|---|---|---|---|
| 1 | Base `clearing` on mainnet | x402-foundation/x402 `specs/schemes/clearing/` (mainnet URL still "Reserved"?); `curl -s -o /dev/null -w '%{http_code}' https://micropayments.base.org` (and the sepolia host) | "Pay per reply" (move from batch-settlement), the asks list |
| 2 | Everest (EIP-8130) scheduled; Keystore PR #114 | base/base `crates/common/chains/src/config.rs` (`everest_timestamp`), `crates/common/genesis/src/feature.rs`; `gh pr view 114 -R base/eip-8130 --json state,mergedAt` | "Post-quantum signer" (ABI pin), passport options |
| 3 | Conditional-transaction signature enforcement | base/base source for the validity signature mode default (`off`/`optional`/`required`) and releases; PRs #7021, #7026, #7027, #7036 state | "Proactive commerce" (mainnet gate) |
| 4 | x402 card payments (#4667, #4634) and spending policies (#4681) | `gh pr view <n> -R x402-foundation/x402 --json state,mergedAt,title`; release notes of `@x402/*` (`npm view @x402/core version`) | Agent Tab (card payers), passport (per-agent caps) |
| 5 | Base Verify on mainnet | base/base-verify-demo README and deployments; `verify.base.dev` docs | "Onboarding" (Base Verify trials) |
| 6 | SpendRouter deployed | coinbase/spend-permissions README address for SpendRouter (still "TBD"?) and deployments | passport, refills, the asks list |
| 7 | Wallet MCP plugin PRs merged or refused | `gh pr list -R coinbase/agents --state all --limit 40 --json number,title,state,mergedAt,closedAt` filtered to plugins; read the review comments on refused ones | the plugin draft (`docs/partners/coinbase-wallet-mcp-plugin/`), the asks list |
| 8 | Also re-check | `npm view @coinbase/cdp-sdk version` and its CHANGELOG for Mandates or Payment Sessions wrappers; whether `/plugin-review` now exists in coinbase/agents | refills, plugin self-check |

Record for each: state today, the evidence link (commit, PR, release, or command output), and whether it changed since the last run (the previous status line, the reference doc's dated notes).

## Tasks

1. **Measure** every row above. Use `gh` and `curl` against primary sources; never rely on a blog post or a summary when the code or PR is readable.
2. **Update the reference** `docs/partners/coinbase-open-source-reference.md` section 9 ("Unreleased and upcoming"): a dated "Checked YYYY-MM-DD" line per item with the state and link; correct any line that is now wrong (do not delete history the doc relies on; mark superseded facts with the date).
3. **Update the tasks** in `docs/partners/coinbase-todo.md`: for each item that changed, edit the affected task's text (for example "once Base enforces signed conditions" becomes "Base enforces signed conditions since <date> (<link>)"), and the watch-list line itself. If a change makes a whole task newly buildable or obsolete, say so in the task line and in the report; do not write a new work order here.
4. **Update the asks** in `docs/partners/coinbase-2026-12.md` "What to ask for" when an ask is answered by upstream (for example SpendRouter now has an address): mark it "answered upstream on <date>".
5. **If a change touches an open `coinbase-` order** in `prompts/incomplete/` (for example `565` while enforcement turns on, `567` when PR #114 merges), add one dated line under that order's title: "**Upstream (YYYY-MM-DD):** <what changed, link>". Never rewrite another order's body.

## Definition of done

- [ ] All eight rows measured with evidence links (table in the report).
- [ ] Reference doc section 9 and the to-do watch list carry today's dated lines; changed tasks edited.
- [ ] `grep -nP '[\x{2013}\x{2014}]' docs/partners/coinbase-*.md` prints nothing; `npm run check:rules -- --paths <files>` exits 0; `npm run audit:docs` passes.
- [ ] A dated `**Status (YYYY-MM-DD):**` line under this order's title summarizing the run; a progress-log entry.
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/570-coinbase-watch-list-check`. |
| GitHub search rate limit | Use `gh api` on known paths (contents, commits, pulls) instead of search; wait and retry. |
| A source moved repos | Follow the redirect or the README's pointer; record the new location in the reference doc. |
| Nothing changed | Still write the dated "checked, unchanged" lines and the status line: the date is the value. |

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
