# coinbase 550: choose the three.ws MCP endpoint for Coinbase Wallet MCP and make it discoverable, validated and payable with `exact` on Base

**Status (2026-12-20):** production validates but is not indexed yet; after the owner deploys, rerun `npm run x402:cdp-validate` and `node scripts/verify-x402-discovery.mjs`, then tick "Validate". Built in 750d8f95e8, afef4912cd.

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/550-coinbase-wallet-mcp-discoverable-endpoint.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/550-coinbase-wallet-mcp-discoverable-endpoint.md`.

**Priority:** 1 · **Area:** x402 discovery, MCP · **Dev port:** 5550 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 1 items "Read the spec", "Pick what we list", "Make the endpoints discoverable", "Validate", "Check the payment scheme"

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/550-coinbase-wallet-mcp-discoverable-endpoint` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-550` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5550 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5550 npx vite --port 15550 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

Coinbase Wallet MCP pays x402 endpoints for every agent that uses it (Claude, ChatGPT, Codex, Cursor), trying schemes in the order `exact`, `auth-capture`, `upto`, `batch-settlement`. A third-party plugin file in `coinbase/agents` points those agents at us. Before that file is worth writing, the endpoint it names must describe each paid tool to x402 discovery (the `bazaar` extension with MCP input schemas), pass CDP's own readiness check, and accept `exact` on Base. This order does those things and records the choice where the plugin-draft order looks for it.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
git log --oneline -3
curl -s https://three.ws/api/version; echo
grep -n -E 'Read the spec|Pick what we list|Make the endpoints discoverable|\*\*Validate|Check the payment scheme' docs/partners/coinbase-todo.md
ls -la docs/partners/coinbase-wallet-mcp-plugin/ 2>/dev/null || echo "no plugin dir yet"
cat docs/partners/coinbase-wallet-mcp-plugin/listing.md 2>/dev/null | head -60

# The spec and three accepted plugins, as they are today
mkdir -p /tmp/cb-agents && for f in references/plugin-spec.md plugins/bitrefill.md plugins/venice.md plugins/opensea.md SKILL.md; do
  gh api "repos/coinbase/agents/contents/skills/wallet-mcp/$f" --jq .content | base64 -d > "/tmp/cb-agents/$(basename $f)"; done
wc -l /tmp/cb-agents/*
grep -n -i -E 'exact|auth-capture|upto|batch-settlement' /tmp/cb-agents/SKILL.md | head -20

# What the live 3D Studio endpoint advertises to an unpaid x402 caller
curl -s -o /tmp/mcp3d-402.json -w '%{http_code}\n' -X POST https://three.ws/api/mcp-3d \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"text_to_3d","arguments":{"prompt":"a red cube","tier":"draft"}}}'
node -e "const j=JSON.parse(require('fs').readFileSync('/tmp/mcp3d-402.json','utf8'));console.log(JSON.stringify({accepts:(j.accepts||[]).map(a=>[a.scheme,a.network,a.amount,a.asset]),extensions:Object.keys(j.extensions||{}),bazaar:j.extensions?.bazaar?.info?.input},null,1))"
node scripts/verify-x402-discovery.mjs --json > /tmp/verify-discovery.json; node -e "const r=require('/tmp/verify-discovery.json');console.log(JSON.stringify(r,null,1).slice(0,3000))"
```

If `listing.md` already names an endpoint, keep that choice (another session made it) unless Step 0 shows it is unsafe or unpaid, and say so in the report. If the to-do boxes for these items are ticked and the live 402 already carries per-tool MCP schemas with a passing CDP validate, record the evidence, tick what is missing, and close out.

## What is known (re-verify)

- **Spec** (`coinbase/agents` `skills/wallet-mcp/references/plugin-spec.md`): one Markdown file per plugin, YAML frontmatter (`title`, `description`, `tags`, `name`, `version`, `integration`, `chains`, optional `requires.shell|allowlist|externalMcp|cliPackage`, `auth`, `risk`), body sections in a fixed order. A hosted MCP is `integration: external-mcp` with `requires.externalMcp: { name, transport: http, url }`; that type implies `## Detection` and `## Installation` and omits `## Endpoints`. Wallet MCP chain strings include `base` and `base-sepolia`.
- **Candidates on main:**
  - `https://three.ws/api/mcp-3d` (`api/mcp-3d.js`): the 3D Studio MCP. Tools in `api/_mcp3d/catalog.js` (each with an `inputSchema` compiled by ajv), prices in `api/_mcp3d/pricing.js` (`TOOL_PRICING`; `text_to_3d` and `image_to_3d` priced by tier from `api/_lib/forge-tiers.js`, `auto_rig_model` $0.05, read-only tools free). Discovery metadata in `api/_mcp3d/discovery.js` (`RESOURCE_DESCRIPTION`, `STUDIO_CHALLENGE`, an endpoint-level `bazaar` entry describing a JSON-RPC `tools/call`). **This is the default choice**: it only makes and edits 3D assets, so a stranger's agent cannot move money or touch anyone's account through it.
  - `https://three.ws/api/mcp` (`api/mcp.js`, priced by `x402AmountForTool` in `api/_lib/pump-pricing.js`; quoted 0.001 USDC on Base and Solana on 2026-12-16). It carries wallet, trading and launch tools: not safe for strangers' agents as a whole, and listing it would name other crypto projects. Do not list it.
- **Discovery helpers:** `api/_lib/x402/bazaar-helpers.js` exports `declareMcpDiscovery({ ..., inputSchema })` (throws without a schema), `declareHttpDiscovery`, `withService`, `normalizeBazaarEntry`. `api/_lib/x402-spec.js` builds the v2 402 body (`paymentRequirements` emits `scheme: 'exact'`, `NETWORK_BASE_MAINNET = 'eip155:8453'`) and reads `CDP_API_KEY_ID` / `CDP_API_KEY_SECRET` (`createCdpAuthHeaders`).
- **Local checker:** `scripts/verify-x402-discovery.mjs` mirrors CDP's strict bazaar validation (info must validate against its own schema, required 402 fields, listing quality) but does **not** call CDP. `scripts/x402-register-directories.mjs` already references `api.cdp.coinbase.com/platform/v2/x402/`.
- **CDP validate:** `/v2/x402/validate` checks whether a resource is ready for discovery (`docs/partners/coinbase-open-source-reference.md`, cdp-sdk section). Find the exact operation (method, path, body) in `node_modules/@coinbase/cdp-sdk` (`openapi.yaml` or the generated client) before calling it. It is a read-only check: allowed without asking.
- **Upstream `/plugin-review`** is not in the public tree as of 2026-12-18; the plugin-draft order handles that. Not your concern here.
- `docs/partners/coinbase-wallet-mcp-plugin/` does not exist yet (checked 2026-12-18).

## Tasks

1. **Read** the spec and the three accepted plugins from Step 0. Write down, for the listing file, the facts the plugin draft will need: integration type, chain string, and what an `external-mcp` plugin must say about payment.
2. **Choose the endpoint and tools.** Enumerate every tool on `/api/mcp-3d` with its price (`TOOL_PRICING`) and scope. Keep tools that are paid over x402 and safe for strangers (generate, edit, rig, render assets); drop anything that reaches a user account, a wallet, or a third-party crypto surface. Free read-only tools a paying agent needs (status polling such as `generation_status`) stay listed as free.
3. **Write the choice file** `docs/partners/coinbase-wallet-mcp-plugin/listing.md` per the contract in `_context/coinbase-00-CONTEXT.md`: endpoint URL and transport, a table (tool, one line, price in USDC with tier prices for the two generation tools, schemes accepted on Base, why it is safe), how an agent polls a job to the finished GLB, the validate results with the date, and the exact rerun commands. Under "Pick what we list" in `docs/partners/coinbase-todo.md`, add one indented line pointing to it with the tool count and price range (the to-do asks for the list and prices there).
4. **Per-tool MCP discovery.** Make the 402 that `/api/mcp-3d` returns for a `tools/call` of each listed tool carry a v2 `bazaar` MCP entry built with `declareMcpDiscovery`, whose `inputSchema` is the tool's own schema from `api/_mcp3d/catalog.js` (single source, never a hand-copied schema), plus `serviceName`, tags and icon via `withService`. Keep the endpoint-level entry on the GET challenge. Check the MCP entry shape against `@x402/extensions` (read its bazaar types in `node_modules/@x402/extensions`) and against what `scripts/verify-x402-discovery.mjs` enforces; extend that script if it does not yet check MCP entries.
5. **Payment scheme on Base.** Confirm each listed tool's 402 offers `exact` on `eip155:8453` with the Base USDC asset and the EIP-3009 `extra` (name, version), alongside the existing Solana accept in its current position. If `exact` on Base is missing for any listed tool, add it through the existing builders, never by hand-rolling. Record whether the installed `@x402/evm` ships a server-side `auth-capture` scheme our facilitator path can verify and settle; add it only if that is true and fully tested, otherwise note "not offered" with the reason in `listing.md`.
6. **CDP validate script.** Add `scripts/cdp-x402-validate.mjs` (npm script `x402:cdp-validate`) that signs a CDP request with the existing key helpers and calls the validate operation for each listed resource, printing pass/fail and every finding. Run it against production now (the baseline: production does not have your change until the owner deploys) and fix every finding that your code can fix. Record both runs in `listing.md`.
7. **Local proof.** Start the API locally with `PORT=5550 node server/index.mjs`, then `node scripts/verify-x402-discovery.mjs --base=http://localhost:5550` must report the listed tools with no errors.
8. **Tests:** `tests/mcp3d-wallet-mcp-discovery.test.js`: for every listed tool, the 402 carries a bazaar MCP entry whose schema deep-equals the catalog schema and validates its own `info`; a Base `exact` accept with the Base USDC asset is present; the Solana accept is still present and in its original order; an unlisted or free tool does not get a priced entry.
9. **Docs:** the 3D Studio MCP doc (find it with `grep -rln "mcp-3d" docs | head`) gains a short "Discovery and Coinbase Wallet MCP" note; `data/changelog.json` entry (developer-facing); `npm run audit:docs`.

## Definition of done

- [ ] `docs/partners/coinbase-wallet-mcp-plugin/listing.md` exists with endpoint, tools, prices, schemes, safety reasons, and dated validate results.
- [ ] `npx vitest run tests/mcp3d-wallet-mcp-discovery.test.js` passes; `npm run test:mcp-surface` still passes.
- [ ] `node scripts/verify-x402-discovery.mjs --base=http://localhost:5550` reports every listed tool with zero errors (output in the report).
- [ ] `npm run x402:cdp-validate` ran against production; output recorded in `listing.md` (or, with no CDP key in this environment, the exact command is recorded for the owner and the local checker passed).
- [ ] `npm run check:rules -- --paths <files>` exits 0; `npm run audit:docs` passes; changelog entry added.
- [ ] To-do boxes for the five items ticked in `docs/partners/coinbase-todo.md` with the commit hash (Validate stays unticked if CDP has only seen production without your change; say so in a dated status line).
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/550-coinbase-wallet-mcp-discoverable-endpoint`. |
| CDP validate answers 401 or 403 | Check the key with the same helper `x402-spec.js` uses; if it still fails, record the response, keep the local checker green, and put "rerun `npm run x402:cdp-validate` with a working CDP key" in the owner list. |
| CDP validate only sees production, which lacks this change | Expected. Record the baseline, finish everything else, and add "after deploy, rerun `npm run x402:cdp-validate`" to the owner list. |
| A listed tool reaches Forge | Change only discovery metadata and the 402 envelope. Never touch lane definitions or order in `api/_lib/forge-tiers.js` (protected lanes). |
| The MCP bazaar shape in `@x402/extensions` differs from what this order describes | The installed package wins; follow its types and note the difference in `listing.md`. |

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
