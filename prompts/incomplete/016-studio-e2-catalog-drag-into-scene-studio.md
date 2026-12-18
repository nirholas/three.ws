# 016 studio E2: Drag a catalog asset straight into Scene Studio

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/016-studio-e2-catalog-drag-into-scene-studio.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P1 (Now) · **Area:** Scene Studio, asset catalog · **Size:** S · **Dev port:** 5016 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row E2 ("Drag from the catalog straight into Scene Studio")

The goal: a person in `/scene` searches the free CC0 catalog (props, rigged characters, motion clips) inside the editor and drags a result onto the viewport. The model lands where the pointer dropped it, sitting on the surface under the cursor, as one undoable edit that co-editing peers see, with its license and source kept on the object. Dragging a card from the `/objects` page in another tab into `/scene` does the same.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-016` (not a branch) and delete it (`git push threews :refs/wip/studio-016`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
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
- Start a dev server only on this order's port: `npx vite --port 5016 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 016, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "016" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- src/scene-studio/ src/objects-library.js api/catalog.js api/_lib/asset-catalog.js
git show HEAD:src/scene-studio/main.js | grep -n "addTab\|dragover\|'drop'\|text/plain"
ls src/scene-studio/                     # is there already a catalog/library tab or catalog-place.js?
grep -rn "x-three-ws-catalog\|catalog-place\|application/x-three" src/ | head
curl -s 'https://three.ws/api/catalog?q=chair&kind=object&limit=3' | head -c 900; echo
curl -s 'https://three.ws/api/catalog?q=walk&kind=animation&limit=2' | head -c 600; echo
curl -s 'https://three.ws/api/catalog?id=object:painted_wooden_chair_01' | head -c 600; echo
npx vitest run tests/scene-studio-actions.test.js
```

If a catalog tab with drag and drop already ships in `/scene`, measure it against the Definition of done and finish only what is missing.

## What is known (re-verify)

- Scene Studio is the vendored three.js r184 editor wrapped by sibling modules in `src/scene-studio/` (layout and rules: `src/scene-studio/README.md`, `docs/scene-studio.md`). Nothing under `src/scene-studio/vendor/**` is edited; local changes to vendor files are listed in `src/scene-studio/vendor/README.md`.
- Tabs are added in `src/scene-studio/main.js` with the vendored extension point `sidebar.addTab(id, label, panel)`: today `agent`, `nodes`, `collab`, `assets`, then `sidebar.select('scene')`.
- The existing **Assets** tab (`src/scene-studio/assets-tab.js`, `createAssetsPanel`) is the team workspace library (`/api/workspaces`, `docs/asset-store.md`), not the public CC0 catalog. It records provenance on `object.userData.asset`. Do not merge the two; follow its pattern.
- The page-level drop handler in `main.js` (`document.addEventListener('drop', ...)`) returns early when `event.dataTransfer.types[0] === 'text/plain'` (that is an Outliner drag) and otherwise hands files to `editor.loader`. A catalog drag must be recognized before that early return.
- `src/scene-studio/loader.js` exports `addGltfBufferToScene(editor, contents, label)` and `parseGltfBuffer`: Draco/KTX2/Meshopt-wired, adds through `AddObjectCommand` (undoable, autosaves, Outliner-visible, synced by co-editing through `src/scene-studio/collab/scene-sync.js`).
- The catalog: `GET /api/catalog?q=&kind=object|character|animation&limit=&offset=` returns `{ ok, items[], matched, relaxed, facets, next_offset }`; `GET /api/catalog?id=<kind>:<name>` returns the item with links and snippets (`api/catalog.js`, read model `api/_lib/asset-catalog.js`, item shape `{ id, kind, name, title, categories[], tags[], license, url, thumb, bytes }`). CORS-open and free. The same join backs the MCP tools `search_catalog` / `get_catalog_item` (`api/_mcp-studio/catalog-tools.js`).
- The browse page `/objects` is `pages/objects.html` + `src/objects-library.js`.
- HDRIs and environments are not catalog kinds today (`KINDS` in `api/_lib/asset-catalog.js` is object, character, animation). Environment presets live in `public/environments/index.json` and the editor's own `src/scene-studio/vendor/js/Viewport.Environment.js`.
- `catalog-place.js` does not exist yet (checked 2026-12-18). Other studio orders (for example the MCP `scene_add` order) look for it at `src/scene-studio/catalog-place.js`; build it there.

## Tasks

1. **Placement module** `src/scene-studio/catalog-place.js` (pure where possible, unit-tested):
   - `resolveCatalogItem(idOrItem)`: accepts an item or an id, fetches `/api/catalog?id=` when needed, returns `{ id, kind, title, url, license, thumb }`. Only `https://` and same-origin URLs.
   - `dropPoint(editor, clientX, clientY)`: raycasts from the viewport camera through the drop pixel against visible meshes (use `three-mesh-bvh` if the scene is large; it is already a dependency) and falls back to the `y = 0` ground plane; returns a `THREE.Vector3`.
   - `placeCatalogItem(editor, item, { point })`: fetches the GLB with a 60 s timeout, parses it with `parseGltfBuffer`, scales a character or prop that arrives in centimetres to metres when its bounding box says so (state the rule in a comment), sets the bottom-centre of its bounding box on `point`, records `object.userData.catalog = { id, kind, title, license, url, placed_at }`, and adds it with one `AddObjectCommand` so a single Ctrl+Z removes it. Returns the object.
   - Animation items: when the drop lands on (or the selection is) a skinned object, attach the clip through the same mixer player script `main.js` already uses for the `/pose` hand-off (`?handoff=1` path), retargeted with the canonical bone names (`src/glb-canonicalize.js`); otherwise toast "Drop a motion clip onto a rigged character" and place nothing.
2. **Catalog tab** `src/scene-studio/catalog-tab.js` exporting `createCatalogPanel(editor)`; register it in `main.js` as `sidebar.addTab('catalog', 'Catalog', ...)` beside the others (keep `sidebar.select('scene')` last).
   - Search box (debounced 250 ms), kind filter (Props, Characters, Motions), a thumbnail grid with title and license, infinite scroll on `next_offset`, a skeleton grid while loading, an empty state that suggests a broader word, an error state with a Retry button.
   - Every card is `draggable` and sets `application/x-three-ws-catalog` (JSON `{ id, kind, title, url }`) plus `text/uri-list` (the GLB URL). Keyboard path: Enter on a focused card places it at the viewport centre, so the feature does not need a mouse.
   - While dragging over the viewport, show a ghost marker (a ring at `dropPoint`) and the item title; remove it on `dragleave` and drop.
3. **Drop handling** in `main.js`: before the `text/plain` early return, check `types.includes('application/x-three-ws-catalog')` and route to `placeCatalogItem`; also accept a `text/uri-list` whose URL is a three.ws catalog CDN GLB. Keep file drops and Outliner drags exactly as they are.
4. **Cross-tab drag from `/objects`**: in `src/objects-library.js`, make each object card set the same two data types on `dragstart`, so a card dragged into an open `/scene` tab lands the same way. Add a small "Open in Scene Studio" link per card using the existing `/scene?model=<url>&name=<label>` deep link.
5. **Credits**: add "Credits" to the Catalog tab footer listing every placed catalog object's title and license from `userData.catalog` (CC0 needs none, but CC BY items must show attribution). Exported scenes keep `userData` already; verify with a GLB export that `extras.catalog` survives.
6. **Co-editing**: with two browser contexts in one room (`docs/scene-studio-co-editing.md`, `scripts/scene-collab-dev-server.mjs`, `playwright.scene-collab.config.js`), a drop in one shows in the other within the existing sync budget and one Ctrl+Z in the dropping tab removes it only there.
7. **Tests**:
   - `tests/scene-studio-catalog-place.test.js`: `resolveCatalogItem` against a recorded real `/api/catalog?id=` response (capture it now, store under `tests/fixtures/` with the date), unit-scale rule, bottom-centre placement, URL rejection, and the animation-without-rig message.
   - A Playwright spec (follow `playwright.scene-collab.config.js` conventions) on `http://localhost:5016/scene`: search "chair", drag the first card onto the viewport with synthetic drag events, assert the Outliner gains one object whose `userData.catalog.id` matches, Ctrl+Z removes it. Save a screenshot under `test-results/`.
8. **Docs**: a "Catalog tab and drag and drop" section in `docs/scene-studio.md`, the new modules in the layout and exports tables of `src/scene-studio/README.md`, the roadmap row E2 status and checkbox in `docs/3d-studio-roadmap.md` (same commit as the feature), and a `data/changelog.json` entry.

Commit after each of: task 1 with its tests, tasks 2 and 3, task 4, task 6 and 7, task 8.

## Definition of done

- [ ] `npx vitest run tests/scene-studio-catalog-place.test.js tests/scene-studio-actions.test.js` passes.
- [ ] The Playwright drag spec passes against `npx vite --port 5016 --strictPort` and its screenshot shows the dropped model.
- [ ] `git show HEAD:src/scene-studio/main.js | grep -c "addTab('catalog'"` prints 1.
- [ ] `src/scene-studio/catalog-place.js` exports `placeCatalogItem`, `resolveCatalogItem`, `dropPoint`.
- [ ] A drag from `/objects` into `/scene` places the model (checked in the browser, noted in the report).
- [ ] Roadmap row E2 in `docs/3d-studio-roadmap.md` shows **Have** and its Now checkbox is ticked.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 016 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| `/api/catalog` is down or slow in production | Run it locally: `npx vite --port 5016 --strictPort` proxies `/api` to the local handlers; the R2 manifests are public reads. If storage is out, the tab shows its error state and the tests use the recorded fixture. |
| A catalog GLB fails cross-origin | Report it in a toast naming the item, skip it, and log the host under "Found, not fixed". |
| Synthetic HTML5 drag in Playwright | Dispatch `dragstart`, `dragover` and `drop` with a shared `DataTransfer` created in the page (`page.evaluateHandle(() => new DataTransfer())`). |
| `/home` is full | `git worktree add /tmp/studio-016 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5016 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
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
