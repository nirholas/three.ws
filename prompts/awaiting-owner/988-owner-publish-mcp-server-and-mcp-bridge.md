# Owner runbook: publish `@three-ws/mcp-server` and `@three-ws/mcp-bridge` to npm and their MCP Registry entries

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/awaiting-owner/988-owner-publish-mcp-server-and-mcp-bridge.md"). **Pasting this file is the owner's approval for exactly the action named in its title, and nothing else:** publishing the versions on `main` of these two packages to npm, and the matching `server.json` versions to the official MCP Registry. It is self-contained, depends on no other order, and is safe to run alone, in any order and in parallel with every other order. Its path in the repo is `prompts/awaiting-owner/988-owner-publish-mcp-server-and-mcp-bridge.md`.

**Priority:** P2. **Area:** packages / MCP distribution. **Written:** 2026-12-18. **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md`, To do, Releases: "Publish `@three-ws/mcp-server` (main 1.3.0, npm 1.2.3) and `@three-ws/mcp-bridge` (main 1.1.0, npm 1.0.2)".

## Operating clause (binding)

- Read `CLAUDE.md` at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- **Approval scope:** `npm publish` of `mcp-server` and `mcp-bridge` at the versions their `package.json` holds on `main`, and the MCP Registry publish of their `server.json` at the same versions. No other package, no deprecations (`--deprecate` is not approved), no version you invented. If a version on main is already on npm, that package is done.
- Finish 100% in this session. Never end with a question or a plan you did not execute. One task; bugs outside it go under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18). `git pull --rebase`, then `git push threews main` (`origin` in a fresh clone, `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never a PR or a branch.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Stage explicit paths only. Never stash, reset or revert files you did not change.
- Never write the em-dash or en-dash characters. Never print or commit an npm token, a GitHub token or a registry JWT.
- Disk: `/home` is usually full. Work in `/tmp/tws-988`, pass `--cache /tmp/npm-cache` to every npm call.
- A commit that names a crypto project other than $THREE is a stop-and-ask (keep such text out of commits). Never call Coinbase or xAI a "partner".
- Load `.claude/skills/changelog-and-docs/SKILL.md` before claiming done.

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git clone --filter=blob:none https://github.com/nirholas/three.ws /tmp/tws-988 2>/dev/null || git -C /tmp/tws-988 pull --rebase
cd /tmp/tws-988 && git log origin/main --oneline -3
for d in mcp-server mcp-bridge; do
  n=$(node -p "require('./$d/package.json').name"); v=$(node -p "require('./$d/package.json').version")
  echo "$d main=$n@$v npm=$(npm view $n version --cache /tmp/npm-cache) manifest=$(node -p "require('./$d/server.json').version")"
done
for n in 3d-agent-mcp x402-bridge; do curl -s "https://registry.modelcontextprotocol.io/v0/servers?search=$n&version=latest" | python3 -c 'import json,sys; print([(s["server"]["name"],s["server"]["version"]) for s in json.load(sys.stdin)["servers"]])'; done
npm whoami --cache /tmp/npm-cache || echo "npm: not logged in"
npm view @three-ws/mcp-server maintainers --cache /tmp/npm-cache
node scripts/publish-mcp-servers.mjs --dry-run --only mcp-server,mcp-bridge
```

Skip any package whose main version is already on npm, and any manifest already on the registry.

## What is known (re-verify)

Measured 2026-12-18:

- `mcp-server/package.json`: `@three-ws/mcp-server` 1.3.0; npm latest 1.2.3. `mcp-server/server.json`: `io.github.nirholas/3d-agent-mcp` 1.3.0; registry latest 1.2.3. Dependencies on `@x402/core`, `@x402/evm`, `@x402/extensions`, `@x402/mcp`, `@x402/svm` `^2.34.0` (commit `0049e4c` removed the nested older `@x402/core`).
- `mcp-bridge/package.json`: `@three-ws/mcp-bridge` 1.1.0; npm latest 1.0.2. `mcp-bridge/server.json`: `io.github.nirholas/x402-bridge` 1.1.0; registry latest 1.0.2. Tests: `npm test` (`node --test "tests/**/*.test.mjs"`), `npm run test:smoke`.
- Neither package has a lockfile in its directory. `mcp-server`'s `prepublishOnly` imports `src/index.js` and tolerates only a facilitator error, so its dependencies must be installed before `npm publish` runs.
- The publish path is `scripts/publish-mcp-servers.mjs` (`npm run publish:mcp`): it checks each version against npm and the registry, runs `npm publish --access public` in the package directory, then posts `server.json` to `https://registry.modelcontextprotocol.io/v0/publish`. `--only` takes the keys `mcp-server` and `mcp-bridge`; `--npm-only` skips the registry; `--dry-run` validates and reports only. Registry auth: `MCP_REGISTRY_TOKEN`, else the GitHub PAT on the `origin` remote or in `~/.git-credentials`, else `GITHUB_TOKEN`, exchanged at `/v0/auth/github-at` for the `io.github.nirholas` namespace.
- Every `@three-ws/*` package is maintained by the npm account `three-ws` (support@three.ws). A token for another account reads fine and fails the publish with a bare E404.

## Tasks

1. **Install and test each package in isolation.**
   ```bash
   for d in mcp-server mcp-bridge; do (cd /tmp/tws-988/$d && npm install --no-package-lock --no-audit --no-fund --cache /tmp/npm-cache); done
   (cd /tmp/tws-988/mcp-bridge && npm test && npm run test:smoke)
   (cd /tmp/tws-988/mcp-server && node -e "import('./src/index.js').then(()=>console.log('import ok')).catch(e=>{ if(!/facilitator/.test(e.message)) throw e; console.log('import ok (facilitator not configured)') })")
   ```
   Then check what would ship: `npm pack --dry-run --cache /tmp/npm-cache` in each directory; the file list must contain `src/`, `server.json`, `README.md`, `LICENSE` and nothing secret (`.env*`, keys). A failing test is a stop: report it, publish nothing for that package.
2. **Confirm npm auth.** `npm whoami` must print `three-ws`. If it does not, look for an npm token in a mode-600 file under `~/.config/` (for example `grep -l NPM_TOKEN ~/.config/*/*.env`), export it only into this shell as `NPM_TOKEN`, and write a temporary `/tmp/tws-988/.npmrc-988` with `//registry.npmjs.org/:_authToken=${NPM_TOKEN}` used via `NPM_CONFIG_USERCONFIG=/tmp/tws-988/.npmrc-988`; delete it at the end. If no token for `three-ws` exists, npm is an owner step (a login with 2FA): skip to task 4 for the registry only if the npm version already exists, else stop and report.
3. **Publish.** From `/tmp/tws-988`:
   ```bash
   node scripts/publish-mcp-servers.mjs --only mcp-server,mcp-bridge
   ```
   If npm asks for a one-time password, that is the owner's 2FA: stop and list it as the owner step with the exact command. If the registry step fails on auth, rerun with `GITHUB_TOKEN="$(gh auth token)"` in the environment (the token must belong to `nirholas`; check `gh api user --jq .login`). If it still fails, rerun with `--npm-only` so npm is not blocked, and list the registry publish as an owner step.
4. **Verify.**
   ```bash
   npm view @three-ws/mcp-server version --cache /tmp/npm-cache     # 1.3.0
   npm view @three-ws/mcp-bridge version --cache /tmp/npm-cache     # 1.1.0
   cd /tmp && rm -rf /tmp/try-988 && mkdir /tmp/try-988 && cd /tmp/try-988 && npm init -y >/dev/null && npm install @three-ws/mcp-server@1.3.0 @three-ws/mcp-bridge@1.1.0 --cache /tmp/npm-cache --no-audit --no-fund
   npm ls @x402/core --cache /tmp/npm-cache     # one 2.34.x copy per package tree, no nested older core
   INIT='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check","version":"0"}}}'
   for b in 3d-agent-mcp x402-mcp-bridge; do echo "== $b"; printf '%s\n' "$INIT" | timeout 20 npx --no-install $b 2>/dev/null | head -c 300; echo; done
   ```
   The bins are `3d-agent-mcp` (mcp-server) and `x402-mcp-bridge` (mcp-bridge); each must answer the `initialize` request with a JSON-RPC result. Then the registry lines from Step 0 must show 1.3.0 and 1.1.0.
5. **Record it.** Tick the "Publish `@three-ws/mcp-server` ... and `@three-ws/mcp-bridge`" line in `docs/ops/x402-sdk-upgrade-2026-12.md` with the date, append a dated entry to `prompts/finish/_context/x402-sdk-PROGRESS.md`, and add a `data/changelog.json` entry if the changelog skill says package releases get one (follow the skill; run `npm run build:pages` only if the skill requires it and the checkout can). Commit by path and push. Then `git mv` this file to `prompts/archive/` in its own commit and push. If only the registry or a 2FA step remains, leave the file here with a `**Status (YYYY-MM-DD):**` line naming it.

## Definition of done

- [ ] `npm view @three-ws/mcp-server version` prints 1.3.0 (or the version on main at run time) and `npm view @three-ws/mcp-bridge version` prints 1.1.0 (same rule).
- [ ] A clean install of both resolves exactly one `@x402/core` 2.34.x per tree (`npm ls @x402/core` output in the report).
- [ ] The MCP Registry lists `io.github.nirholas/3d-agent-mcp` and `io.github.nirholas/x402-bridge` at those versions, or the report names the registry step as the owner's.
- [ ] `mcp-bridge` tests passed before publishing (output in the report).
- [ ] Doc tick and progress entry pushed: `git log origin/main --oneline -5`.

## Never blocked

| Blocker | Answer |
| --- | --- |
| `npm whoami` is another account | Do not publish with it (E404 "not found" is npm's "not a maintainer"). Find the `three-ws` token as in task 2 or make it an owner step. |
| npm asks for an OTP | Owner 2FA. Stop there; give the exact command to run. |
| E403 "cannot publish over the previously published version" | That version is already out: treat the package as done. |
| Registry 403 on publish | The token is not `nirholas`'s. Use `gh auth token` after checking `gh api user`. |
| Registry 400 on the manifest | The validation message names the field. Fix `server.json` test-first only if the fix is mechanical (a version mismatch with `package.json`); commit it, push, publish. Anything else: `--npm-only`, report. |
| `/home` full | Everything lives in `/tmp/tws-988` and `/tmp/npm-cache`. |
| Push rejected | `git pull --rebase`, push again; never force. |

## Report

- Step 0 output. Test and `npm pack --dry-run` output summaries.
- What was published where (npm versions, registry versions), with the verification output.
- Commits pushed. Owner steps in one list (npm login or OTP, registry auth). Found, not fixed.
