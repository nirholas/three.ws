# Port hood-api's move to x402 protocol v2 (three.ws b10a6a0) to the public mirror nirholas/robinhood-chain-api

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of a three.ws checkout (or say "run prompts/incomplete/628-x402-sdk-hood-api-mirror-v2.md"). The work happens in a fresh `/tmp` clone of `nirholas/robinhood-chain-api`; three.ws only receives the progress-log entry and the archive move. Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order.

**Priority:** P1 (the public mirror still ships x402 v1, which standard v2 clients cannot pay) · **Area:** x402 / hood-api · **Dev port:** 5628 · **Written:** 2026-12-18 · **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md`, "Releases" item "Port b10a6a0 to the public mirror `nirholas/robinhood-chain-api`" (the npm publish half of that item is a separate owner runbook and is out of scope here).

## Operating clause (binding)

- Read `CLAUDE.md` at the three.ws repo root first (and `AGENTS.md` in any other repo this order touches). It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. In a three.ws checkout the push target is the `threews` remote (`git push threews main`); in a fresh clone it is `origin`, same URL `https://github.com/nirholas/three.ws`. No other remote. Work that does not build yet: push a snapshot to a hidden ref `git push <remote> HEAD:refs/wip/628-x402-sdk-hood-api-mirror-v2` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree, so commit your own finished work promptly. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first (failing test, then fix, then the test passes, committed together).
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint on mainnet, creating accounts, destroying data that cannot be regenerated. Testnets, forks and local validators are fine.
- Commit gate on other crypto projects (CLAUDE.md): pasting this order approves commits whose diff names only the payment rails this order already works on (x402, USDC, Base, Base Sepolia, Coinbase CDP facilitator, Robinhood Chain, the `@x402/*` and `@coinbase/x402` packages). Any other crypto project (a new token, chain or protocol name) is still a stop-and-ask before that commit.
- Secrets never go into git and never into the transcript. Keys live in mode-600 files under `~/.config/<project>/`. Never read other sessions' environment variables or process lists to find a key.
- Disk: `/home` is usually full on this machine. Clone or build in `/tmp` (a fresh clone with `--filter=blob:none`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Solana is the home chain: lead the report with the Solana position when there is one.
- Public copy and docs promise only what the code really does. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for or install one.
- Forge protected lanes (`docs/ops/forge-protected-lanes.md`): this order does not touch Forge; never change a working lane.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs, for user-visible changes). If a credential, quota or test blocker appears, load `.claude/skills/self-unblock-playbook/SKILL.md` before considering any stop.
- Dev port: **5628**. If you start the mirror's server by hand, `PORT=5628 npm run dev`; tests use port 0.
- When every definition-of-done line is verified, `git mv prompts/incomplete/628-x402-sdk-hood-api-mirror-v2.md prompts/archive/628-x402-sdk-hood-api-mirror-v2.md` in its own closing commit and push. If only an owner step remains, leave the file in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/x402-sdk-PROGRESS.md` when you stop, finished or not: the order file name, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry. When the item is done, tick its box in `docs/ops/x402-sdk-upgrade-2026-12.md` with the commit hash.
- Repo-specific: `nirholas/robinhood-chain-api` has its own `AGENTS.md` (read it): every error body is `{ error, hint, docs }` with `docs` links on `https://nirholas.github.io/robinhood-chain-api/`, route changes need `npm run openapi` and a README endpoint-table update, strict TypeScript (never loosen `tsconfig.json`), the licence is proprietary (never change `LICENSE`). Push there to `main` with the same rules as above. Do not bump its `version` and do not publish it to npm.

## Step 0: re-derive the current state

```bash
df -h /home /tmp
cd /path/to/three.ws && git pull --rebase            # your three.ws checkout, for the progress log
W=/tmp/x402-sdk-628 && mkdir -p $W && cd $W
git clone --filter=blob:none https://github.com/nirholas/robinhood-chain-api.git mirror
cd mirror && git log --oneline -8
jq '{version, dependencies, devDependencies, overrides}' package.json
grep -rn "x402-hono\|x402-fetch\|from 'x402\|X-PAYMENT\|x-payment\|PAYMENT-REQUIRED" src test README.md docs llms.txt llms-full.txt | head -40
gh api repos/nirholas/three.ws/commits/b10a6a0 --jq '.files[] | "\(.status) \(.filename) +\(.additions) -\(.deletions)"'
npm view @x402/hono version peerDependencies --json --cache /tmp/npm-cache
npm view hood-api version --cache /tmp/npm-cache
```

If `package.json` already depends on `@x402/hono` and `src/lib/x402.ts` imports from it, the port has landed: verify it (Tasks 6 and 7) and close out instead of redoing it.

## What is known (re-verify)

- The source of the port is three.ws commit `b10a6a09acfa0fc57547c78a61d06b914315e662` ("feat(hood-api): move from x402 v1 to protocol v2 (@x402/hono 2.34)"). It touched, under `robinhood/hood-api/`: `README.md`, `docs/index.html`, `package-lock.json`, `package.json`, `src/app.ts` (CORS exposes `PAYMENT-REQUIRED` and `PAYMENT-RESPONSE`), `src/lib/x402.ts`, `test/api.test.ts`, `test/x402.test.ts`, `vendor/zod-v3/README.md`. Read each with `gh api repos/nirholas/three.ws/contents/robinhood/hood-api/<path> -H "Accept: application/vnd.github.raw"`.
- The three.ws copy of `src/lib/x402.ts` builds `x402ResourceServer` (from `@x402/hono`) on `HTTPFacilitatorClient` (`@x402/core/server`) with `ExactEvmScheme` (`@x402/evm/exact/server`), routes in the v2 `accepts: [{ scheme: 'exact', price, network, payTo }]` shape, CAIP-2 networks `base: eip155:8453`, `base-sepolia: eip155:84532` exported as `CAIP2_NETWORK`, and for Base mainnet with `CDP_API_KEY_ID`/`CDP_API_KEY_SECRET` uses `createFacilitatorConfig` from `@coinbase/x402` (signed JWT). The mirror's `src/lib/x402.ts` still uses `x402-hono` `paymentMiddleware(payTo, routes, facilitatorConfig)` and sends `Authorization: Bearer id:secret`, which the CDP facilitator never accepted.
- **The mirror has diverged from the three.ws copy; this is a port, not a cherry-pick.** Measured 2026-12-18 on mirror `main` (`f42e57a23`): `version` 0.1.2, `hono` `^5.0.1` (three.ws copy: `^4.13.13`), extra dependency `@hono/node-ws`, `hoodchain` from the checked-in `hoodchain-0.1.0.tgz` (three.ws: npm `^0.1.1`), TypeScript `^7.0.2`, `@types/node` `^26`, an extra offline test `test/errors.test.ts`, and these overrides: `zod@<4.6.6: ^4.6.6`, `uuid@<11.1.1`, `ws` ranges, `decode-uri-component` ranges. Keep every mirror-only change; port only the x402 move.
- **Peer conflict:** `@x402/hono@2.34.0` declares `peerDependencies.hono: ">=4.13.7 <5.0.0"` and `@x402/paywall ^2.34.0`. The mirror is on hono 5. Decision rule for this order: if a published `@x402/hono` accepts hono 5 when you run Step 0, use it. Otherwise pin the mirror's `hono` to the newest 4.x (the line the three.ws copy runs and the SDK supports), and add an `ignore` entry for `hono` versions `>=5` to `.github/dependabot.yml` with a comment naming the `@x402/hono` peer range, so Dependabot stops reopening the major bump. Do not use `--legacy-peer-deps` or `--force` to paper over the peer range. Record the choice in the report.
- **zod 3 for `@coinbase/x402`:** `@coinbase/x402` 2.1.0 still requires `zod ^3` and uses zod-3-only APIs. The three.ws copy satisfies it with `vendor/zod-v3-3.25.76-compat.1.tgz` (a shim re-exporting `zod/v3` from a patched zod 4) through the override `"zod@^3": "file:vendor/zod-v3-3.25.76-compat.1.tgz"`; `vendor/zod-v3/README.md` explains it. The mirror's override `zod@<4.6.6: ^4.6.6` would force zod 4 under `@coinbase/x402` and break it. Port the `vendor/zod-v3/` directory and the tarball, and replace that one override with the three.ws pair (`"zod@^3": "file:vendor/..."`, `"zod@^4": "^4.6.7"`), keeping every other override.
- On npm 12 the three.ws copy needs `npm ci --allow-remote=all` because one lockfile entry is a remote tarball; check whether the mirror's regenerated lockfile has the same property and say so in its README install line if it does.
- `X402_NETWORK` keeps its `base` / `base-sepolia` values (`src/lib/env.ts` rejects anything else). The default facilitator is `https://x402.org/facilitator`.
- Breaking change for callers: v1 clients that send `X-PAYMENT` and read the 402 body must switch to a v2 client such as `@x402/fetch`. The mirror's README, `docs/`, `llms.txt` and `llms-full.txt` must say so and show a v2 client.
- `npm view hood-api version` was 0.1.2 (v1) on 2026-12-18. Publishing 0.1.3 is an owner runbook, not this order.

## Tasks

1. In the mirror clone, `npm ci --cache /tmp/npm-cache` (add `--allow-remote=all` if npm asks), then `npm run typecheck` and `npm test` on the untouched tree. Save the result: it is your baseline (many tests hit real upstreams; note which fail before you change anything).
2. Dependencies: remove `x402-hono` (dependencies) and `x402`, `x402-fetch` (devDependencies). Add `@x402/core`, `@x402/evm`, `@x402/hono` and `@coinbase/x402` at the versions the three.ws copy uses (`^2.34.0`, `^2.1.0`) or newer if published, and `@x402/fetch` as a devDependency. Apply the hono decision rule above. Port `vendor/zod-v3/` and its tarball and the zod overrides. Regenerate `package-lock.json` with `npm install --cache /tmp/npm-cache`. `npm ls @x402/core` must show exactly one version.
3. Port `src/lib/x402.ts` from the three.ws copy (keep `PRICES` identical unless the mirror's prices differ; the mirror's numbers win) and export `CAIP2_NETWORK`. Port the CORS change in `src/app.ts`: add `exposeHeaders: ['PAYMENT-REQUIRED', 'PAYMENT-RESPONSE']` to the mirror's existing `cors({ origin: '*', allowMethods: ['GET', 'OPTIONS'] })`, exactly as three.ws did. Check with a preflight (`curl -si -X OPTIONS -H 'Origin: https://example.org' -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: payment-signature' <url>`) that a browser may send `PAYMENT-SIGNATURE`; Hono's `cors` reflects requested headers while `allowHeaders` is unset, so keep it unset or list the header.
4. Port `test/x402.test.ts` (v2: decode the base64 `PAYMENT-REQUIRED` header, `x402Version` 2, CAIP-2 network, 0x asset; paid leg through `wrapFetchWithPaymentFromConfig` from `@x402/fetch`) and the `test/api.test.ts` changes. Keep the mirror's `test/errors.test.ts` green. The paid leg stays skipped without `X402_TEST_PRIVATE_KEY`; that is expected, and the unpaid 402 check runs against the live x402.org facilitator when `X402_PAY_TO` is set.
5. Docs: port the README x402 section, `docs/index.html` wording, and update `llms.txt`, `llms-full.txt`, `docs/llms.txt` and `AGENTS.md` wherever they describe v1 (`X-PAYMENT`, a 402 JSON body, `x402-fetch`). Add a short "Upgrading from 0.1.2" note: v1 clients must move to `@x402/fetch`. Run `npm run openapi` if any route metadata changed and commit both `openapi.json` copies only if they changed.
6. Verify: `npm run typecheck`, `npm run build`, `npm test` (compare with the Task 1 baseline: no new failures), then with a payout address set: `X402_PAY_TO=<any address you control the key of, generated fresh and saved mode 600 under ~/.config/hood-api/> npm run test:x402`, which must show the real 402 challenge from the live facilitator with `x402Version: 2` and `eip155:84532`.
7. Run the server once on the dev port with `X402_PAY_TO` set and confirm by hand: `curl -si http://127.0.0.1:5628/v1/portfolio/0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9 | sed -n '1,20p'` shows `402` and a `payment-required` header whose base64 decodes to the v2 object, and `access-control-expose-headers` lists both payment headers. Stop the server you started.
8. Commit in the mirror in pieces (dependencies + vendor shim; code + tests; docs), pushing after each verified piece. Then append the three.ws progress-log entry and push three.ws.

## Definition of done

- [ ] `gh api repos/nirholas/robinhood-chain-api/contents/package.json -H "Accept: application/vnd.github.raw" | jq '.dependencies'` shows `@x402/hono` and no `x402-hono`; devDependencies have no `x402` or `x402-fetch`.
- [ ] `grep -rn "x402-hono\|x402-fetch\|from 'x402/" src test` in the mirror prints nothing.
- [ ] `npm ls @x402/core` shows a single version; `npm ci` from the committed lockfile succeeds in a clean `/tmp` directory.
- [ ] `npm run typecheck` and `npm run build` are clean; `npm test` has no failure that the Task 1 baseline did not have.
- [ ] `X402_PAY_TO=... npm run test:x402` passes the unpaid v2 challenge test against the live facilitator (output in the report).
- [ ] README, `docs/`, `llms.txt`, `llms-full.txt` and `AGENTS.md` describe v2 headers and a v2 client; `grep -rn "X-PAYMENT" README.md docs llms.txt llms-full.txt AGENTS.md` prints nothing, or only the upgrade note.
- [ ] `git log origin/main --oneline -5` in the mirror shows the port commits; three.ws `git log origin/main --oneline -5` shows the progress-log entry and the archive move.

## Never blocked

| Blocker | Answer |
|---|---|
| `npm install` fails with ERESOLVE on `hono` | Apply the decision rule: newest hono 4.x plus the Dependabot ignore. Never `--force`. |
| `@coinbase/x402` throws on zod 4 APIs | The zod-v3 shim override is missing or wrong: port it exactly as in three.ws and reinstall from a clean `node_modules`. |
| Upstream tests (RPC, Blockscout, CoinGecko) fail or 429 | Compare with the Task 1 baseline; only new failures count. Note upstream flakes in the report. |
| TypeScript 7 rejects a type the three.ws copy compiles on TS 6 | Fix the type properly in the mirror (narrow, annotate); never loosen `tsconfig.json`. |
| The live x402.org facilitator is down | Retry with backoff; if still down, run the unpaid challenge test later in the session; record the HTTP status you saw. |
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
