# 046 studio E10: Live code playground with share links, and every example opens in it

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/046-studio-e10-code-playground-and-examples.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P2 (Next) · **Area:** developer surfaces (examples, demos, playground) · **Size:** M · **Dev port:** 5046 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row E10 ("Live code playground with shareable links and a runnable examples gallery"; Today: "Model playground; demos hub"; To do: "Code-and-preview sandbox; every example a link that opens in it")

The goal: a developer opens a three.ws example, presses "Open in playground", and lands in a split view with the code on one side and the live result on the other. They edit, the preview reruns, and "Share" gives them a link that opens exactly that code for anyone, with no account and no server-side storage needed for normal-sized snippets. Every runnable example on `/examples`, and every single-file demo in the demos hub, has that link.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-046` (not a branch) and delete it (`git push threews :refs/wip/studio-046`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree, so commit your own finished work promptly. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Testnets, forks and local validators are fine.
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a `--filter=blob:none` clone under `/tmp`, pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack.
- Public copy and policy promise only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- Never call Coinbase or xAI a "partner" (one engineer at each, a program membership).
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name); a bug inside one needs a failing test and the owner's yes before the fix is committed.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. Prove a migration on an isolated database (`scripts/lib/isolated-db.mjs`).
- No GitHub Actions. Any commit referencing a crypto project other than $THREE is a stop-and-ask.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs).
- Start a dev server only on this order's port: `npx vite --port 5046 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 046, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "046" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- public/examples.js public/examples-index.js pages/examples.html pages/playground.html public/demos/
ls pages/code.html src/code-playground* 2>&1                                # built already?
grep -n '"path": "/code"\|"/code"' data/pages.json vercel.json | head      # is the /code route free?
grep -c "^\s*id: '" public/examples.js                                     # runnable snippets on /examples (21 on 2026-12-18)
git show HEAD:public/examples.js | sed -n '1180,1200p'                     # how Run works today (iframe srcdoc)
ls public/demos/*.html | wc -l
npx vitest run $(ls tests/*example* 2>/dev/null | tr '\n' ' ')
```

If Step 0 shows `/code` is taken, pick `/playground/code` and use it consistently.

## What is known (re-verify)

- **`/examples`** (`pages/examples.html`, `public/examples.js`, `public/examples-index.js`, `public/examples.css`): lanes of runnable snippets (avatars, models, agents, economy), each a complete HTML document that runs against the production CDN bundle (`https://three.ws/agent-3d/latest/agent-3d.js`) and CORS-open public APIs. "Run this example" creates an iframe with `frame.srcdoc = ex.code` (around line 1189) and "Copy" copies the code. The second half of the page lists repository examples from `public/examples.json`, generated by `scripts/build-examples-index.mjs` from `data/examples.json` (`npm run build:examples`; do not hand-edit `public/examples.json`).
- **`/playground`** (`pages/playground.html`): a GLB sandbox (drop a model, play its animations, tune lighting, copy an embed snippet). It is not a code editor; keep it and link the two.
- **Demos hub** `/demos` (`public/demos/index.html`) links many single-page demos under `public/demos/*.html` (several are Vite inputs in `vite.config.js` as `demos-*`).
- CodeMirror 5 with JavaScript, HTML-adjacent modes and a theme already ships as static files under `public/scene-studio/libs/codemirror/` (used by Scene Studio). Reuse it, or justify a different editor in one line; do not add a heavy dependency without need.
- New pages need `data/pages.json` (feeds the sitemap, `llms.txt` and the changelog), the Vite input in `vite.config.js`, the nav where developer pages are listed, the theme boot snippet in the head (copy from `pages/examples.html`), and GPC honoured by any analytics the page loads.
- `pages/code.html` does not exist yet (checked 2026-12-18).

## Tasks

1. **Share format** `src/code-playground/share.js` (pure, unit-tested): encode `{ v: 1, title, files: { 'index.html': string }, layout }` as deflate-raw (`CompressionStream`) then base64url into the URL hash `#c=`; decode with size and version checks; reject anything over 64 KB decoded. `#example=<id>` opens a gallery example by id without encoding its code.
2. **Page** `pages/code.html` + `src/code-playground/main.js` + `src/code-playground/playground.css` at `/code`:
   - Split view: CodeMirror editor and a preview iframe with `sandbox="allow-scripts allow-popups allow-forms"` (no `allow-same-origin`) and `allow="microphone; xr-spatial-tracking"` where the examples need it, filled by `srcdoc`. Debounced rerun (600 ms) plus a Run button (Ctrl+Enter), a console strip that shows `console.log` and errors forwarded from the frame by `postMessage`, a reset to the original example, and a draggable divider that stacks vertically under 720 px.
   - Toolbar: Share (copies the link, falls back to selecting the text), Download as `index.html`, Open the preview in a new tab (a blob URL), and the example picker grouped by the `/examples` lanes.
   - States: a skeleton while CodeMirror loads, an error state for a link that fails to decode (says why, offers the gallery), an empty state that offers three starters.
3. **Examples source of truth**: move the snippet definitions out of the IIFE in `public/examples.js` into a module both pages can import (for example `public/examples-data.js` exporting the lanes and examples, with `public/examples.js` reading it), so `/code#example=<id>` and `/examples` can never disagree. Keep `/examples` output identical (assert with a DOM snapshot test or by comparing rendered card counts and titles before and after).
4. **Every example a link**: on `/examples`, each runnable card gains "Open in playground" (`/code#example=<id>`). Repository examples that are a single HTML file get it too (decide from `public/examples.json` `files`). On `/demos`, add "Open in playground" next to each demo that is one self-contained HTML file using only CDN imports; list the ones that cannot (bundled by Vite) in the doc with the reason.
5. **Cross-links**: `/playground` gets "Write code instead" to `/code`; `/code` gets "Try a model without code" to `/playground`.
6. **Tests**:
   - `tests/code-playground-share.test.js`: round trip, unicode, version mismatch, oversize, corrupt input.
   - `tests/examples-data.test.js`: every example has a unique id, non-empty code, a lane; every `#example=` id resolves.
   - Playwright on `npx vite --port 5046 --strictPort`: open `/examples`, click "Open in playground" on the first avatar example, wait for the preview canvas to render (SwiftShader), edit a value, assert the preview reran, press Share, open the copied link in a fresh context and assert the edited code is there. Screenshot the split view.
7. **Docs and wiring**: `docs/code-playground.md` (what it is, share links, limits, security model of the preview frame, which demos open and which do not); page row in `data/pages.json`; Vite input; nav entry; `STRUCTURE.md` row; roadmap row E10 status and checkbox in `docs/3d-studio-roadmap.md`; `data/changelog.json` entry then `npm run build:pages`.

Commit after each of: task 1 with its test, task 2, task 3 with its test, tasks 4 and 5, tasks 6 and 7.

## Definition of done

- [ ] `npx vitest run tests/code-playground-share.test.js tests/examples-data.test.js` passes.
- [ ] The Playwright playground spec passes (open from `/examples`, edit, share, reopen) and its screenshot is saved.
- [ ] `/examples` renders the same number of runnable cards with the same titles as before task 3 (asserted).
- [ ] Every runnable `/examples` card has an "Open in playground" link (asserted by count).
- [ ] `/code` is in `data/pages.json`, `vite.config.js` and `STRUCTURE.md`.
- [ ] Roadmap row E10 shows **Have**.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 046 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| An example needs the microphone or WebXR | Pass the matching `allow=` on the preview frame, as `/examples` does today with `allow="microphone"`. |
| A snippet calls an API that needs a session | It cannot inside an opaque-origin frame, by design. Those examples already use CORS-open public APIs; if one does not, list it under "Found, not fixed". |
| A share link is too long for some chat apps | 64 KB cap with a clear message; server-side short links are out of scope (owning storage for user code needs its own abuse review). |
| `/code` is taken | Use `/playground/code` and say so in the report. |
| `/home` is full | `git worktree add /tmp/studio-046 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5046 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
| A deploy is needed to see it live | Owner step. Name `deploy/oracle/up.sh` per `docs/ops/oracle-production.md` in the one owner message. |
| An account, listing or human-only step | Build everything around it, write the exact click path into the doc, list it once in the owner message. |
| `npm test` is red in files you did not touch | One line under "Found, not fixed", then keep going. |

## Report

Your final message contains, in this order:

1. Step 0 output, summarized: what already existed on `main`, what you skipped because of it.
2. Commits pushed (`git log origin/main --oneline` for yours), one line each.
3. Test output: the exact commands and their pass counts, plus the browser check and its screenshot path.
4. What is live versus only on `main` (nothing is live until the owner deploys).
5. Owner steps, batched in one list (deploy, publish, anything only a human can do). Never the xAI key.
6. "Found, not fixed": bugs outside this order's scope, one line each with the file path.
7. For a partial run: the slice that shipped and the exact remaining list (the same list goes in the progress log).
