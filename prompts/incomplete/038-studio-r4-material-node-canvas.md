# Studio R4: A visual material node canvas in Scene Studio, a material library, and materials built by prompt (Grok structured output builds the TSL graph)

**Status (2026-12-19):** built and on main (commits listed in `prompts/finish/_context/studio-PROGRESS.md`). Owner steps left: apply migration `api/_lib/migrations/20261219152245_material_graphs.sql`, then deploy with `deploy/oracle/up.sh`. Until the deploy, the describe box and the library say they are not available on this server yet; after the deploy and before the migration, the library alone says so (503).

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of the three.ws repository (or say "run prompts/incomplete/038-studio-r4-material-node-canvas.md"). It is self-contained and depends on no other order: it is safe to run alone, in any order, and in parallel with every other order. Its path in the repo is `prompts/incomplete/038-studio-r4-material-node-canvas.md`.

**Priority:** P2. **Area:** real-time rendering and editors. **Dev port:** 5038. **Written:** 2026-12-18. **Source:** `docs/3d-studio-roadmap.md` row R4 ("Visual shader and material node canvas. Today: Scene Studio Nodes tab, dropdown-wired, no canvas. To do: node canvas editor; save materials to the library; agent can build a material graph by prompt", size M, phase Next) and the same page's "Grok build queue (2026-12-18)" item "R4 Materials by prompt: Grok structured output builds the TSL material graph (Medium)".

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed" with the file and the evidence.
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; there is no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-038` (not a branch) and delete it (`git push threews :refs/wip/studio-038`) once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` or `git add .`), run `git diff --staged` before each commit, never `git stash`, reset or revert files you did not change, re-read a file right before editing it, and commit your own finished work promptly. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading or progress. Bug fixes are test-first: the test fails for the reported reason, then passes.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commit messages).
- Stop-and-ask gates (do everything else around them and batch every ask into ONE message at the end): production deploys, publishing packages or listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated, and any commit whose diff references a crypto project other than $THREE.
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. When the checkout has no room, work in a worktree or a fresh `git clone --filter=blob:none` under `/tmp`, pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Own the stack: open-source code in our bundle or on our own servers. A new npm or pip dependency must carry a permissive license (MIT, BSD, Apache-2.0, ISC, MPL-2.0), be pinned, and be justified in the commit message.
- Public copy and docs promise only what the product really does. Every three.ws page honors Global Privacy Control.
- Production runs on the Oracle server `three-ws-amd`, deployed only through `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, and only by the owner. Nothing you push is live until the owner deploys; `curl -s https://three.ws/api/version` names the live commit. Say so in the report.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. A new migration gets a fresh UTC timestamp and is listed as an owner step.
- No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` plus every doc the change makes stale; run `npm run build:pages` after a changelog edit and stage what it regenerates).
- UI work meets a senior design review: hover, focus and active states, designed empty, loading and error states, keyboard accessible, usable at 400 px wide, verified in a real browser (headless Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader` when there is no GPU).
- Start a dev server only on this order's port: `npx vite --port 5038 --strictPort`. Never 3000.
- Hot files many sessions touch (`data/changelog.json`, `package.json`, `vite.config.js`, `src/viewer.js`, `src/element.js`, `src/scene-studio/main.js`, `api/_mcp3d/catalog.js`, `api/_mcp3d/tools/studio.js`, `src/forge.js`, `docs/3d-studio-roadmap.md`): prefer a new module plus a one-line call site, edit hot files last with the smallest anchored diff, and commit within minutes.
- New agent-facing capability ships with its MCP tool where the roadmap row names one (three.ws rule: agents get every feature people get). New MCP tools register in `api/_mcp3d/catalog.js` the way `export_openusd` (`api/_mcp3d/tools/openusd.js`) does, and get a row in `api/_mcp3d/pricing.js` only if they cost us money to run.
- When the roadmap row is done, tick its box under "Roadmap" in `docs/3d-studio-roadmap.md` and change the row's Status in the same commit (the roadmap's own rule).
- When every definition-of-done line is verified, `git mv` this file to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it in `prompts/incomplete/` and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order `038` (R4), what shipped (commit hashes), what you measured, what is left. Re-read the file right before appending; never edit an earlier entry.
- **xAI key (binding):** the production xAI key is held on purpose by the owner. Build the Grok path key-ready and prove it without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md` (section "When there is no xAI key"): unit tests on recorded real response shapes copied from `docs.x.ai`, one live call that reaches xAI and gets its documented 401 (proves endpoint, header and body shape), and a no-key path that degrades honestly. Never list the key as a blocker or an owner action, and do not look for or install one. Model ids come only from `GROK_MODELS` in `api/_lib/chat-models.js` (`tests/grok-model-literals.test.js` fails on an id typed anywhere else). Copy says "works with Grok" or "built on the Grok API", never "partner".

**Live budget:** at most one live xAI call (the 401 proof). Free LLM chain calls for the no-key path: at most 10 while developing. No generations, no GPU.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git config user.email            # must be 22895867+nirholas@users.noreply.github.com
git log --oneline -5
curl -s https://three.ws/api/version | head -c 300; echo
tail -40 prompts/finish/_context/studio-PROGRESS.md      # earlier runs of this order and its neighbours
grep -n "R4 " docs/3d-studio-roadmap.md              # the row and its checkbox: already ticked means verify, do not rebuild
```
```bash
grep -n "^const KINDS\|^export\|^function \|label: '" src/scene-studio/tsl-editor.js | head -50
ls src/scene-studio/ | grep -i -E "node|tsl|material"
grep -n "material" api/_lib/material-studio-store.js | head -10; grep -n "action=" api/material-studio.js | head
grep -n "name: 'generate_material'" -A 12 api/_mcp3d/tools/studio.js | head -20
grep -n "json_schema\|text: { format\|XAI_RESPONSES_URL" api/_lib/x-search.js | head
grep -n "GROK_MODELS\|XAI_API_BASE" api/_lib/chat-models.js | head
grep -c "^GROK_API_KEY\|^XAI_API_KEY" .env .env.local 2>/dev/null
npx vitest run tests/grok-model-literals.test.js 2>&1 | tail -3
```

## What is known (re-verify)

- **Nodes tab today:** `src/scene-studio/tsl-editor.js` (447 lines, mounted by `sidebar.addTab('nodes', 'Nodes', createTslEditorPanel(editor))` in `src/scene-studio/main.js`). A `KINDS` registry (`uv`, `time`, `cameraPosition`, `normalWorld`, `float`, `color`, `vec3`, texture, math nodes; each `{ label, inputs, params, build(tsl, inputs, params) }`), `OUTPUT_SLOTS`, `compileGraph(tsl, ctx, nodes, outputIds)` rejecting cycles, "Apply to selected object" compiling into a `MeshStandardNodeMaterial` applied with the vendored `SetMaterialCommand` (undoable), a live preview sphere. Nodes are cards in a list with `<select>` inputs: **no canvas, no wires**. Graph JSON shape: `{ nodes: [{ id, kind, inputs, params }], outputs }` (confirm). Docs: `docs/scene-studio.md` "Nodes tab (TSL material graph)". The vendored editor is never edited (`src/scene-studio/README.md`).
- **A node-graph canvas already exists elsewhere:** Forge Workflows (`src/forge-workflows/editor.js`, `graph.js` typed ports and checks, `line.js` wires, `viewport.js`, `inspector.js`; tests `tests/forge-workflows-graph.test.js`, `tests/forge-workflows-line.test.js`). Reuse its canvas and wire code (extract shared pieces into a module both import) rather than writing a second one.
- **Materials by prompt today:** the MCP tool `generate_material` (IBM Granite emits glTF PBR factors) in `api/_mcp3d/tools/studio.js`, and Material Studio (`api/material-studio.js` `action=restyle|variants|upload`, store `api/_lib/material-studio-store.js`). Neither emits a node graph.
- **Grok structured output pattern already in the repo:** `api/_lib/x-search.js` calls the xAI Responses API (`https://api.x.ai/v1/responses`) with `text: { format: { type: 'json_schema', name, schema, strict: true } }`. The LLM chain `api/_lib/llm.js` (`llmComplete`, `providerChain`, `grokRouteRung`) has no structured-output option. Key read through `api/_lib/env.js` (`GROK_API_KEY`, falling back to `XAI_API_KEY`). Usage recorded by `api/_lib/xai-usage.js`.

## Tasks

1. **Graph schema, one source of truth.** `src/scene-studio/tsl-graph-schema.js` (pure: no three import): node kinds, ports with types (float, vec2, vec3, color, texture), params with ranges, output slots, all derived from `KINDS` (move the descriptive part of `KINDS` here and keep `build` functions in `tsl-editor.js`), plus `validateGraph(graph) -> { ok, errors }` (unknown kind, type mismatch, missing required input, cycle, size caps) and `toJsonSchema()` that emits the JSON Schema the LLM must fill. Old saved graphs keep loading (a migration test).
2. **Node canvas.** `src/scene-studio/tsl-canvas.js`: pan and zoom, drag nodes, drag wires between typed ports with live type checking, box-select and delete, minimap optional, auto-layout for graphs that came without positions, and a "List view" toggle that keeps today's card list as the accessible alternative (keyboard users can build any graph there). Live preview sphere and Apply stay. Reuse the Forge Workflows canvas pieces per the known facts. Designed empty state ("start from a preset" with three real presets: brushed metal, glowing stripes, triplanar ground).
3. **Material library.** Save a graph (name, tags, thumbnail rendered from the preview) to the signed-in user's library and load it onto any object. Reuse `api/_lib/material-studio-store.js` if it can hold a graph document; otherwise add a store with a migration (fresh UTC timestamp, not applied, owner step). Library panel in the Nodes tab with search, rename, delete, and "copy JSON" for sharing.
4. **Material by prompt (Grok first).** `api/_lib/material-graph-llm.js` + `POST /api/material-graph { prompt, base_graph? } -> { graph, provider, model }`:
   - With `GROK_API_KEY` set: the xAI Responses API with `text.format` `json_schema` from `toJsonSchema()`, `strict: true`, model from `GROK_MODELS` (the budget or flagship entry, chosen in code with a one-line reason), following the request shape of `api/_lib/x-search.js`; record usage through `api/_lib/xai-usage.js`.
   - Without it: the free chain via `llmComplete` with the schema in the prompt and JSON extraction.
   - Either way: `validateGraph` on the result; one repair round that feeds the validation errors back; if still invalid, an honest error, never a canned preset passed off as generated.
   Auth and rate limits like `api/material-studio.js`. A "Describe a material" box in the Nodes tab calls it and loads the graph onto the canvas for editing.
5. **Agents.** MCP tool `build_material_graph { prompt } -> { graph, preview_png? }` in `api/_mcp3d/tools/material-graph.js`, registered in `api/_mcp3d/catalog.js`; Scene Studio's Agent tab (`src/scene-studio/agent-tab.js`) gets a tool that builds and applies a graph to the selected object through the same command path.
6. **Tests.** `tests/tsl-graph-schema.test.js` (validation, schema generation, old-graph migration), `tests/tsl-canvas.test.js` (wire type checks, delete, layout), `tests/api/material-graph.test.js` (Grok path on recorded real response shapes from docs.x.ai, no-key path, repair round, invalid output rejected), `tests/grok-model-literals.test.js` still green, Playwright `tests/e2e/scene-studio-node-canvas.spec.js` (wire a color into base color, apply, undo). The live 401 proof command and its output go into `docs/scene-studio.md` and the report.
7. **Docs:** `docs/scene-studio.md` (canvas, library, by prompt), `docs/mcp.md`, `docs/grok.md` (one line for the new Grok use), changelog entry, tick R4 and the Grok-queue R4 line in `docs/3d-studio-roadmap.md`.

## Definition of done

- `npx vitest run tests/tsl-graph-schema.test.js tests/tsl-canvas.test.js tests/api/material-graph.test.js tests/grok-model-literals.test.js` passes; `npx playwright test tests/e2e/scene-studio-node-canvas.spec.js` passes.
- The live call to xAI without a key returns the documented 401 (command and response in the report); the no-key path produced a valid graph from the free chain for at least three prompts (prompts and node counts in the report), or the report says the free chain was down and shows its responses.
- `build_material_graph` is listed by `api/_mcp3d/catalog.js`.
- `npx vitest run <every new or touched test file>` passes, and `npm run test:gate-3d` still passes (if it was red before you started, show the Step 0 run and do not claim it).
- `npm run check:rules -- --paths <files you touched>` passes.
- `grep -nP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- `data/changelog.json` has an entry for the user-visible change and every doc it makes stale is updated (changelog-and-docs skill); `npm run build:pages` output is staged.
- `docs/3d-studio-roadmap.md`: the row's box is ticked and its Status changed, or (first slice only) left open with the progress-log entry naming what remains.
- Everything is committed AND pushed: `git log origin/main --oneline -5` (or `threews/main`) shows your commits, and `git ls-remote threews 'refs/wip/studio-038*'` prints nothing.
- The progress-log entry is appended to `prompts/finish/_context/studio-PROGRESS.md` and pushed.
- This file is moved with `git mv` to `prompts/archive/` in its own closing commit, or carries a dated `**Status (YYYY-MM-DD):**` line naming the owner step that remains.

## Never blocked

| If this happens | Do this, do not ask |
|---|---|
| `/home` is full | Work in `/tmp` (a worktree or `git clone --filter=blob:none https://github.com/nirholas/three.ws`), `npm ci --cache /tmp/npm-cache`, push after every piece. |
| Push rejected (non-fast-forward) | `git pull --rebase`, re-run your tests, push again. Never force. |
| Another session edited the same file | Re-read it, re-apply your smallest diff, commit at once. |
| A test you did not touch is red | Show it red at Step 0. Fix it only if it blocks your own verification; otherwise name it under "Found, not fixed". |
| No GPU or no WebGPU in headless Chromium | WebGL: `--use-gl=swiftshader --enable-unsafe-swiftshader`. WebGPU: the software-adapter launcher in `scripts/lib/bench-browser.mjs` (`--adapter swiftshader`). |
| Verifying needs a production deploy | Not a blocker. Prove it with tests and your dev server, and list the deploy as an owner step with the exact `deploy/oracle/up.sh` command. |
| A worker is `unconfigured` in production | Build the path behind its env var, prove it by running the worker on this machine (or in a local container), and list hosting it on Oracle as an owner step. |
| The work seems to need a paid service, an account or a rented GPU | Stop-and-ask gate. Build everything around it and put the single ask in the final message. |
| An install fails for disk or network | Use `/tmp/npm-cache` (or `pip --cache-dir /tmp/pip-cache`), retry once, then record the failure and continue with what is installed. |
| A request answers 429 with a wait | Wait the stated time once. Never hammer. |
| The QA session is needed and expired | `npm run audit:web:login`. Never run `audit:web:provision` when `.env` already holds the pair. |
| No xAI key | Expected. Follow the no-key rules above; it is never an owner action. |
| The free LLM chain is down (402, 429) | Record the responses, keep the Grok path proven by recorded shapes and the 401, and ship the UI with its honest error state. |
| The Forge Workflows canvas code is too coupled to reuse | Extract the pan, zoom and wire pieces into `src/shared/node-canvas/` with tests, and make both editors import it; do not fork a copy. |
| A TSL function a node needs is missing in three r187 | Leave that node kind out and say so; never ship a node that fails to compile. |

## Report

End the session with this, as short lists (no tables, no em or en dashes):

1. **Step 0:** the trimmed output, and what it showed already existed (and therefore was skipped).
2. **Commits pushed:** hash and subject of each, plus `git log origin/main --oneline -5`.
3. **Tests:** each command run and its pass or fail summary; measurements with numbers.
4. **Live vs main:** the commit production runs (`/api/version`) and the plain statement that nothing from this order is live until the owner deploys.
5. **Owner steps:** batched in one list, each with its exact command (deploys, migrations, hosting a worker, anything gated).
6. **Judgment calls:** one line each.
7. **Found, not fixed:** file and evidence for each.
8. **Progress log:** the entry you appended.
