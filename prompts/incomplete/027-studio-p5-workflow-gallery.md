# Public workflow gallery: publish a Forge workflow with a preview render, browse, fork in one click, and rate

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/027-studio-p5-workflow-gallery.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/027-studio-p5-workflow-gallery.md`.

**Priority:** P2. **Area:** Forge Workflows (P5). **Dev port:** 5027. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row P5 "Public workflow gallery (share, fork, rate)". **Size:** M.

**What the person gets:** on `/forge/workflows`, **Publish** sends the current graph to a public gallery at `/forge/workflows/gallery` with a title, a short description, tags and a preview (a still of a model the workflow made, chosen from the last run's outputs, or a render of a model they pick). Anyone can browse and search the gallery, open a workflow read-only with its graph drawn, and **Fork** it into their own editor in one click (the copy records where it came from and the gallery shows fork counts). Signed-in people rate a workflow once (1 to 5) and can change their rating. Owners can unpublish; anyone can report one through the existing report form.

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction of 2026-12-18.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with file and evidence.
- **Commit and push to `main` after every verified piece**, not once at the end: the workspace can be wiped at any moment. `git pull --rebase threews main`, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; that is the only remote). Never force-push, never open a PR or a branch. Work that does not build yet goes to a hidden ref, `git push threews HEAD:refs/wip/027-studio-p5-workflow-gallery` (not a branch); delete that ref (`git push threews :refs/wip/027-studio-p5-workflow-gallery`) once the work is on main. This order is the owner's approval to push. It is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), re-check `git diff --staged` before each commit, commit your own finished work promptly. Never `git stash`, reset, revert or reformat files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: a test that fails for the reported reason, then the fix, committed together.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI copy, commit messages). Use a period, comma, colon, parentheses or a plain hyphen.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages, extensions or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and committing content that references a crypto project other than $THREE (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/` or the repo's ignored `.env`.
- Disk: `/home` is usually full on this machine. If `df -h /home` shows under 2 GB free, work in a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/three-ws-027-studio-p5-workflow-gallery`), install with `npm ci --cache /tmp/npm-cache`, and push often because `/tmp` is wiped on restart.
- Do not onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Public copy promises only what the product really does. Every nirholas site honors Global Privacy Control. Never call Coinbase or xAI a "partner" (three.ws is a member of xAI's Grok for Startups program).
- The xAI key is held on purpose. Build Grok features key-ready behind `GROK_API_KEY` (read through `api/_lib/env.js`), prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (recorded real response shapes from docs.x.ai, a live call that gets xAI's documented 401, an honest no-key fallback), and never list the key as a blocker or owner action. Do not look for or install one.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` names the live commit.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration goes in `api/_lib/migrations/` with a fresh UTC timestamp and is proven on a throwaway database (`scripts/lib/isolated-db.mjs`). Applying it to production is an owner step.
- No GitHub Actions. Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` entry, then `npm run build:pages`; docs it makes stale; `STRUCTURE.md` row for a new surface; `data/pages.json` for a new page).
- Start a dev server only on this order's port: `npx vite --port 5027 --strictPort`. Never 3000.
- When every definition-of-done line is verified, `git mv prompts/incomplete/027-studio-p5-workflow-gallery.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the file and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- When you stop, finished or not, append a dated entry to `prompts/finish/_context/studio-PROGRESS.md`: this order's number and ID, commits shipped (hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry. Commit and push it.

## Step 0: re-derive the current state

Run these first and keep the output for the report. Skip any task whose outcome already exists on `main`, and say so.

```bash
git pull --rebase threews main
df -h /home /tmp
git status --short | head -20 && git log --oneline -8
git config user.email   # must print 22895867+nirholas@users.noreply.github.com
curl -s https://three.ws/api/version | head -c 300; echo
ls api/_lib/migrations | grep -iE "forge_workflow"; ls api/_lib/forge-workflows-store.js api/workflows.js api/workflow-gallery.js pages/forge-workflows-gallery.html 2>&1
grep -rn "fork_of\|published_at" api/_lib/forge-workflows-store.js 2>/dev/null | head
grep -n '"/forge/workflows' vercel.json
grep -n "P5" prompts/finish/_context/studio-PROGRESS.md
```

## What is known (re-verify)

- `/forge/workflows` saves only to the browser today (`localStorage` key `forge-workflows:v1:current`) plus JSON import and export (`docs/forge-workflows.md`, "Saving and sharing"). `parseWorkflow` in `src/forge-workflows/graph.js` screens any graph as untrusted data (unknown fields dropped, settings coerced, at most 200 nodes and 600 links, photo URLs `https:` only); every graph the gallery stores or serves goes through it.
- Precedents to reuse, not copy: one vote per person with an authoritative tally in the reply (`api/forge-vote.js`), the community gallery feed (`api/forge-gallery.js`, `api/forged.js`, `api/remix-feed.js` for remixable items), the public report form (`api/report.js`, kinds in `api/_lib/safety-reports.js`, guide `docs/reporting.md`), GLB rendering (`api/render/glb.js`, `renderGlbToPng` in `api/_lib/render-glb.js`).
- Routing: `/forge/workflows` maps to `/forge-workflows.html` in `vercel.json` (around line 2183); a new page needs its own route row, a `data/pages.json` entry and a `STRUCTURE.md` row.
- **Shared piece other orders also look for: saved workflows on the server** (does not exist yet, checked 2026-12-18). Migration `api/_lib/migrations/<fresh UTC timestamp>_forge_workflows.sql` creating `forge_workflows (id uuid primary key default gen_random_uuid(), owner_id <same type as users.id> not null, name text not null, graph jsonb not null, visibility text not null default 'private' check (visibility in ('private','unlisted','public')), created_at timestamptz default now(), updated_at timestamptz default now())` with an index on `(owner_id, updated_at desc)`; store module `api/_lib/forge-workflows-store.js` (`saveWorkflow`, `getWorkflow(id, viewer)`, `listWorkflows(owner)`, `deleteWorkflow`), which validates every graph with `parseWorkflow` from `src/forge-workflows/graph.js` before it is stored; endpoint `api/workflows.js` (`GET ?id=`, `GET ?mine=1`, `POST` save, `DELETE ?id=`), signed-in for writes; test `tests/api/workflows-store.test.js`. Step 0 checks `ls api/_lib/migrations | grep forge_workflows` and `ls api/_lib/forge-workflows-store.js`. If they exist, use them and add columns only in a new migration. If not, build exactly this, prove the migration on `scripts/lib/isolated-db.mjs`, commit those files on their own first and push, so a sibling order finds them. Gallery fields (published, preview, forks, ratings) belong to the gallery order and go in their own later migration, never in this one.

## Design (decided)

- A gallery migration (separate from the store's) adds to `forge_workflows`: `published_at timestamptz`, `title`, `description`, `tags text[]`, `preview_url`, `fork_of uuid references forge_workflows(id) on delete set null`, `fork_count int default 0`, `rating_sum int default 0`, `rating_count int default 0`; and `forge_workflow_ratings (workflow_id, user_id, stars smallint check (stars between 1 and 5), primary key (workflow_id, user_id))`. Publishing sets `visibility = 'public'` and `published_at`.
- `api/workflow-gallery.js`: `GET ?q=&tag=&sort=top|new|forks&cursor=` (public, cached briefly), `GET ?id=` (public detail with the screened graph), `POST ?action=publish` (owner; title 3 to 80 characters, description up to 500, up to 5 tags, preview from an https URL on our own storage or a GLB that the server renders once with `renderGlbToPng` and stores), `POST ?action=unpublish`, `POST ?action=fork` (signed in; copies the graph into a new private workflow with `fork_of`, increments `fork_count` atomically, returns the new id), `POST ?action=rate { stars }` (signed in, upsert, returns the fresh average and count).
- Pages: `pages/forge-workflows-gallery.html` at `/forge/workflows/gallery` (grid of cards with preview, title, author, node count, fork count, rating; search, tag filter, sort; skeleton loading; designed empty and error states) and a read-only detail view (graph drawn with the editor's renderer in read-only mode, node list, Fork, rate, report link). On the editor: Publish and Unpublish in the toolbar, and a "Forked from <title>" link on forked workflows.

## Tasks

1. Step 0. Build the shared store if missing (commit it alone first). Then the gallery migration, proven on `scripts/lib/isolated-db.mjs`.
2. Test-first `tests/api/workflow-gallery.test.js`: publish validation and screening, owner-only publish and unpublish, private workflows never listed, fork copies and counts (two concurrent forks count 2), one rating per person with change, average math, search and sort, cursor paging, a hostile graph stored through publish comes back screened. Then `api/workflow-gallery.js`. Commit and push.
3. The gallery page and detail view, plus the editor toolbar actions. Keyboard: cards are links, Fork and rating controls reachable and labelled; phone width; no console errors.
4. Browser proof on port 5027 against your local API and an isolated database: publish two workflows (one with a preview from a public model rendered once), browse, search, fork, rate, unpublish (screenshots of each state, including empty and error).
5. Docs: `docs/forge-workflows.md` "Gallery" section, `STRUCTURE.md`, `data/pages.json`, `vercel.json` route, `data/changelog.json`.

## Definition of done

- `npx vitest run tests/api/workflow-gallery.test.js tests/api/workflows-store.test.js tests/forge-workflows-graph.test.js` passes.
- Both migrations apply on an isolated database (output in the report); production apply is an owner step.
- Screenshots of the gallery (empty, list, detail, forked editor, rated) are in the scratchpad.
- `npx vitest run <every test file you added or changed>` passes, and `npx vitest run` (the unit half of `npm test`) shows no new failure compared with Step 0 (name any red that was already red).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- A user-visible change has a `data/changelog.json` entry (then `npm run build:pages`), and the docs it makes stale are corrected (`npm run audit:docs`).
- Everything is committed with explicit paths as `nirholas` and pushed: `git log threews/main --oneline -5` shows your commits.
- `prompts/finish/_context/studio-PROGRESS.md` has your dated entry, pushed.
- This file is moved to `prompts/archive/` in its own closing commit, or carries a dated `**Status:**` line naming the one owner step left.

## Never blocked

| If this happens | Do this, do not ask |
|---|---|
| `/home` is full | Fresh clone under `/tmp` per the operating clause, `npm ci --cache /tmp/npm-cache`, push after every piece. |
| `npm ci` fails for space or a native module | Clear `/tmp/npm-cache`, retry once; install only what your tests need with `npm ci --ignore-scripts` if a postinstall is the failure, and say so. |
| Push rejected (someone pushed first) | `git pull --rebase threews main`, re-run your tests, push again. Never force. |
| A file changed under you | Re-read it, re-apply your smallest diff, commit at once. |
| Another session already shipped part of this | Verify it against your test, keep the test if it adds coverage, build only what is missing, and say so. |
| A test you did not touch is red | Fix it only if it blocks your verification; otherwise name it in the report and continue. |
| A provider answers 429 with a wait | Wait the stated time once. Refused again: record both responses as evidence and move on. |
| A provider is out of credits or behind a billing hold | Owner-side. Make the product fall back or say so honestly; report the provider and its exact response. |
| A key is not configured (other than xAI) | Build the path completely behind its env var, prove it with tests at the network boundary, name the single missing variable in the report. |
| The xAI key is absent | Intended. Prove the Grok path with the no-key rules (recorded shapes, a live 401, the honest fallback). Never list it. |
| A GPU worker is not reachable from production | Expected since the Google Cloud account closed: the GPU model workers need a GPU host. Build and test the code path, keep the existing fallback, report the missing host as an owner item once. |
| Verifying needs a production deploy | Not a blocker. Prove it with tests and your dev server; list the deploy (`deploy/oracle/up.sh`) as an owner action. |
| The QA session expired | `npm run audit:web:login`, then rebuild the cookie. |
| You need a finished model | Take a public one from `GET https://three.ws/api/forged`. Do not generate one. |
| A migration is needed | Write it, prove it on `scripts/lib/isolated-db.mjs`, push it, list "apply migration X" as an owner step. Never `npm run db:migrate` against production. |
| Headless Chromium shows no WebGL | `--use-gl=swiftshader --enable-unsafe-swiftshader`. |
| The render for a preview fails | Publish without a preview; the card shows a designed placeholder drawn from the graph's node icons, never a broken image. |
| Someone publishes offensive titles | The report link on every card and detail goes to `/report`; owners can unpublish. Do not add an automatic text filter (owner directive in `api/_lib/publish-safety.js`). |

## Report

End the session with this, as short lists or prose (no em or en dashes):

1. **Step 0 output:** live commit, lane table (for Forge orders), what already existed on `main`.
2. **Built:** what shipped, file by file, and where a person or an agent reaches it (URL, button, endpoint, MCP tool).
3. **Proof:** test commands with their pass counts, browser evidence (screenshots in the scratchpad), live calls with status codes, every generation you spent and its job id.
4. **Commits pushed:** hash and subject of each, and `git log threews/main --oneline -5`.
5. **Live vs only on main:** production runs the old code until the owner deploys; say which of your pieces need a deploy, a migration or a worker on a GPU host.
6. **Owner steps:** batched in one list (deploy, migration, GPU host, approvals), each with the exact command.
7. **Found, not fixed:** out-of-scope problems with file and evidence.
8. **Judgment calls:** one line each.
