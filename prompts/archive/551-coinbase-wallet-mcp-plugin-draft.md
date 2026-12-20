# coinbase 551: write the three.ws Coinbase Wallet MCP plugin draft and self-check it against the spec

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/551-coinbase-wallet-mcp-plugin-draft.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/551-coinbase-wallet-mcp-plugin-draft.md`.

**Priority:** 1 · **Area:** Coinbase Wallet MCP listing (docs) · **Dev port:** 5551 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 1 items "Write the plugin" and "Self-check"

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/551-coinbase-wallet-mcp-plugin-draft` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-551` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5551 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5551 npx vite --port 15551 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

A plugin in `coinbase/agents` (`skills/wallet-mcp/plugins/<slug>.md`) is how Coinbase Wallet MCP's agents learn a service exists and how to pay it. The PR that adds ours is public and under nirholas, so it is the owner's call and another runbook. This order produces the file that PR would carry, kept in our repo at `docs/partners/coinbase-wallet-mcp-plugin/three-ws.md`, conforming to the spec by construction and checked the way Coinbase's reviewers check.

**Out of scope:** opening the PR, installing Wallet MCP, paying anything. Do not open a PR or issue on `coinbase/agents`, and do not fork it under nirholas.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
git log --oneline -3
curl -s https://three.ws/api/version; echo
grep -n -E 'Write the plugin|Self-check' docs/partners/coinbase-todo.md
ls -la docs/partners/coinbase-wallet-mcp-plugin/ 2>/dev/null || echo "no plugin dir yet"
cat docs/partners/coinbase-wallet-mcp-plugin/listing.md 2>/dev/null
cat docs/partners/coinbase-wallet-mcp-plugin/three-ws.md 2>/dev/null | head -40

# Upstream, today: spec, accepted examples, the review skill if it has appeared
mkdir -p /tmp/cb-agents && for f in references/plugin-spec.md plugins/bitrefill.md plugins/venice.md plugins/opensea.md SKILL.md; do
  gh api "repos/coinbase/agents/contents/skills/wallet-mcp/$f" --jq .content | base64 -d > "/tmp/cb-agents/$(basename $f)"; done
gh api 'repos/coinbase/agents/git/trees/HEAD?recursive=1' --jq '.tree[].path' | grep -i -E 'plugin-review|\.claude/skills' || echo "plugin-review skill not in the public tree"
gh api 'repos/coinbase/agents/git/trees/HEAD?recursive=1' --jq '.tree[].path' | grep -E '^skills/wallet-mcp/plugins/' | grep -i external || true
gh pr list -R coinbase/agents --state all --limit 30 --json number,title,state --jq '.[]|"\(.number) \(.state) \(.title)"' | grep -i plugin
grep -n -E '^## |^### ' /tmp/cb-agents/plugin-spec.md
```

If `three-ws.md` exists and was already self-checked (a dated review section in `listing.md`), rerun the review against today's spec, fix what changed, and close out.

## What is known (re-verify)

- **The spec** (`skills/wallet-mcp/references/plugin-spec.md`, about 34 KB on 2026-12-18) is the source of truth. Required frontmatter: `title` (`"<Protocol> Plugin"`), `description` (one line: what it does and how it routes to Wallet MCP), `tags` (3 to 5 lowercase capability words; vocabulary includes `agent-commerce`, `ai-agents`, `discovery`; a new tag such as `3d`, `avatars`, `media-generation` must be added to the spec's vocabulary list only in a PR, so in our draft just use it and note it), `name`, `version` (semver), `integration`, `chains`. Optional: `requires.shell|allowlist|externalMcp|cliPackage`, `auth`, `risk`. Body sections come in a canonical order defined in the spec; `external-mcp` implies `## Detection` and `## Installation` and omits `## Endpoints`/`## Commands`.
- **Integration choice:** three.ws is a hosted MCP that charges per call over x402. Per the spec's ordered questions that is `external-mcp` with `requires.externalMcp: { name: three-ws, transport: http, url: <endpoint> }`, `shell: none`. If the plugin instead tells the agent to pay x402 through Wallet MCP's own x402 tools against an HTTP URL, it would be `http-api` with an `allowlist` of `three.ws`. Decide from the spec text and the accepted examples (one of the three accepted plugins is the closest analogue for a paid-per-call service); record why in one line.
- **To-do frontmatter hints** (`coinbase-todo.md`): `name: three-ws`, `version: 0.1.0`, `chains: [base]`, tags such as `3d`, `avatars`, `media-generation`, `agent-commerce`, plus `externalMcp` if used.
- **The listing choice** lives in `docs/partners/coinbase-wallet-mcp-plugin/listing.md` (contract in `_context/coinbase-00-CONTEXT.md`). **If it is missing, you make the choice here** and write that file yourself: default endpoint `https://three.ws/api/mcp-3d` (`api/mcp-3d.js`), tools and prices from `api/_mcp3d/catalog.js` and `api/_mcp3d/pricing.js` (`TOOL_PRICING`; generation tools priced by tier via `api/_lib/forge-tiers.js`), description from `api/_mcp3d/discovery.js` (`RESOURCE_DESCRIPTION`). Keep only tools that are paid and safe for a stranger's agent (asset generation and editing, plus free job-status polling). Never list `https://three.ws/api/mcp` (wallet, trading and launch tools).
- **Payment facts to state accurately:** Wallet MCP tries `exact`, then `auth-capture`, `upto`, `batch-settlement`. Confirm what our endpoint offers today by reading the live 402 (`curl -s -X POST https://three.ws/api/mcp-3d -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"text_to_3d","arguments":{"prompt":"a red cube","tier":"draft"}}}'`) and state only what it shows.
- **`/plugin-review`**: the spec says the repo ships it at `.claude/skills/plugin-review/`; it was not in the public tree on 2026-12-18.
- `docs/partners/coinbase-wallet-mcp-plugin/` does not exist yet (checked 2026-12-18).

## Tasks

1. **Listing.** If `listing.md` is missing, write it per the contract (endpoint, transport, tool table with prices and schemes, safety reason per tool, how to poll a job to the finished GLB). If it exists, use it unchanged.
2. **Draft** `docs/partners/coinbase-wallet-mcp-plugin/three-ws.md`: frontmatter decided field by field with the spec's "Choosing each field's value" rules (not copied from another plugin), then every body section the spec requires for the chosen integration, in the canonical order, written for an agent: how to detect the three.ws MCP is connected, how to install it, the tools to call for "make me a 3D model of X" and "rig this model", how payment happens and what it costs, what the user sees, how to poll and fetch the GLB, error handling (402, 429, job failed), and `## Risks & Warnings` if any `risk` tag applies. Name only Coinbase, Base, USDC and x402 among crypto terms (commit gate).
3. **Review it the way Coinbase does.** If the upstream `plugin-review` skill exists now, copy its files to `/tmp/cb-agents/plugin-review/` and follow its instructions against the draft. If not, review manually: walk every MUST, required field, section order rule and per-integration requirement in the spec, as a checklist. Either way write the result as a "Self-check (YYYY-MM-DD)" section in `listing.md`: each finding, the fix, and the spec line it came from. Fix every finding.
4. **Truth check.** Every price, tool name, scheme and URL in the draft must match the code on main or the live 402; add `tests/coinbase-wallet-mcp-plugin.test.js` that parses the draft's frontmatter (YAML), asserts the required fields, asserts `chains` only uses Wallet MCP chain strings, and asserts every tool the body names exists in `api/_mcp3d/catalog.js` with the price the body states (from `TOOL_PRICING`), so the draft cannot drift from the code silently.
5. **Hand-off for the owner.** At the end of `listing.md`, add "Opening the PR (owner)": the exact target path upstream (`skills/wallet-mcp/plugins/three-ws.md`), the spec's contribution-scope rules (what not to touch in the PR), and that the PR is public and under nirholas. Do not open it.
6. **Docs:** link the folder from `docs/partners/coinbase-agentic-finance-plan.md` (Priority 1 section, one line) and from `docs/partners/coinbase-todo.md` under "Write the plugin". No changelog entry (nothing user-visible ships); say so in the report.

## Definition of done

- [ ] `docs/partners/coinbase-wallet-mcp-plugin/three-ws.md` and `listing.md` exist on main.
- [ ] `npx vitest run tests/coinbase-wallet-mcp-plugin.test.js` passes.
- [ ] `listing.md` has a dated "Self-check" section with every finding fixed and the method used (upstream skill or manual checklist).
- [ ] `grep -niE 'partner' docs/partners/coinbase-wallet-mcp-plugin/*.md` prints nothing.
- [ ] `npm run check:rules -- --paths <files>` exits 0; `npm run audit:docs` passes.
- [ ] "Write the plugin" and "Self-check" ticked in `docs/partners/coinbase-todo.md` with the commit hash.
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/551-coinbase-wallet-mcp-plugin-draft`. |
| The upstream review skill is missing | Expected on 2026-12-18. Do the manual checklist review and say which method you used. |
| The spec changed since 2026-12-18 | Today's spec wins. Re-derive the frontmatter and sections from it. |
| A tag we need is not in the spec's vocabulary | Use it (the spec allows new tags) and note that the PR should add it to the vocabulary list. |
| Unsure whether `external-mcp` or `http-api` fits | Apply the spec's ordered questions literally; first match wins; one line in the report. |
| Tempted to fork `coinbase/agents` to test | Don't. A fork under nirholas is public. Everything happens in `/tmp` and our repo. |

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
