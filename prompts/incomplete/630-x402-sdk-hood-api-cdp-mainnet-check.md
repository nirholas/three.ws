# Check that hood-api starts on Base mainnet with the CDP facilitator and that the facilitator answers `/supported`

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/630-x402-sdk-hood-api-cdp-mainnet-check.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. It reads from the CDP facilitator only: it never signs, verifies or settles a payment.

**Priority:** P2 · **Area:** x402 / hood-api verification · **Dev port:** 5630 · **Written:** 2026-12-18 · **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md`, "Verification" item "`hood-api` mainnet".

## Operating clause (binding)

- Read `CLAUDE.md` at the three.ws repo root first (and `AGENTS.md` in any other repo this order touches). It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. In a three.ws checkout the push target is the `threews` remote (`git push threews main`); in a fresh clone it is `origin`, same URL `https://github.com/nirholas/three.ws`. No other remote. Work that does not build yet: push a snapshot to a hidden ref `git push <remote> HEAD:refs/wip/630-x402-sdk-hood-api-cdp-mainnet-check` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree, so commit your own finished work promptly. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first (failing test, then fix, then the test passes, committed together).
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint on mainnet, creating accounts, destroying data that cannot be regenerated. Testnets, forks and local validators are fine.
- Commit gate on other crypto projects (CLAUDE.md): pasting this order approves commits whose diff names only the payment rails this order already works on (x402, USDC, Base, Coinbase CDP facilitator, the `@x402/*`, `@coinbase/x402` and `@coinbase/cdp-sdk` packages, Robinhood Chain). Any other crypto project (a new token, chain or protocol name) is still a stop-and-ask before that commit.
- Secrets never go into git and never into the transcript. Keys live in mode-600 files under `~/.config/<project>/`. Never read other sessions' environment variables or process lists to find a key.
- Disk: `/home` is usually full on this machine. Clone or build in `/tmp` (a fresh clone with `--filter=blob:none`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Solana is the home chain: lead the report with the Solana position when there is one.
- Public copy and docs promise only what the code really does. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for or install one.
- Forge protected lanes (`docs/ops/forge-protected-lanes.md`): this order does not touch Forge; never change a working lane.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs, for user-visible changes). If a credential, quota or test blocker appears, load `.claude/skills/self-unblock-playbook/SKILL.md` before considering any stop.
- Dev port: **5630** (`PORT=5630` when you start hood-api by hand).
- When every definition-of-done line is verified, `git mv prompts/incomplete/630-x402-sdk-hood-api-cdp-mainnet-check.md prompts/archive/630-x402-sdk-hood-api-cdp-mainnet-check.md` in its own closing commit and push. If only an owner step remains, leave the file in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/x402-sdk-PROGRESS.md` when you stop, finished or not: the order file name, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry. When the item is done, tick its box in `docs/ops/x402-sdk-upgrade-2026-12.md` with the commit hash.

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git pull --rebase                                  # in your three.ws checkout
grep -n "hood-api. mainnet" -A3 docs/ops/x402-sdk-upgrade-2026-12.md
tail -20 prompts/finish/_context/x402-sdk-PROGRESS.md
# CDP keys: key FILES under ~/.config only. Print file names, never values.
grep -rlE "^(export )?CDP_API_KEY_(ID|SECRET)=" ~/.config/ 2>/dev/null
curl -s -m 20 -o /dev/null -w 'unauthenticated /supported: %{http_code}\n' https://api.cdp.coinbase.com/platform/v2/x402/supported
npm view @coinbase/x402 version dependencies --json --cache /tmp/npm-cache
```

Never look for keys in other sessions' environment, shell history, `/proc`, or running processes. If the grep finds no file, the keys do not exist for this order: do the keyless tasks and record the owner step.

If the upgrade doc box is already ticked with evidence, rerun Task 4 once (when keys exist) and close out.

## What is known (re-verify)

- `robinhood/hood-api/src/lib/x402.ts` `facilitatorConfig()`: when `X402_NETWORK=base` and both `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET` are set, it returns `createFacilitatorConfig(id, secret)` from `@coinbase/x402` (signed JWT per request); otherwise `{ url: env.x402FacilitatorUrl }`. `buildX402Middleware()` returns `null` without `X402_PAY_TO`. `src/lib/env.ts` reads all of these and accepts only `base` or `base-sepolia`.
- Gap: with `X402_NETWORK=base` and no CDP keys, the code silently falls back to `X402_FACILITATOR_URL` (default `https://x402.org/facilitator`), which does not list `eip155:8453` (its `/supported` on 2026-12-18 listed Base only as `eip155:84532`). A mainnet deployment with missing keys therefore starts and then fails every paid request. Decide in Task 2 whether startup should refuse that combination with a clear error (the x402-deploy gateway took that approach for unsupported networks); if you change behavior, do it test-first.
- `GET https://api.cdp.coinbase.com/platform/v2/x402/supported` without auth answered `401 Unauthorized` on 2026-12-18, so `/supported` needs the JWT.
- No file under `~/.config/` contained `CDP_API_KEY_ID` or `CDP_API_KEY_SECRET` on 2026-12-18.
- `@coinbase/x402` 2.1.0 still requires zod 3, served by `robinhood/hood-api`'s `vendor/zod-v3-3.25.76-compat.1.tgz` override. On npm 12 install with `npm ci --allow-remote=all`.
- The middleware fetches `/supported` when it initializes (first paid request). An unpaid request to a paid route with valid keys therefore proves both: the CDP facilitator answered `/supported` with `eip155:8453`, and the 402 challenge carries `network: "eip155:8453"` and the Base USDC asset `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`.

## Tasks

1. In a `/tmp` sparse clone (`git sparse-checkout set --no-cone /robinhood/hood-api/ /docs/ops/ /prompts/ /CLAUDE.md`), `cd robinhood/hood-api && npm ci --allow-remote=all --cache /tmp/npm-cache && npm run typecheck && npm test`. Record the baseline.
2. Keyless work (always): add `scripts/check-cdp-facilitator.ts` and an npm script `check:cdp` that loads `CDP_API_KEY_ID`/`CDP_API_KEY_SECRET` from the environment, builds `new HTTPFacilitatorClient(createFacilitatorConfig(id, secret))` and calls `getSupported()`, then prints the kinds for `eip155:8453` and exits 0 only if `exact` on `eip155:8453` is listed. With no keys it exits 2 with one line naming the variables and the expected key file `~/.config/hood-api/cdp.env`. Add a test for the startup decision from the "Gap" above (and the code change if you make one), test-first.
3. Document the check in `robinhood/hood-api/README.md` (Base mainnet section: the key file, `set -a; . ~/.config/hood-api/cdp.env; set +a; npm run check:cdp`, what success prints).
4. With keys (only if Step 0 found a key file): `set -a; . <that file>; set +a`, then `npm run check:cdp` (must list `exact` on `eip155:8453`), then start the server: `X402_NETWORK=base X402_PAY_TO=<owner's existing Base payout address from the file, or a fresh address you generate and save mode 600> PORT=5630 npm run dev`, and `curl -si http://127.0.0.1:5630/v1/portfolio/0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9 | sed -n '1,20p'`. Decode the `payment-required` header and confirm `x402Version: 2`, `network: "eip155:8453"`, the Base USDC asset, and the price `2000` atomic units. Do not pay it: paying a mainnet endpoint is an owner gate. Stop the server.
5. Without keys: finish Tasks 1 to 3, add `**Status (YYYY-MM-DD):** waiting on CDP API keys in ~/.config/hood-api/cdp.env; then rerun this order.` under the title, and put the owner step in the report (create a CDP Secret API key at portal.cdp.coinbase.com, save `CDP_API_KEY_ID=` and `CDP_API_KEY_SECRET=` in `~/.config/hood-api/cdp.env` mode 600, run `npm run check:cdp` or rerun this order).
6. Tick the upgrade doc box only after Task 4 passed, with the commit and the `check:cdp` output summary. Progress log, commit, push.

## Definition of done

- [ ] `npm run check:cdp` exists; without keys it exits 2 with the one-line hint (`echo $?` in the report).
- [ ] The startup decision for `X402_NETWORK=base` without CDP keys is covered by a test that passes (`npm test` output).
- [ ] With keys: `check:cdp` lists `exact` on `eip155:8453`, and the decoded 402 from the local server shows `eip155:8453` and the Base USDC asset. Without keys: the dated Status line and the owner step.
- [ ] `npm run typecheck` clean; `npm test` matches the baseline plus the new test.
- [ ] `git grep -nE "CDP_API_KEY_(ID|SECRET)=[^ ]+" -- robinhood/hood-api` shows only empty placeholders.
- [ ] `git log origin/main --oneline -5` shows the commits; progress log entry appended.

## Never blocked

| Blocker | Answer |
|---|---|
| No CDP key file | Expected today. Keyless tasks, Status line, owner step. Never search other sessions or processes for keys. |
| `createFacilitatorConfig` throws on the key format | CDP Secret API keys come as Ed25519 (base64) or EC PEM; check the README of `@coinbase/x402` for the format it expects and say in the report which one the file holds (never print the value). |
| `check:cdp` returns 401 with keys | The key lacks x402 facilitator access or is for another project: record it as an owner step with the exact error text. |
| zod errors from `@coinbase/x402` | The zod-v3 override must be in place; reinstall from a clean `node_modules`. |
| `X402_PAY_TO` for mainnet unknown | Any address works for a challenge that is never paid: generate a fresh one and save its key mode 600. |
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
