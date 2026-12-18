# Owner runbook: publish `@three-ws/vscode-x402` to npm and the VS Code Marketplace

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/awaiting-owner/989-owner-publish-vscode-x402-npm-and-marketplace.md"). **Pasting this file is the owner's approval for exactly the action named in its title, and nothing else:** `npm publish` of `packages/vscode-x402` at the version on `main`, and one Marketplace publish of the same version to the extension listing that already exists. It is self-contained, depends on no other order, and is safe to run alone, in any order and in parallel with every other order. Its path in the repo is `prompts/awaiting-owner/989-owner-publish-vscode-x402-npm-and-marketplace.md`.

**Priority:** P3. **Area:** packages / editor extension. **Written:** 2026-12-18. **Source:** `docs/ops/x402-sdk-upgrade-2026-12.md`, To do, Releases: "Publish `@three-ws/vscode-x402` 0.2.3 (npm 0.2.2) to npm and the VS Code Marketplace (publisher `three-ws`)".

## Operating clause (binding)

- Read `CLAUDE.md` at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- **Approval scope:** npm publish of `@three-ws/vscode-x402` at main's version; one Marketplace publish of that version to the existing listing. It does NOT approve creating a Marketplace publisher, creating a second listing under another publisher id, Open VSX, or any payment from the extension.
- Finish 100% in this session. Never end with a question or a plan you did not execute. One task; bugs outside it go under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18). `git pull --rebase`, then `git push threews main` (`origin` in a fresh clone). Never force-push, never a PR or a branch.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Stage explicit paths only. Never stash, reset or revert files you did not change.
- Never write the em-dash or en-dash characters. Never print or commit an npm token or a Marketplace personal access token.
- Disk: `/home` is usually full. Work in `/tmp/tws-989`, `--cache /tmp/npm-cache` on every npm call.
- A commit that names a crypto project other than $THREE is a stop-and-ask. Never call Coinbase or xAI a "partner".

## Step 0: re-derive the current state

```bash
df -h /home /tmp
git clone --filter=blob:none https://github.com/nirholas/three.ws /tmp/tws-989 2>/dev/null || git -C /tmp/tws-989 pull --rebase
cd /tmp/tws-989/packages/vscode-x402
node -p "const p=require('./package.json'); [p.name,p.version,p.publisher,p.engines.vscode].join(' ')"
npm view @three-ws/vscode-x402 version --cache /tmp/npm-cache
q() { curl -s -X POST 'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery' -H 'Content-Type: application/json' -H 'Accept: application/json;api-version=7.2-preview.1' -d "{\"filters\":[{\"criteria\":[{\"filterType\":7,\"value\":\"$1\"}]}],\"flags\":17}" | python3 -c 'import json,sys; ex=json.load(sys.stdin)["results"][0]["extensions"]; print([(e["publisher"]["publisherName"], e["extensionName"], [v["version"] for v in e["versions"]][:4], e["lastUpdated"]) for e in ex] or "none")'; }
q threews.vscode-x402; q three-ws.vscode-x402
npm whoami --cache /tmp/npm-cache || echo "npm: not logged in"
ls -l ~/.config/*/ 2>/dev/null | grep -i -E 'vsce|marketplace' || echo "no Marketplace token file found"
```

Skip npm if main's version is already there; skip the Marketplace if the listing already shows that version.

## What is known (re-verify)

Measured 2026-12-18:

- `packages/vscode-x402/package.json`: name `@three-ws/vscode-x402`, version 0.2.3, `"publisher": "three-ws"`, `engines.vscode` `^1.85.0`, `@x402/core`, `@x402/fetch`, `@x402/svm` `^2.34.0` (commit `6ad4648`, 22/22 tests). It has its own `package-lock.json`. Scripts: `build` (`node build.mjs`), `test` (`node --test "test/*.test.mjs"`), `vscode:prepublish` and `prepublishOnly` (`node build.mjs --production`). `.vscodeignore` excludes `src/**`, `test/**`, `node_modules/**`, maps and `build.mjs`.
- npm latest is 0.2.2, maintainer `three-ws`.
- **The Marketplace listing is `threews.vscode-x402`** (publisher id `threews`, display name "three.ws"), versions 0.2.1, 0.1.1, 0.1.0, last updated 2026-09-13. A query for `three-ws.vscode-x402` returns nothing, and Open VSX has no `three-ws` namespace. So the source doc's "publisher `three-ws`" is the `package.json` value, not the live publisher id. Publishing with `publisher: three-ws` would need a new publisher (an account step) and would split users across two listings: do not.
- The Marketplace requires an extension `name` without an npm scope. The published listing's name is `vscode-x402`, so its 0.2.1 was packaged from a copy with `name: vscode-x402` and `publisher: threews`. Check with `npx @vscode/vsce ls` whether vsce accepts the scoped name before assuming.
- The library publish path is `scripts/publish-packages.mjs` (key `vscode-x402`, the directory name; `--only vscode-x402`, `--dry-run`). It runs `npm ci` from the package's lockfile before `npm publish --access public`.
- The `displayName` in `package.json` contains an em-dash character, which the repo's house style forbids. Fixing it is outside this order: record it under "Found, not fixed" (it would change the Marketplace title).

## Tasks

1. **Build and test.**
   ```bash
   cd /tmp/tws-989/packages/vscode-x402
   npm ci --no-audit --no-fund --cache /tmp/npm-cache && npm test && node build.mjs --production
   npm pack --dry-run --cache /tmp/npm-cache
   ```
   The pack list must hold `dist/`, `media/`, `README.md`, `CHANGELOG.md`, `LICENSE` and nothing secret. `CHANGELOG.md` must have a 0.2.3 entry (the x402 2.34 bump); if it is missing, add one test-free (docs only), commit by path and push before publishing.
2. **npm.** Confirm `npm whoami` is `three-ws` (if not, use a `three-ws` token from a mode-600 file under `~/.config/` through a temporary userconfig in `/tmp`, or make npm an owner step). Then from the repo root `/tmp/tws-989`: `node scripts/publish-packages.mjs --dry-run --only vscode-x402`, then `node scripts/publish-packages.mjs --only vscode-x402`. An OTP prompt is the owner's 2FA: stop there and report the exact command.
3. **Package the .vsix for the existing listing.** Stage a copy so the repo's npm name stays as it is:
   ```bash
   rm -rf /tmp/vsx-989 && cp -r /tmp/tws-989/packages/vscode-x402 /tmp/vsx-989 && cd /tmp/vsx-989
   npx --yes @vscode/vsce@latest ls >/dev/null 2>&1 && echo "vsce accepts the repo manifest as is"
   node -e "const f='package.json',p=require('./'+f); p.name='vscode-x402'; p.publisher='threews'; require('fs').writeFileSync(f, JSON.stringify(p,null,2)+'\n')"
   npx --yes @vscode/vsce@latest package --out /tmp/vscode-x402-$(node -p "require('./package.json').version").vsix
   unzip -l /tmp/vscode-x402-*.vsix | tail -25
   ```
   The listing's identity is `threews.vscode-x402`; the staged copy must produce exactly that id. If vsce accepted the repo manifest as is and Step 0 showed the live listing under `threews`, still stage: the id has to match the listing.
4. **Marketplace publish.** It needs a Marketplace personal access token for the `threews` publisher (Azure DevOps, scope Marketplace: Manage). If one is stored in a mode-600 file under `~/.config/` or already in `VSCE_PAT`, run `npx @vscode/vsce@latest publish --packagePath /tmp/vscode-x402-<version>.vsix` with it in the environment (never echoed). If none exists, creating it needs a browser sign-in: the .vsix stays at `/tmp/vscode-x402-<version>.vsix` (record its `sha256sum`), and the owner step is either "create the PAT and rerun task 4" or "upload the .vsix at https://marketplace.visualstudio.com/manage/publishers/threews". Do not create a publisher.
5. **Verify.** `npm view @three-ws/vscode-x402 version` equals main's version. Rerun the Step 0 `q threews.vscode-x402` query: the newest version equals main's (the Marketplace can take a few minutes to index; poll with sleeps, up to 15 minutes). Install check when a VS Code CLI is available: `code --install-extension threews.vscode-x402 --force` then `code --list-extensions --show-versions | grep vscode-x402`; otherwise `unzip -p` the .vsix's `extension/package.json` and confirm `version`, `publisher` and `main` point at a file inside `extension/dist/`.
6. **Record it.** Tick the vscode-x402 line in `docs/ops/x402-sdk-upgrade-2026-12.md` (note that the live publisher id is `threews`), append a dated entry to `prompts/finish/_context/x402-sdk-PROGRESS.md`, commit by path, push. If the Marketplace step is left to the owner, add a `**Status (YYYY-MM-DD):**` line under this file's title naming it; otherwise `git mv` this file to `prompts/archive/` in its own commit and push.

## Definition of done

- [ ] `npm test` (22 tests or more) passed on main's code; output in the report.
- [ ] `npm view @three-ws/vscode-x402 version` prints main's version.
- [ ] The Marketplace listing `threews.vscode-x402` shows main's version, or the .vsix path, its sha256 and the owner step are in the report.
- [ ] No new publisher or second listing was created (Step 0 query for `three-ws.vscode-x402` still returns none).
- [ ] Doc tick and progress entry pushed: `git log origin/main --oneline -5`.

## Never blocked

| Blocker | Answer |
| --- | --- |
| vsce refuses the name or the publisher | That is why task 3 stages a copy with `name: vscode-x402`, `publisher: threews`. |
| vsce complains `engines.vscode` and `@types/vscode` disagree | Report it; do not bump `engines` in a publish runbook (it changes who can install). |
| No Marketplace token | Owner step (browser sign-in). Leave the built .vsix and its checksum in the report. |
| npm OTP prompt | Owner 2FA; stop with the exact command. |
| npm E403 version exists | Already published: done. |
| `/home` full | Everything lives under `/tmp`. |
| Push rejected | `git pull --rebase`, push again; never force. |

## Report

- Step 0 output, test output, pack list summary.
- npm result and Marketplace result (or the .vsix path, sha256 and the owner step).
- Commits pushed. Owner steps in one list. Found, not fixed (the em-dash in `displayName`, the `publisher` field that does not match the live id).
