# coinbase 564: credits that refill themselves with a Coinbase mandate (built key-ready, off until Mandates access)

**Status (2026-12-20):** built and off behind 503 mandates_not_configured (9d0e0f6b15, 7592a9490d, fa4178d2e7); waits on Coinbase granting Mandates access, then the owner's CDP key and migration.

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/564-coinbase-credits-auto-refill-mandates.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/564-coinbase-credits-auto-refill-mandates.md`.

**Priority:** 4 · **Area:** Credits, Coinbase payments · **Dev port:** 5564 · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 4 item "Credits that refill themselves"; plan section 8

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/564-coinbase-credits-auto-refill-mandates` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-564` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5564 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5564 npx vite --port 15564 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

A person approves once (for example up to $20 a charge and $100 a month) and never sees "insufficient credits" mid-conversation again: when their balance runs low, three.ws charges the mandate and tops them up. CDP Mandates (`/v2/mandates`) do exactly this, but they exist only in the cdp-sdk's generated client, with no wrapper or docs, and access may be allow-listed. This order builds the whole feature against that client, so the only remaining steps are the owner's account, key and Coinbase granting access.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*Credits that refill themselves' docs/partners/coinbase-todo.md
grep -n '"@coinbase/cdp-sdk"' package.json
ls node_modules/@coinbase/cdp-sdk/ 2>/dev/null | head
find node_modules/@coinbase/cdp-sdk -path '*mandate*' 2>/dev/null | head -20
find node_modules/@coinbase/cdp-sdk -name 'openapi*.y*ml' 2>/dev/null | head -2
grep -n -E '^export' api/_lib/credit-coinbase.js api/_lib/credits.js | head -30
grep -rn -i 'mandate\|auto.?refill\|autorefill' api src --include=*.js -l | head
grep -n -A6 'What Coinbase offers that this does not use' docs/coinbase-business.md
```

If `node_modules` is absent, run `npm ci --cache /tmp/npm-cache` in a `/tmp` clone first.

## What is known (re-verify)

- **Mandates** (`docs/partners/coinbase-open-source-reference.md`, "coinbase/cdp-sdk"): `/v2/mandates`, about 11 operations, policy fields `maxPerAuthorization`, `maxPerPeriod`, `minSetupBalance`; the customer approves on a hosted page or by wallet signature; a mandate can authorize a Payment Session (`/v2/payment-sessions`: authorize, capture, void, refund) without the payer present. Only in `openapi-client/generated/mandates`. Access may be allow-listed per account ([I]).
- **Coinbase docs** (`docs/coinbase-business.md`, "What Coinbase offers that this does not use"): recurring charges and automatic top-ups are part of **Payment Acceptance** (about a month's review, `coinbase.payments@coinbase.com`), not Coinbase Business; wallets on Solana can approve one.
- **Credits today:** `api/_lib/credits.js` (`getCreditAccount`, holds from `20261217100000_credit_holds.sql`), Coinbase top-ups in `api/_lib/credit-coinbase.js` (credits land only after we read the checkout from Coinbase ourselves, once per payment; refunds handled from the webhook `api/webhooks/coinbase.js`), page `src/credits.js` + `pages/credits.html`, route `api/credits/coinbase.js`, tests `tests/credit-coinbase.test.js`. Follow the same safety rules: the server reads Coinbase's state before crediting; each charge credits once.
- **Where "balance runs low" is known:** `openAiCharge` in `api/_lib/ai-billing.js` raises `insufficient_credits` (402) and the credits ledger knows every debit. A refill triggers when the balance after a debit falls under the person's threshold, and also from a periodic sweep.
- **No sandbox certainty:** whether Mandates work in the CDP sandbox is unknown; Step 0 reads the generated client and the OpenAPI spec for a sandbox host.

## Tasks

1. **Client** `api/_lib/coinbase-mandates.js`: thin typed wrapper over the generated mandates and payment-sessions client (create mandate setup, read status, authorize and capture a charge under a mandate, cancel), authenticated with the CDP key helpers the repo already uses; returns `null` config when keys or `COINBASE_MANDATES_ENABLED` are missing so routes answer `503 mandates_not_configured`.
2. **Storage:** `api/_lib/migrations/20261218150000_credit_autorefill.sql`: per user the mandate id, status, threshold, refill amount, per-charge and monthly caps, and a charges table (idempotency key, payment session id, amount, status, credited ledger id).
3. **Routes:** `GET/POST/DELETE /api/credits/autorefill` (set up: returns the hosted approval URL or the typed data for wallet approval; status; cancel). Rate-limited like `api/credits/coinbase.js`.
4. **Refill engine:** after a debit pushes a balance below threshold, enqueue a refill; a cron `api/cron/credit-autorefill.js` processes the queue and sweeps low balances: authorize and capture under the mandate, then credit only after reading the captured session back from Coinbase (exactly once per session id). Respect the caps; stop and notify the person on any decline; never retry a decline in a loop.
5. **UI on /credits:** "Refill automatically" card: threshold, amount, monthly cap, approve, status, cancel, history; hidden when the option is off (like the Coinbase top-up option).
6. **Tests:** with the Coinbase HTTP layer stubbed at the fetch boundary in tests only (product code makes real calls): set up, threshold trigger, cap enforcement, decline handling, exactly-once crediting under retries and concurrent debits, cancel. If the sandbox supports mandates and a sandbox key is present, run one real sandbox refill and record it.
7. **Docs:** `docs/coinbase-business.md` gains "Automatic refills" (what the person approves, caps, how to cancel, that it is off until Coinbase grants Mandates access and Payment Acceptance where required) and moves the row out of "does not use"; `docs/ai-charges.md` one line; changelog entry marked off until configured.

## Definition of done

- [ ] `npx vitest run tests/credit-autorefill.test.js` passes; `tests/credit-coinbase.test.js` still passes.
- [ ] Routes answer `503 mandates_not_configured` without config on `PORT=5564 node server/index.mjs`; the card is hidden in that state and shown with config in a local run at `http://localhost:15564`.
- [ ] Migration applies twice cleanly on a non-production database.
- [ ] Docs and changelog updated; `npm run audit:docs` and `npm run check:rules -- --paths <files>` pass.
- [ ] Item annotated in `docs/partners/coinbase-todo.md`: "built key-ready <hash>; owner: Coinbase Business account + CDP key; Coinbase: Mandates access" (tick only if a real sandbox refill ran).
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/564-coinbase-credits-auto-refill-mandates`. |
| The generated client's shape is unclear | Read the OpenAPI operations for `/v2/mandates` and `/v2/payment-sessions` in the installed SDK; type against them; note the SDK version in the module header. |
| No sandbox or no access | Expected. Ship key-ready with stubbed-boundary tests; owner list carries account, key and the access ask. |
| Concurrency doubts on crediting | Use the same exactly-once pattern as `credit-coinbase.js` (unique key on the external id) and test it with parallel calls. |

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
