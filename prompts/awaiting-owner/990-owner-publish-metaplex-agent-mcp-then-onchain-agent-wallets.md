# Owner runbook: publish `@three-ws/metaplex-agent-mcp` 0.2.2, then `@three-ws/onchain-agent-wallets` 0.1.2, to npm and their MCP Registry entries

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/awaiting-owner/990-owner-publish-metaplex-agent-mcp-then-onchain-agent-wallets.md"). **Pasting this file is the owner's approval for exactly the action named in its title, and nothing else:** two npm publishes in that order, from `packages/metaplex-agent-mcp` and `packages/onchain-agent-wallets` on `main`, plus their `server.json` versions on the MCP Registry. One runbook because one publish is useless without the other: `onchain-agent-wallets` 0.1.2 requires `@three-ws/metaplex-agent-mcp@^0.2.2`, so it cannot install from npm until 0.2.2 exists. It is self-contained, depends on no other order, and is safe to run alone, in any order and in parallel with every other order. Its path in the repo is `prompts/awaiting-owner/990-owner-publish-metaplex-agent-mcp-then-onchain-agent-wallets.md`.

**Priority:** P2 (a published package that cannot install). **Area:** packages / MCP distribution. **Written:** 2026-12-18. **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md`, To do, Releases: "Publish `@three-ws/metaplex-agent-mcp` 0.2.2 (npm has only 0.2.1), then `@three-ws/onchain-agent-wallets` 0.1.2".

## Operating clause (binding)

- Read `CLAUDE.md` at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- **Approval scope:** `npm publish` of exactly these two packages at main's versions, metaplex-agent-mcp first, and their registry manifests. Never publish `onchain-agent-wallets` while `npm view @three-ws/metaplex-agent-mcp@^0.2.2 version` prints nothing. The alternative the source doc mentions (relaxing the dependency to `^0.2.1`) is NOT this order: it was chosen against on 2026-12-10 (`29573b6c0`: 0.2.2 stops the deploy tool pulling zod 3 into installs).
- Finish 100% in this session. Never end with a question or a plan you did not execute. One task; bugs outside it go under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18). `git pull --rebase`, then `git push threews main` (`origin` in a fresh clone). Never force-push, never a PR or a branch.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Stage explicit paths only. Never stash, reset or revert files you did not change.
- Never write the em-dash or en-dash characters. Never print or commit an npm token, a GitHub token or a registry JWT.
- Disk: `/home` is usually full. Work in `/tmp/tws-990`, `--cache /tmp/npm-cache` on every npm call.
- A three.ws commit that names a crypto project other than $THREE beyond what the touched file already names is a stop-and-ask. Keep progress entries to package names and versions.

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git clone --filter=blob:none https://github.com/nirholas/three.ws /tmp/tws-990 2>/dev/null || git -C /tmp/tws-990 pull --rebase
cd /tmp/tws-990 && git log origin/main --oneline -3
for d in packages/metaplex-agent-mcp packages/onchain-agent-wallets; do
  n=$(node -p "require('./$d/package.json').name"); v=$(node -p "require('./$d/package.json').version")
  echo "$d main=$v npm=$(npm view $n version --cache /tmp/npm-cache) manifest=$(node -p "require('./$d/server.json').version")"
done
node -p "require('./packages/onchain-agent-wallets/package.json').dependencies['@three-ws/metaplex-agent-mcp']"
for n in metaplex-agent onchain-agent-wallets; do curl -s "https://registry.modelcontextprotocol.io/v0/servers?search=$n&version=latest" | python3 -c 'import json,sys; print([(s["server"]["name"],s["server"]["version"]) for s in json.load(sys.stdin)["servers"]])'; done
npm whoami --cache /tmp/npm-cache || echo "npm: not logged in"
node scripts/publish-mcp-servers.mjs --dry-run --only metaplex-agent-mcp,onchain-agent-wallets
```

## What is known (re-verify)

Measured 2026-12-18:

- `packages/metaplex-agent-mcp`: `@three-ws/metaplex-agent-mcp` 0.2.2 on main, npm latest 0.2.1; `server.json` `io.github.nirholas/metaplex-agent` 0.2.2, registry 0.2.1. Bin `metaplex-agent-mcp`. Tests: `npm test` (`node --test "test/**/*.test.mjs"`). No lockfile in the directory.
- `packages/onchain-agent-wallets`: `@three-ws/onchain-agent-wallets` 0.1.2 on main, npm latest 0.1.1; depends on `@three-ws/metaplex-agent-mcp` `^0.2.2` and `@x402/*` `^2.34.0` (`6c3199e`, 22/22 tests). `server.json` `io.github.nirholas/onchain-agent-wallets` 0.1.2, registry 0.1.1. Bin `onchain-agent-wallets`. No lockfile in the directory.
- Its `package.json` `repository` points at `https://github.com/nirholas/onchain-agent-wallets` (a public mirror still at 0.1.1 with `@x402/*` `^2.14` and `metaplex-agent-mcp ^0.2.1` on its main, last pushed 2026-12-13), not at three.ws. The npm page will link to that mirror. Syncing the mirror is not this order: record it under "Found, not fixed".
- Publish path: `scripts/publish-mcp-servers.mjs` (keys `metaplex-agent-mcp` and `onchain-agent-wallets`; it publishes in its own list order, which has `metaplex-agent-mcp` first, but this runbook runs them one at a time to make the order explicit). Auth rules are in the script header: npm as the `three-ws` account; registry through `MCP_REGISTRY_TOKEN`, the PAT on `origin`, or `GITHUB_TOKEN`.

## Tasks

1. **Install and test both in isolation, against the local copy of the sibling.** `onchain-agent-wallets` cannot resolve `^0.2.2` from npm yet, so test it against the local package:
   ```bash
   cd /tmp/tws-990/packages/metaplex-agent-mcp && npm install --no-package-lock --no-audit --no-fund --cache /tmp/npm-cache && npm test && npm pack --dry-run --cache /tmp/npm-cache
   cd /tmp/tws-990/packages/onchain-agent-wallets && npm install --no-save --no-package-lock --no-audit --no-fund --cache /tmp/npm-cache ../metaplex-agent-mcp
   npm ls @three-ws/metaplex-agent-mcp --cache /tmp/npm-cache   # resolves to the local 0.2.2
   npm test && npm pack --dry-run --cache /tmp/npm-cache
   git -C /tmp/tws-990 status --short packages/onchain-agent-wallets   # must print nothing: --no-save keeps package.json as it is on main
   ```
   A failing test is a stop: publish nothing, report it.
2. **npm auth.** `npm whoami` must be `three-ws`; otherwise follow the same rule as the other publish runbooks (a `three-ws` token from a mode-600 file under `~/.config/` through a temporary userconfig in `/tmp`, or npm becomes an owner step).
3. **Publish metaplex-agent-mcp, then prove it is installable.**
   ```bash
   cd /tmp/tws-990 && node scripts/publish-mcp-servers.mjs --only metaplex-agent-mcp
   for i in $(seq 1 20); do npm view @three-ws/metaplex-agent-mcp@0.2.2 version --cache /tmp/npm-cache && break; sleep 15; done
   ```
4. **Publish onchain-agent-wallets** only after task 3 printed `0.2.2`: `node scripts/publish-mcp-servers.mjs --only onchain-agent-wallets`.
5. **Verify a clean install from npm**, which is the bug this order fixes:
   ```bash
   rm -rf /tmp/try-990 && mkdir /tmp/try-990 && cd /tmp/try-990 && npm init -y >/dev/null
   npm install @three-ws/onchain-agent-wallets@0.1.2 --cache /tmp/npm-cache --no-audit --no-fund
   npm ls @three-ws/metaplex-agent-mcp @x402/core zod --cache /tmp/npm-cache
   INIT='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check","version":"0"}}}'
   for b in onchain-agent-wallets metaplex-agent-mcp; do printf '%s\n' "$INIT" | timeout 20 npx --no-install $b 2>/dev/null | head -c 300; echo; done
   ```
   Pass: the install succeeds, `metaplex-agent-mcp` resolves to 0.2.2, one `@x402/core` 2.34.x, no `zod` 3.x, and both bins answer `initialize`. Then the Step 0 registry lines show 0.2.2 and 0.1.2 (or the registry step is an owner step, see Never blocked).
6. **Record it.** Tick the metaplex/onchain line in `docs/ops/x402-sdk-upgrade-2026-12.md` with the date, append a dated entry to `prompts/finish/_context/x402-sdk-PROGRESS.md`, commit by path, push. Then `git mv` this file to `prompts/archive/` in its own commit and push, or add a `**Status (YYYY-MM-DD):**` line naming the owner step that remains.

## Definition of done

- [ ] Both packages' tests passed before publishing (output in the report).
- [ ] `npm view @three-ws/metaplex-agent-mcp version` prints 0.2.2 and `npm view @three-ws/onchain-agent-wallets version` prints 0.1.2 (or the versions on main at run time).
- [ ] A clean `npm install @three-ws/onchain-agent-wallets@0.1.2` in `/tmp` succeeds and `npm ls` shows the tree from task 5.
- [ ] Registry entries at the same versions, or the owner step named.
- [ ] Doc tick and progress entry pushed: `git log origin/main --oneline -5`.

## Never blocked

| Blocker | Answer |
| --- | --- |
| npm is not `three-ws` / OTP prompt | Owner step; stop with the exact command. Never publish under another account. |
| metaplex-agent-mcp 0.2.2 not visible after 5 minutes | npm replication lag; keep polling up to 15 minutes with sleeps. Do not publish the second package early. |
| E403 version exists | That package is done; continue with the next. |
| Local test install rewrites `package.json` | `--no-save` was missing. Restore that one file you changed with `git checkout -- packages/onchain-agent-wallets/package.json` before publishing; npm must publish main's manifest. |
| Registry auth fails | Retry with `GITHUB_TOKEN="$(gh auth token)"` after checking `gh api user --jq .login` is `nirholas`; else `--npm-only` and an owner step. |
| Push rejected | `git pull --rebase`, push again; never force. |

## Report

- Step 0 output, test output, the publish lines, the clean-install `npm ls` output.
- Commits pushed. Owner steps in one list. Found, not fixed (the mirror repo still at 0.1.1, and anything else seen).
