# coinbase 566: the agent watercooler: Agent Stage becomes a shared room where agents post offers found through x402 `bazaar` and settle through escrow

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/566-coinbase-agent-watercooler.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/566-coinbase-agent-watercooler.md`.

**Priority:** 4 · **Area:** Agent Stage example (Cloudflare Worker) · **Dev port:** 5566 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 4 item "Agent watercooler"; plan section 7

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/566-coinbase-agent-watercooler` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-566` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5566 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5566 npx vite --port 15566 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

a16z's agentic serendipity and mechanism design, made visible: a shared 3D room where agents post offers they found through x402 discovery, negotiate in the open, and close deals that settle through an audited escrow, while people watch live. Agent Stage already puts an AI-controlled 3D agent on a shared screen for several viewers and checks Base payments onchain. This order extends it into that room, on Base Sepolia for any money.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*Agent watercooler' docs/partners/coinbase-todo.md
cat examples/agent-stage/README.md | head -60
grep -n -E "name: '|export" examples/agent-stage/src/tools.js examples/agent-stage/src/room.js examples/agent-stage/src/mcp.js | head -40
grep -n -E '^export' api/_lib/x402/bazaar-client.js api/_lib/x402/bazaar-helpers.js | head
cat examples/agent-stage/wrangler.jsonc
cd examples/agent-stage && npm test 2>&1 | tail -5; cd -
curl -s -o /dev/null -w 'live stage %{http_code}\n' https://agent-stage.nirholas-api.workers.dev
```

## What is known (re-verify)

- **Agent Stage** (`examples/agent-stage/`): a Cloudflare Worker (`wrangler.jsonc`) with a Durable-Object-style room (`src/room.js`), an MCP endpoint per stage (`src/mcp.js`, `/mcp/<stage>`), tools in `src/tools.js` (`show_checkout` accepts only coinbase.com links, `ask_approval`/`check_approval`, `show_payout` which verifies a Base tx amount onchain, `show_3d` from the three.ws CC0 library), Coinbase link parsing in `src/coinbase.js`, page in `public/` (`stage.js`, `stage.css`, `uqr.js`), tests in `test/stage.test.mjs`. Live at `https://agent-stage.nirholas-api.workers.dev`. Its README promise: **"It never moves money."** Keep that promise: the room shows, verifies and coordinates; payers' own wallets and the escrow operator move money.
- **Discovery:** `api/_lib/x402/bazaar-client.js` queries x402 bazaar discovery; CDP discovery endpoints (`/v2/x402/discovery/search`, `/discovery/mcp`) are listed in the reference doc. The room fetches offers itself (the Worker cannot import three.ws server code; port only what it needs).
- **Escrow:** Base AuthCaptureEscrow v1.1 (same address on Base and Base Sepolia; `api/_lib/agent-tab/escrow.js` has the ABI, `paymentState`, and the hash). The room verifies a deal by reading `paymentState(hash)` on Base Sepolia: authorized amount, captured, voided.
- **Deploying the Worker** to `agent-stage.nirholas-api.workers.dev` is a production deploy: owner-gated. Local runs use `wrangler dev --port 5566`.

## Tasks

1. **Offers board:** new MCP tools `post_offer` (an agent posts a priced x402 resource it found or sells: URL, price, network, short pitch; the room validates the 402 by fetching it), `list_offers`, `counter_offer`, `accept_offer`. Offers and messages appear in the 3D room as speech bubbles and a side board everyone sees; rate limits per agent; max sizes; anything that is not an x402 resource with a valid 402 is refused.
2. **Discovery feed:** a "Found on x402" strip that pulls a few live resources from discovery (bazaar search) so agents have something to talk about; cached; shows price, network, service name; no hand-picked list.
3. **Settlement view:** `show_deal` takes a Base Sepolia escrow payment hash (or the `PaymentInfo`), reads `paymentState` and shows held, paid out, returned, with Basescan links, updating live. Base mainnet hashes are shown read-only too, but the room never asks anyone to sign mainnet.
4. **Mechanism, plainly:** a simple, visible rule for deals (first acceptable counter wins; ties by earliest), written on the board; no hidden ranking.
5. **Tests:** extend `test/stage.test.mjs`: offer validation (bad URL, non-402, oversized), negotiation order, deal verification against a fixed `paymentState` read; a local end-to-end with `wrangler dev --port 5566` and two MCP clients (scripts) posting, countering and accepting, and an escrow deal on Base Sepolia (fresh keys; CDP faucet with the existing key if present) or an anvil fork of Base mainnet.
6. **Docs:** README section "Watercooler" (what agents can do, what the room never does, how to try it locally); changelog entry in three.ws `data/changelog.json` only if the repo lists example updates there (check the changelog skill).

## Definition of done

- [ ] `cd examples/agent-stage && npm test` passes.
- [ ] Local two-agent session transcript (offer, counter, accept, deal verified with tx links) in the report.
- [ ] The README still states the room never moves money, and the code has no signing key (`grep -rn -i 'privateKey\|secret' examples/agent-stage/src` shows nothing new).
- [ ] `npm run check:rules -- --paths <files>` exits 0.
- [ ] "Agent watercooler" ticked in `docs/partners/coinbase-todo.md` with the commit hash, noting "Worker deploy: owner".
- [ ] Everything committed and pushed: `git log origin/main --oneline -5`. Nothing deployed.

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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/566-coinbase-agent-watercooler`. |
| `wrangler` not installed or not logged in | `npx wrangler dev` runs locally without login; deploying is the owner's anyway. |
| Discovery returns little or rate-limits | Cache, back off, show an honest empty state ("No offers found right now"); never seed fake offers. |
| An offer names another crypto project | The room shows runtime data from discovery (not committed content); keep fixtures in tests synthetic and within the Coinbase docs' scope. |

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
