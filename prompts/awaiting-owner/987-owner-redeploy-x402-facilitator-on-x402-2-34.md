# Owner runbook: redeploy the live x402 facilitator Worker (`sperax-x402-facilitator`) on `@x402/*` 2.34

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/awaiting-owner/987-owner-redeploy-x402-facilitator-on-x402-2-34.md"). **Pasting this file is the owner's approval for exactly the action named in its title, and nothing else:** one redeploy of the Worker `sperax-x402-facilitator` in the Cloudflare account that already holds it, built on `@x402/*` 2.34, plus the dependency bump in the source tree it is deployed from. It is self-contained, depends on no other order, and is safe to run alone, in any order and in parallel with every other order. Its path in the repo is `prompts/awaiting-owner/987-owner-redeploy-x402-facilitator-on-x402-2-34.md`.

**Priority:** P2. **Area:** x402 / payments infrastructure. **Written:** 2026-12-18. **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md`, To do, Deploys: "Redeploy `cloudflare/x402-facilitator` with 2.34".

## Operating clause (binding)

- Read `CLAUDE.md` at the three.ws root first, and `AGENTS.md` in the facilitator source repo before touching it. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- **Approval scope.** This file approves one `wrangler deploy` of the existing Worker `sperax-x402-facilitator`, in the account that already serves it, from the source tree it is already deployed from (Step 0 decides which), on `@x402/*` 2.34. It does NOT approve: deploying a different code base over that Worker, creating a new Worker, changing its secrets or signer key, turning on Base, moving the domain, any paid settlement, or `wrangler secret put`. Batch any of those into the report's owner list.
- Finish 100% in this session. Never end with a question or a plan you did not execute. One task; bugs outside it go under "Found, not fixed".
- **Commit and push to `main` of every repo you touch after every verified piece** (owner instruction 2026-12-18). `git pull --rebase` first; never force-push, never a PR or a branch. three.ws pushes go to `threews` (in a fresh clone `origin`, `https://github.com/nirholas/three.ws`).
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only (check `git config user.email`). Stage explicit paths only. Never stash, reset or revert files you did not change.
- Never write the em-dash or en-dash characters. Secrets are never printed, committed or written outside their mode-600 files under `~/.config/`.
- Disk: `/home` is usually full; clone and install in `/tmp` with `--cache /tmp/npm-cache` (npm) or `--store-dir /tmp/pnpm-store` (pnpm).
- three.ws commit gate: a three.ws commit that names a crypto project other than $THREE beyond what the touched file already names is a stop-and-ask. Keep facilitator details out of three.ws commits except the one progress line in task 6; anything more goes in the report.
- This service signs with a key that pays real gas. Never loosen `src/sponsor.ts` limits, the rate limiter or the body limit.

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git clone --filter=blob:none https://github.com/nirholas/three.ws /tmp/tws-987 2>/dev/null || git -C /tmp/tws-987 pull --rebase
git -C /tmp/tws-987 show origin/main:cloudflare/x402-facilitator/package.json | grep '@x402/'
git -C /tmp/tws-987 show origin/main:cloudflare/x402-facilitator/wrangler.jsonc | grep -E '"name"|"main"|account_id'
# Which accounts hold a Worker of that name? Token files are sourced, never printed.
for f in ~/.config/sperax-release/cloudflare.env ~/.config/sperax-release/cloudflare-93da.env ~/.config/agent-api-kit/cloudflare-2.env; do
  ( set -a; . "$f"; set +a
    r=$(curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/scripts/sperax-x402-facilitator/settings")
    echo "$(basename $f) account ${CLOUDFLARE_ACCOUNT_ID:0:4}: $(echo "$r" | python3 -c 'import json,sys; d=json.load(sys.stdin); print("compat", d["result"]["compatibility_date"], sorted(b["name"] for b in d["result"]["bindings"])) if d.get("success") else print("no such Worker")')" )
done
curl -s https://x402.sperax.io/supported; echo
curl -s -o /dev/null -w 'ready %{http_code}\n' https://x402.sperax.io/ready
gh api repos/Sperax/USDs-x402-facilitator/contents/package.json --jq .content | base64 -d | grep '@x402/'
gh api repos/Sperax/USDs-x402-facilitator/commits/main --jq '.sha[0:9]+" "+.commit.committer.date'
```

Decide the source tree from the bindings, not from any doc:

- **Branch A:** a `sperax-x402-facilitator` Worker exists whose bindings are exactly those `cloudflare/x402-facilitator/wrangler.jsonc` declares (`FACILITATOR` Durable Object, `ENABLE_ARBITRUM`, `ENABLE_BASE`, `LOG_LEVEL`, `CONFIRMATION_TIMEOUT_MS`, `DEMO_PAY_TO`, `TRUSTED_PROXY_HOPS`, `DO_LOCATION_HINT` plus its three secrets) and compatibility date `2026-11-11`. Then the three.ws port is what runs: redeploy it from `cloudflare/x402-facilitator` (task 3A).
- **Branch B:** the only Worker of that name carries the upstream repo's bindings (`BLOCKED_PAY_TO`, `STATS_SOURCE_URL`, `PUBLIC_URL`, `DISCOVERY_SOURCE_URL`, `RPC_POLLING_INTERVAL_MS`) and compatibility date `2026-12-01`. Then it is built from `Sperax/USDs-x402-facilitator` (`worker/facilitator.ts`, `wrangler.jsonc` there): bump and redeploy that tree (task 3B). **Never deploy `cloudflare/x402-facilitator` over it.**
- **Neither:** nothing to redeploy. Stop and report (a first deploy needs a funded signer key, which is an owner step).

If the live `/supported` already reports the 2.34 behaviour and the Worker's newest version was uploaded after the 2.34 bump landed in its source tree, the redeploy is done: verify (task 4) and report.

## What is known (re-verify)

Measured 2026-12-18 about 18:30 UTC (read-only API calls):

- `cloudflare/x402-facilitator` (three.ws) pins all five `@x402/*` packages at `2.34.0` (commit `7f09074`, 73/73 unit tests). Its `wrangler.jsonc` names the Worker `sperax-x402-facilitator`, has no `account_id`, and its README ("Deploy (needs owner approval)") says it goes in the three.ws Cloudflare account and takes its secrets from Google Cloud Secret Manager, which closed on 2026-12-10.
- The account whose token is in `~/.config/sperax-release/cloudflare.env` (`207e...`, the one used for the three.ws tunnel routes) has no Worker of that name. The account in `~/.config/sperax-release/cloudflare-93da.env` (same account as `~/.config/agent-api-kit/cloudflare-2.env`, workers.dev subdomain `nirholas-api`) has one, uploaded 2026-12-16 01:04 UTC (version 2, `db1908fc-edb9-47af-8ade-31d271a6f8b9`), with the upstream repo's bindings and compatibility date 2026-12-01. So on 2026-12-18 this is **Branch B**: the three.ws port has never been deployed.
- That Worker serves `https://x402.sperax.io` through the Pages project `sperax-x402` (`worker/pages/_worker.js` upstream), Arbitrum One only (`ENABLE_BASE=false`), signer `0x4025c5a0212BBDdd12f822e6D9C27eaDa4cc0402` per `/supported`. Its runbook is `docs/CLOUDFLARE.md` in the upstream repo; deploy = `pnpm deploy:cloudflare` (`wrangler deploy`), rollback = `pnpm wrangler rollback`.
- The upstream repo's `package.json` pins five packages at `~2.33.0`: `@x402/core`, `@x402/evm`, `@x402/extensions`, `@x402/fetch`, `@x402/hono`. `@x402/evm` pins `@x402/core` with `~`, so bump them together or the lockfile nests a second core. nirholas has push access there (checked 2026-12-18).
- Workers Free allows 50 subrequests per invocation; a first USDs settlement takes 33 and a repeat 12 (upstream `docs/CLOUDFLARE.md`). A dependency bump must not raise that: the fork suite measures it.

## Tasks

1. **Clone the tree Step 0 chose** into `/tmp` (`git clone https://github.com/Sperax/USDs-x402-facilitator /tmp/fac-987` for Branch B; Branch A uses `/tmp/tws-987/cloudflare/x402-facilitator`). Read its `AGENTS.md` (Branch B) or `README.md` (Branch A).
2. **Branch B only: bump to 2.34, test first.** In `/tmp/fac-987`: record the baseline (`pnpm install --store-dir /tmp/pnpm-store && pnpm typecheck && pnpm test`), then change every `@x402/*` range from `~2.33.0` to `~2.34.0` in `package.json` together, `pnpm install --store-dir /tmp/pnpm-store`, and confirm the lockfile holds a single `@x402/core` version (`grep -c "'@x402/core@2" pnpm-lock.yaml` or `pnpm why @x402/core`). Run `pnpm typecheck`, `pnpm test`, and `pnpm test:fork:workerd` (needs Foundry's `anvil`; set `ARBITRUM_FORK_RPC_URL` to a working public RPC such as `https://arbitrum.drpc.org` if the default is rate-limited). A test that passed on the baseline and fails now is a real regression: stop, report it, deploy nothing. Commit `deps: @x402/* 2.33 to 2.34 (...)` by path (`package.json`, `pnpm-lock.yaml`, plus any `CHANGELOG.md` entry the repo keeps) and push to its `main`.
3. **Deploy.**
   - **3A (three.ws port, only if Step 0 found it deployed):** `cd /tmp/tws-987/cloudflare/x402-facilitator && npm ci --cache /tmp/npm-cache && npm run typecheck && npm test`, then with that account's credentials sourced: `npx wrangler deploy --env="" --dry-run` (bindings must match the live list), then `npx wrangler deploy --env=""`.
   - **3B (upstream tree, the 2026-12-18 state):** `cd /tmp/fac-987`, source `~/.config/sperax-release/cloudflare-93da.env` in a subshell (never echo it), `pnpm wrangler deploy --dry-run --outdir /tmp/fac-987-dist` and compare its binding list with Step 0's (same names, `ENABLE_BASE` still `false`, `PUBLIC_URL` still `https://x402.sperax.io`). Record the current version id (`pnpm wrangler deployments list | head -20`) as the rollback target, then `pnpm deploy:cloudflare`.
   - Never run `wrangler secret put`: the existing `FACILITATOR_PRIVATE_KEY` secret carries over to the new version.
4. **Verify, free calls only.**
   ```bash
   curl -s https://x402.sperax.io/supported; echo
   curl -s -o /dev/null -w 'ready %{http_code}\n' https://x402.sperax.io/ready
   curl -s -o /dev/null -w 'health %{http_code}\n' https://x402.sperax.io/health
   curl -s -o /dev/null -w 'workers.dev ready %{http_code}\n' https://sperax-x402-facilitator.nirholas-api.workers.dev/ready
   ```
   `/supported` must still list `eip155:42161` `exact` and the same signer. `/ready` 503 means the signer's gas fell under `MIN_GAS_BALANCE_WEI`, which predates this deploy if Step 0 showed it too: record, do not fund. Then tail for two minutes (`pnpm wrangler tail --format pretty` or `npx wrangler tail --env=""` for 3A) while running one unpaid probe: `curl -s -X POST https://x402.sperax.io/verify -H 'content-type: application/json' -d '{}'` must answer a 4xx validation error, never 5xx. If `examples/buyer.ts` is funded (the test buyer in `~/.config/sperax-release/x402-test-buyer.env`), a real payment is still NOT approved here: list it as an owner step.
5. **Rollback on any regression** (5xx on `/supported` or `/verify`, `facilitator_misconfigured`, a missing network): `pnpm wrangler rollback <previous version id>` (3B) or `npx wrangler rollback --env=""` (3A), re-run task 4, report.
6. **Record it.** In three.ws, append a dated entry to `prompts/finish/_context/x402-sdk-PROGRESS.md` (which source tree runs the facilitator, the version id deployed, the verification results) and tick "Redeploy `cloudflare/x402-facilitator` with 2.34" in `docs/ops/x402-sdk-upgrade-2026-12.md` with a note naming the tree that was actually deployed. In Branch B, also add one line to `cloudflare/x402-facilitator/README.md` under "Deploy" saying the live facilitator is the upstream tree's Worker in another account and that this port has not been deployed (date it). Commit by path and push to `threews main`. Then `git mv` this file to `prompts/archive/` in its own commit and push.

## Definition of done

- [ ] Step 0 output names the branch (A, B or neither) with the binding list that decided it.
- [ ] Branch B: the 2.34 bump commit is on the upstream repo's `main` (`git -C /tmp/fac-987 log origin/main --oneline -3`), with typecheck, unit and fork test output recorded.
- [ ] `wrangler deployments list` shows a new version uploaded today, and it is the active one.
- [ ] `/supported` lists `eip155:42161` with the same signer; `/ready` and `/health` codes recorded; unpaid `/verify` probe answers 4xx.
- [ ] three.ws progress entry, doc tick and README line pushed: `git log origin/main --oneline -5`.

## Never blocked

| Blocker | Answer |
| --- | --- |
| A token file is missing or its token is refused (403) | Try the other files listed in Step 0; if none reaches the account that holds the Worker, stop: the owner supplies a token for that account (owner step). |
| `anvil` not installed | Install Foundry into `/tmp` (`curl -L https://foundry.paradigm.xyz` puts it under `~/.foundry`; set `FOUNDRY_DIR=/tmp/foundry` first when `/home` is full). If that fails, run unit tests only and say the fork suite was not run. |
| Public RPC 429 in the fork suite | Set `ARBITRUM_FORK_RPC_URL` to another public endpoint (`https://arbitrum-one-rpc.publicnode.com`, `https://arbitrum.drpc.org`). |
| Lockfile nests two `@x402/core` copies | Bump `@x402/evm` and `@x402/core` in the same edit; delete only the nested entries by reinstalling, never by hand-editing the lockfile. |
| Dry-run bindings differ from the live ones | Stop before deploying: someone changed the config. Report the diff. |
| "Too many subrequests" in the tail | Roll back (task 5); the bump raised the call count. Report the counts. |
| Push rejected | `git pull --rebase`, push again; never force. |

## Report

- Step 0 output and the branch chosen. Commits pushed in each repo.
- Test output (baseline and after), the deployed version id, the rollback target id, every verification line.
- What is live now. Owner steps in one list: a funded signer for Base if Base should come back, the first real paid settlement test, and whether the three.ws port in `cloudflare/x402-facilitator` should ever replace the upstream tree (a decision, not a prompt).
- Found, not fixed.
