# coinbase 558: the one-page brief for the Coinbase meeting

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/558-coinbase-meeting-one-page-brief.md"). Self-contained; depends on no other order; safe to run alone, in any order and in parallel with every other order. Path: `prompts/incomplete/558-coinbase-meeting-one-page-brief.md`.

**Priority:** 3 · **Area:** Coinbase meeting materials (docs) · **Dev port:** 5558 (only to preview the HTML) · **Written:** 2026-12-18 · **Source:** `docs/partners/coinbase-todo.md`, Priority 3 item "One-page brief"

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first, then [_context/coinbase-00-CONTEXT.md](../finish/_context/coinbase-00-CONTEXT.md). CLAUDE.md overrides both where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to `git push threews HEAD:refs/wip/558-coinbase-meeting-one-page-brief` (a hidden ref, not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/listings, posting to X or any outside channel, messages to Coinbase, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions (gas included), paying an x402 endpoint with real money, creating accounts, destroying data that cannot be regenerated. Base Sepolia, local forks and local validators are fine.
- **Never call Coinbase a "partner"** (or sponsor or supporter) in code, docs, UI or commits.
- **Commit gate:** any commit referencing a crypto project other than $THREE is a stop-and-ask in three.ws. The Coinbase docs already on main (`docs/partners/coinbase-*.md`, `docs/coinbase-business.md`) set the precedent for Coinbase, Base, Base Sepolia, USDC, x402 and the ERC/EIP standards they cite; new mentions stay within that scope. Anything naming another crypto project stays in the working tree and goes in the owner message.
- **Solana first:** this is a Base leg next to the Solana rail. Never re-point, reorder or demote a Solana path. Lead reports and docs with the Solana position where one exists.
- **Fresh keys only:** generate test keys with `generatePrivateKey()`; never anvil or hardhat default accounts (EIP-7702 sweepers on forks of live chains). Keys live in mode-600 files under `~/.config/three-ws/`, never in git.
- Disk: `/home` is usually full. Work in this checkout if it has room; otherwise clone with `git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-558` and pass `--cache /tmp/npm-cache` to npm. Push often: `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. The CDP key already used for x402 may make read-only and testnet calls.
- Public copy promises only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- The xAI key is held on purpose: never list it as a blocker or owner action, never look for one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs). Run `npm run check:rules -- --paths <files you touched>` before each commit.
- Local servers only on this order's ports. Vite alone proxies `/api/*` to production (`DEV_API_PROXY` in `vite.config.js`), so to run your own API code start `PORT=5558 node server/index.mjs` (the production server: vercel.json routes plus `api/**`, see `server/README.md`), and when a page needs Vite too, run `DEV_API_PROXY=http://localhost:5558 npx vite --port 15558 --strictPort`.
- **Close out:** when every Definition-of-done line is verified, tick this order's box(es) in `docs/partners/coinbase-todo.md` with the commit hash, then `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step. Either way append a dated entry to [_context/coinbase-PROGRESS.md](../finish/_context/coinbase-PROGRESS.md) (order, commits, what you measured, what is left); never edit an earlier entry.

## Why

The owner walks into a meeting with Coinbase about agents, payments and stablecoins. One page must say what three.ws is, show three demos that run, and list what we ask for, every claim checkable. Nothing is sent by this order: it writes the page; the owner decides who sees it.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main 2>/dev/null || git pull --rebase origin main
df -h /home /tmp
grep -n -A2 '\*\*One-page brief' docs/partners/coinbase-todo.md
ls docs/partners/ | grep -i -E 'coinbase|brief|one-pager'; ls docs/partners/microsoft/ | head
ls docs/partners/coinbase-meeting-brief.md docs/partners/coinbase/ 2>/dev/null
curl -s -o /dev/null -w 'demo.three.ws %{http_code}\n' https://demo.three.ws
curl -s -o /dev/null -w 'agent-stage %{http_code}\n' https://agent-stage.nirholas-api.workers.dev
curl -s -o /dev/null -w '/agent-tab %{http_code}\n' https://three.ws/agent-tab
curl -s https://three.ws/api/version; echo
npm run partners:proof 2>&1 | tail -40
grep -n -A20 '## What to ask for' docs/partners/coinbase-2026-12.md
grep -n -A25 '## For the meeting' docs/partners/coinbase-agentic-finance-plan.md
```

If the brief exists, re-verify every number and link in it against today's Step 0 output, fix what drifted, and close out.

## What is known (re-verify)

- **Source material:** `docs/partners/coinbase-agentic-finance-plan.md` ("For the meeting": show Agent Tab on Base Sepolia or the fork, the checkout agent that made a real payment on 12-16 at `demo.three.ws`, Agent Stage controlled by any MCP assistant; the asks; never say partner, never claim Base traction we do not have). `docs/partners/coinbase-2026-12.md` (contact record, "What we may say in public": no Coinbase or Base logo and no partnership wording without written permission; "What to ask for"; demos table). `docs/partners/coinbase-open-source-reference.md` (which audited contracts we build on).
- **Demos:** checkout agent `examples/checkout-agent/` (README says it spends real money with default limits $1 per checkout and $5 total; also published as nirholas/checkout-agent); Agent Stage `examples/agent-stage/` (live at `https://agent-stage.nirholas-api.workers.dev`, never moves money itself); Agent Tab (`api/_lib/agent-tab/`, fork-tested 2026-12-18; a Base Sepolia demo page at `/agent-tab` may or may not exist yet: Step 0 tells you). Describe each only as far as Step 0 proves it runs. If `/agent-tab` is not live, say "runs on a Base mainnet fork; Base Sepolia demo in progress", never more.
- **Numbers:** only true, positive, current numbers from `npm run partners:proof` or a command you ran today, each with its date; drop any number you cannot reproduce. Lead with what is true on Solana and Base as measured (CLAUDE.md: Solana first; the contact record notes we already take USDC on Base and on Solana over x402).
- **Format precedent:** `docs/partners/microsoft/one-pager.html` (and its PDF) is an existing one-pager. Match its approach: a print-ready HTML page that fits one A4/Letter page, plus the Markdown source of truth.
- **Asks:** the seven in `coinbase-todo.md` Priority 3 (Mandates access, the curated x402 catalog and bundles, a date for `clearing` on mainnet, whether SpendRouter will be deployed, whether third parties may use the Wallet MCP key sign-in, Payment Acceptance for recurring charges, review of our plugin PR). On the brief they are one line each; the full write-up lives in `coinbase-2026-12.md` "What to ask for" (another order may be expanding it; link to the section, do not duplicate it).

## Tasks

1. **Markdown** `docs/partners/coinbase-meeting-brief.md`: title, date, one paragraph on what three.ws is (3D agents anyone can embed, that pay and get paid), "Three demos" (name, one line, link, what the viewer sees, state as proven today), "What we build on" (the audited Coinbase and Base pieces, by name and link, one line each), "What we ask" (one line each, link to the full section), "Contact" (the owner only; no private messages quoted). Under 450 words.
2. **One-pager** `docs/partners/coinbase/one-pager.html`, print CSS for one page, generated from the same content (a tiny script under `scripts/` that renders the Markdown into the HTML template is fine; hand-maintaining two copies is not). Readable on a phone. No Coinbase or Base logos, no "partner", "partnership", "sponsor" or "supported by". Render it to PDF with the repo's headless browser setup if one exists (`npx playwright` print to PDF) and commit the PDF next to it, like the Microsoft one.
3. **Fact check:** every link returns 200 (`curl -s -o /dev/null -w '%{http_code}'`), every number has its source command and date in an HTML comment or a footnote in the Markdown.
4. **Wire it:** link the brief from `docs/partners/coinbase-agentic-finance-plan.md` ("For the meeting") and `docs/partners/coinbase-2026-12.md` (top links). No changelog entry (internal doc); say so in the report.

## Definition of done

- [ ] `docs/partners/coinbase-meeting-brief.md` (450 words or fewer: `wc -w`) and `docs/partners/coinbase/one-pager.html` exist; the PDF too if the print step works here.
- [ ] Printing the HTML yields one page (check the PDF page count).
- [ ] `grep -n -i -E 'partner(ship)?|sponsor' docs/partners/coinbase-meeting-brief.md docs/partners/coinbase/one-pager.html` prints nothing except the path segment `docs/partners`.
- [ ] Every link checked (output in the report); every number has a dated source.
- [ ] `npm run check:rules -- --paths <files>` exits 0; `npm run audit:docs` passes.
- [ ] "One-page brief" ticked in `docs/partners/coinbase-todo.md` with the commit hash.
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
| The workspace may be wiped | Push to main after each piece; unfinished work goes to `refs/wip/558-coinbase-meeting-one-page-brief`. |
| A demo is down today | Describe it as it is ("source on GitHub; live link down on <date>") and put "restart <demo>" in the owner list. |
| `npm run partners:proof` fails or needs keys | Use only numbers you can reproduce with public endpoints today; drop the rest. |
| The page will not fit on one sheet | Cut words, not font size below 9pt. |
| The asks section is being rewritten by another session | Link to the section anchor; never copy its text. |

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
