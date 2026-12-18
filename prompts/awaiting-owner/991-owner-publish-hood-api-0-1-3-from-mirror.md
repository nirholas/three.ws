# Owner runbook: publish `hood-api` 0.1.3 (x402 v2) to npm from the public mirror `nirholas/robinhood-chain-api`, porting b10a6a0 there first if it is missing, and redeploy hood-api wherever it runs

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/awaiting-owner/991-owner-publish-hood-api-0-1-3-from-mirror.md"). **Pasting this file is the owner's approval for exactly the action named in its title, and nothing else:** pushing the v2 port to the mirror's `main` (if Step 0 finds it missing), one `npm publish` of `hood-api` 0.1.3 from the mirror, and a redeploy of any running hood-api instance Step 0 finds. It is self-contained, depends on no other order, and is safe to run alone, in any order and in parallel with every other order. Its path in the repo is `prompts/awaiting-owner/991-owner-publish-hood-api-0-1-3-from-mirror.md`.

**Priority:** P3. **Area:** packages / x402. **Written:** 2026-12-18. **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md`, To do: "Port b10a6a0 to the public mirror `nirholas/robinhood-chain-api` ... then publish `hood-api` 0.1.3" and "If `hood-api` runs anywhere, redeploy it".

## Operating clause (binding)

- Read `CLAUDE.md` at the three.ws root first, then `AGENTS.md` and `CLAUDE.md` in the mirror before changing it. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- **Approval scope:** the port commit(s) on the mirror's `main`, `npm publish` of `hood-api` 0.1.3, and the redeploy of instances Step 0 finds. It does NOT approve: a paid x402 settlement (the testnet paid leg needs faucet funds, an owner step), mainnet CDP calls that pay, changing the mirror's license, or publishing any other version.
- **Breaking change, stated everywhere it ships:** hood-api 0.1.3 speaks x402 v2 only. v1 clients that send `X-PAYMENT` and read the 402 body must switch to a v2 client such as `@x402/fetch` (they read the `PAYMENT-REQUIRED` header and send `PAYMENT-SIGNATURE`). The README, the changelog entry, the commit message and the npm release must say so.
- Finish 100% in this session. Never end with a question or a plan you did not execute. One task; bugs outside it go under "Found, not fixed".
- **Commit and push to `main` of every repo you touch after every verified piece** (owner instruction 2026-12-18). `git pull --rebase` first; never force-push, never a PR or a branch. Work that does not pass yet goes to `git push origin HEAD:refs/wip/991-hood-api-v2` in the mirror, deleted once on main. three.ws pushes go to `threews` (`origin` in a fresh clone).
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Stage explicit paths only. Never stash, reset or revert files you did not change.
- Never write the em-dash or en-dash characters. Never print or commit keys (`CDP_API_KEY_*`, `X402_TEST_PRIVATE_KEY`, npm tokens).
- Disk: `/home` is usually full. Clone into `/tmp`, `--cache /tmp/npm-cache` on every npm call.
- three.ws commit gate: three.ws commits stay to the progress entry and the doc tick (no new crypto project names). Robinhood means Robinhood Crypto only in three.ws copy.

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git clone --filter=blob:none https://github.com/nirholas/three.ws /tmp/tws-991 2>/dev/null || git -C /tmp/tws-991 pull --rebase
git clone https://github.com/nirholas/robinhood-chain-api /tmp/hood-991 2>/dev/null || git -C /tmp/hood-991 pull --rebase
cd /tmp/hood-991 && git log --oneline -5
node -p "const p=require('./package.json'); [p.name,p.version,JSON.stringify(Object.fromEntries(Object.entries({...p.dependencies,...p.devDependencies}).filter(([k])=>/x402|^hono$|^zod$/.test(k))))].join(' ')"
grep -rn -E "x402-hono|x402-fetch|from 'x402|PAYMENT-REQUIRED|X-PAYMENT" src test | head -20
npm view hood-api versions --json --cache /tmp/npm-cache
npm view @x402/hono@2.34.0 peerDependencies --cache /tmp/npm-cache
git -C /tmp/tws-991 show --stat b10a6a09acfa0fc57547c78a61d06b914315e662 | tail -12
# does hood-api run anywhere? (any hit = an instance to redeploy in task 6)
SSH="ssh -i $HOME/.ssh/oracle_three_ws -o ConnectTimeout=15 ubuntu@$(cat ~/.oci-three-ws-ip 2>/dev/null)"; $SSH 'sudo docker ps --format "{{.Names}} {{.Image}}"' 2>/dev/null | grep -i hood
for f in ~/.config/sperax-release/cloudflare.env ~/.config/sperax-release/cloudflare-93da.env; do ( set -a; . "$f"; set +a; curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/scripts" | python3 -c 'import json,sys; print([s["id"] for s in json.load(sys.stdin).get("result") or [] if "hood" in s["id"]])' ); done
grep -rn -i -E "hood-api[^ ]*\.(com|dev|app|io|xyz)|hood-api.*(render|railway|fly)" /tmp/hood-991/README.md /tmp/hood-991/docs 2>/dev/null | head
```

The port is present when the mirror's `package.json` depends on `@x402/hono` `^2.34` (no `x402`, `x402-hono`, `x402-fetch`), `src/lib/x402.ts` builds v2 middleware, and CORS exposes `PAYMENT-REQUIRED` and `PAYMENT-RESPONSE`. If npm already has 0.1.3 with that code, skip to task 6.

## What is known (re-verify)

Measured 2026-12-18:

- three.ws `b10a6a0` moved `robinhood/hood-api` from the v1 packages (`x402`, `x402-hono`, `x402-fetch` 1.2) to v2 on `@x402/hono` 2.34: `src/lib/x402.ts` (+34 -27), CORS in `src/app.ts` exposes `PAYMENT-REQUIRED` and `PAYMENT-RESPONSE`, the Base mainnet path uses `createFacilitatorConfig` from `@coinbase/x402` (signed JWT; the old `Bearer id:secret` header was never accepted), tests `test/x402.test.ts` and `test/api.test.ts` updated, `package.json` and lockfile changed, README and `docs/index.html` updated. 7/7 tests passed with and without `X402_PAY_TO`, including the unpaid 402 against the live x402.org facilitator.
- The mirror's `main` (last commit `f42e57a2`, 2026-12-14) is still v1: `package.json` version 0.1.2 with `x402`, `x402-hono`, `x402-fetch` `^1.2.0`, and Dependabot raised `hono` to `^5.0.1` (`ee83119d`). npm has `hood-api` 0.1.0 and 0.1.1 only (0.1.2 was never published, so the source doc's "npm 0.1.2" is wrong; 0.1.3 is still the right next number because main already says 0.1.2).
- `@x402/hono` 2.34.0 declares the peer `hono >=4.13.7 <5.0.0`. The port must take `hono` back to `^4.13.x`; say why in the commit so Dependabot's next bump is understood.
- The trees diverged: the three.ws copy has `vendor/zod-v3/` and `vendor/zod-v3-3.25.76-compat.1.tgz` with the override `"zod@^3": "file:vendor/zod-v3-3.25.76-compat.1.tgz"` (still needed: `@coinbase/x402` 2.1.0 requires `zod ^3`), and depends on `hoodchain` from npm (`^0.1.1`); the mirror has no `vendor/` and installs `hoodchain` from its checked-in `hoodchain-0.1.0.tgz`. The mirror's tests are `api.test.ts`, `errors.test.ts`, `log-range.test.ts`, `x402.test.ts`; most hit real upstreams (its `AGENTS.md`).
- On npm 12 the install needs `npm ci --allow-remote=all` (a lockfile entry is a remote tarball).
- Deployments found on 2026-12-18: none. No hood-api container on `three-ws-amd`, no hood Worker in either Cloudflare account above; the mirror's docs are a static GitHub Pages site (`https://nirholas.github.io/robinhood-chain-api/`), not the API. The three.ws copy's `wrangler.toml`/`netlify.toml`/`vercel.json` deploy only the static `docs/` site.

## Tasks

1. **Baseline the mirror.** `cd /tmp/hood-991 && npm ci --allow-remote=all --cache /tmp/npm-cache || npm install --cache /tmp/npm-cache`, then `npm run typecheck` and `npm test`; record pass/fail per file (upstream-dependent tests can flake: rerun once before calling a failure real).
2. **Port b10a6a0 (skip if Step 0 found it present).**
   ```bash
   git -C /tmp/tws-991 format-patch -1 b10a6a09acfa0fc57547c78a61d06b914315e662 --relative=robinhood/hood-api --stdout > /tmp/b10a6a0-hood.patch
   cd /tmp/hood-991 && git apply -3 --exclude=package-lock.json /tmp/b10a6a0-hood.patch || git status --short
   ```
   Resolve what does not apply by hand, keeping the mirror's own differences (its `hoodchain` tarball, its tests, its docs site): bring over `vendor/zod-v3/` and the vendored tgz from `/tmp/tws-991/robinhood/hood-api/`, the `zod@^3` override, the `@x402/*` and `@coinbase/x402` dependencies, `hono` `^4.13.13`, and remove `x402`, `x402-hono`, `x402-fetch`. Write the test first where the mirror's `test/x402.test.ts` differs: it must assert the 402 carries a decodable `PAYMENT-REQUIRED` header and that CORS exposes both headers, and it must fail on the v1 code before your change passes it. Regenerate the lockfile with `npm install --allow-remote=all --cache /tmp/npm-cache`, then `npm run typecheck`, `npm test`, `npm run build`, and `npm run openapi` if the OpenAPI output changed.
3. **Version, changelog, README.** Set `version` to `0.1.3`. Add the breaking-change note (operating clause wording) to the README's payment section and to `CHANGELOG.md` if the mirror keeps one (create no new docs files otherwise; the README carries it). Commit by path, `feat(x402)!: move to x402 v2 on @x402/hono 2.34 (port of three.ws b10a6a0)` with the v1-caller note and the hono 4 reason in the body, and push to the mirror's `main`.
4. **Check what npm would ship.** The mirror's `package.json` has no `files` list and there is no `.npmignore`, so `npm pack --dry-run --cache /tmp/npm-cache` decides. It must not contain `.env*`, keys, or test fixtures with personal data. If it ships the whole repo (docs site, tarballs), add a `files` list matching what 0.1.1 shipped (`npm view hood-api@0.1.1 --json | python3 -c 'import json,sys; print(json.load(sys.stdin).get("dist"))'` then `npm pack hood-api@0.1.1 --dry-run`), test, commit, push.
5. **Publish.** `npm whoami` must be the account that maintains `hood-api` (`npm view hood-api maintainers`). Then `npm publish --cache /tmp/npm-cache` from `/tmp/hood-991`. OTP prompt or a different account: owner step with the exact command. Verify: `npm view hood-api version` is 0.1.3; in a fresh `/tmp/try-991`, `npm install hood-api@0.1.3 --allow-remote=all --cache /tmp/npm-cache` succeeds and `npm ls @x402/hono hono zod` shows `@x402/hono` 2.34.x with `hono` 4.x.
6. **Redeploy where it runs.** For each instance Step 0 found, redeploy it from 0.1.3 with its own existing method (container: rebuild and restart with the same env file; Worker: `wrangler deploy` in that account), then hit `GET /v1/health` (200) and one paid route unpaid: it must answer 402 with a `PAYMENT-REQUIRED` header. If Step 0 found none, record "no running instance found" with the checks you ran. Never pay the route.
7. **Record it.** In three.ws: tick the port, publish and redeploy lines in `docs/ops/x402-sdk-upgrade-2026-12.md` (with dates and the mirror commit), fix the doc's "npm 0.1.2" to "npm 0.1.1", append a dated entry to `prompts/finish/_context/x402-sdk-PROGRESS.md`, commit by path, push. Then `git mv` this file to `prompts/archive/` in its own commit and push.

## Definition of done

- [ ] Mirror `main` has the v2 port: `grep -c "x402-hono" /tmp/hood-991/package.json` prints 0 and `@x402/hono` is `^2.34.0`; `git -C /tmp/hood-991 log origin/main --oneline -3` shows the commit.
- [ ] `npm run typecheck` and `npm test` output recorded (baseline and after; upstream flakes named).
- [ ] `npm view hood-api version` prints 0.1.3; a clean install shows `@x402/hono` 2.34.x and `hono` 4.x.
- [ ] Every running instance from Step 0 answers `/v1/health` 200 and an unpaid paid route 402 with `PAYMENT-REQUIRED`, or the report says none was found and how that was checked.
- [ ] The breaking-change note is in the mirror README and the commit message.
- [ ] three.ws doc tick and progress entry pushed: `git log origin/main --oneline -5`.

## Never blocked

| Blocker | Answer |
| --- | --- |
| `git apply -3` rejects hunks | Port by hand from `/tmp/tws-991/robinhood/hood-api` (the three.ws copy is the reference), file by file, test-first. |
| `npm ci` fails on the remote tarball | Add `--allow-remote=all` (npm 12). |
| Peer conflict on `hono` 5 | Expected: `@x402/hono` 2.34 needs `hono <5`. Pin `^4.13.13`. |
| `@coinbase/x402` pulls `zod` 4 and breaks | The `zod@^3` override to the vendored tgz is missing. |
| Upstream-backed tests fail (RPC, DefiLlama, CoinGecko down or 429) | Rerun once; if still failing and the failure is in a file you did not touch, record it as an upstream flake with the error. |
| npm account mismatch / OTP | Owner step with the exact command; the port stays pushed. |
| Push rejected | `git pull --rebase`, push again; never force. |

## Report

- Step 0 output (port present or not, deploy search results).
- Test output before and after, the port commit(s), the npm result and clean-install tree.
- Redeploy results or "none found". Commits pushed in each repo.
- Owner steps in one list (for example the Base Sepolia paid leg: fund a key with testnet USDC at faucet.circle.com, set `X402_PAY_TO` and `X402_TEST_PRIVATE_KEY`, run `npm run test:x402`; the mainnet CDP check with real `CDP_API_KEY_ID`/`CDP_API_KEY_SECRET`).
- Found, not fixed.
