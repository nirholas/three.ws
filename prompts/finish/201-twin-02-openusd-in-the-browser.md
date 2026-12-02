# twin 02: OpenUSD in the browser, open any .usd, .usda, .usdc or .usdz and round-trip it

**Status (2026-12-02):** done (see twin-PROGRESS.md). Source: [docs/research/openusd-twin-startups-2026-12.md](../../docs/research/openusd-twin-startups-2026-12.md).

How to run: paste this file's repo path into a fresh Claude Code chat in this repository and say "run this work order". Runnable now, no gate.

## Operating clause (binding)

- Read CLAUDE.md first, then [_context/twin-00-CONTEXT.md](_context/twin-00-CONTEXT.md). CLAUDE.md overrides everything, including this file.
- Finish 100% in this session. Never end the turn with a question, an option list, or an unexecuted plan. A judgment call goes in one line of the final report.
- The only permitted stops are the CLAUDE.md stop-and-ask gates: irreversible spend, git push or deploy, external posting, committing content that names a crypto project other than $THREE, destroying unrecoverable data. Batch every such ask into ONE message at the end.
- Commercial vendors are never named in committed files. Open-source projects are named and credited.
- Verify each upstream license from its LICENSE file before adopting (license rules in the context file). Reference-only means build our own, never copy code.
- No mocks, fake data, placeholders, unfinished-work markers or commented-out code. The em-dash and en-dash characters are banned.
- Bug fixes found along the way are test-first (CLAUDE.md).
- Concurrent agents share this worktree: stage explicit paths only and commit finished work promptly (`git commit --only -- <paths>`).
- Before committing, run `npm run check:rules -- --paths <files you touched>`. It must exit 0.

## Why this matters

Every vendor in the research doc trades in OpenUSD. We write USD with physics that passes OpenUSD and NVIDIA validators, but we cannot open a USD file a customer hands us. Loading USD in a browser tab, with layers, references and variant sets visible, makes three.ws the place to open these files without a workstation, and unblocks orders 202 to 205.

## Step 0: re-derive the current state

    npm view @openusd-wasm/three-loader license version dist.unpackedSize
    gh api repos/autodesk-forks/USD/license --jq .content | base64 -d | head -8
    grep -rn "usdz" src/scene-studio --include=*.js -l; sed -n 1,30p src/usdz-pipeline.js
    grep -n "Cross-Origin" server/index.mjs vite.config.js | head

## Tasks

1. **Loader.** Adopt `@openusd-wasm/three-loader` (MIT) pinned to an exact version. Read its bundled OpenUSD build's license (it must be TOST-1.0 like upstream) and ship the notice. If the package cannot load a real file from our own export worker, build the WASM from autodesk-forks/USD (TOST-1.0) in `packages/usd-wasm/` with a reproducible build script instead. needle-tools/usd-viewer is PolyForm Noncommercial: reference only.
2. **Lazy and isolated.** Load the WASM only when a USD file is opened. Threads need `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy`; scope those headers to the routes that use USD so they do not break third-party embeds elsewhere, and fall back to the single-threaded build when isolation is unavailable.
3. **Scene Studio import.** Open USD from file, URL or `?model=` deep link. The outliner shows the layer stack, references and payloads, and variant sets with a switcher. Prim metadata (semantic labels, physics) lives in `userData` and shows in the sidebar.
4. **Viewer.** `/usd` page: drop a USD file, inspect it (stage metadata: upAxis, metersPerUnit, default prim, prim count, materials), switch variants, measure, and convert to GLB in the browser. Same component powers `<agent-3d src="*.usdz">`.
5. **Round trip.** Export an edited stage back through the existing usd-export worker, preserving variant sets and references where the edit did not touch them. Add a validator step (usdchecker) and show its result.
6. **MCP.** `inspect_openusd` tool returning the stage summary for a URL.

## Definition of done

- [ ] Opens real files: 5 outputs of our own usd-export worker, 3 NVIDIA SimReady USD assets, and Apple sample USDZ files. Each loads with correct scale and up axis (asserted in a Playwright test against fixtures we are licensed to commit or fetch at test time).
- [ ] Variant switching visibly changes the scene and the round-tripped file passes usdchecker with 0 errors.
- [ ] The WASM is not downloaded on pages that never open USD (network tab checked).
- [ ] UI work exercised in a real browser on `npm run dev`: no console errors or warnings from our code; real network calls succeed with real data; hover, active and focus states on every control; designed empty, error and loading (skeleton) states.
- [ ] `npm test` passes for the touched areas and `npm run audit:docs` reports nothing new.
- [ ] Doc in `docs/`, STRUCTURE.md row, `data/pages.json` for new pages, README for any new worker or package, and a `data/changelog.json` entry (then `npm run build:pages`).

## Never blocked

| Blocker | Resolution (act, do not ask) |
|---|---|
| Missing credential or env var | Follow the credential row of the `self-unblock-playbook` skill; read it from the Cloud Run service with `node scripts/read-service-env.mjs`. |
| GPU quota or a busy region | File the increase, route to another region or GPU class, continue. GCP spend is pre-approved. |
| Upstream repo moved or changed license | Re-read the LICENSE file; if no longer permissive, switch to reference-only and build our own. |
| Worker deploy needs owner approval | Build and test the worker locally or with a verify-only Cloud Build, wire everything so the deploy is one command, and log the command. |
| npm loader is too early to load real files | Build from autodesk-forks/USD as described in task 1. |
| WASM size is large | Serve it brotli-compressed from the CDN with long cache headers; it is lazy, so it costs nothing until used. |

## Close out (required)

1. Verify every Definition of done line with the actual command output in front of you. Never claim a line you did not verify.
2. Commit with explicit paths and a subject that describes the diff (`type(scope): what changed and why a reader cares`).
3. If every line passes, delete this file in that commit (`git rm prompts/finish/201-twin-02-openusd-in-the-browser.md`) and append a dated entry to [_context/twin-PROGRESS.md](_context/twin-PROGRESS.md) with the commit SHAs. If an owner action or outside party is the last step, finish everything else, leave this file, and log exactly what remains and who owns it.
4. Final report: what step 0 measured; what changed (files and SHAs); evidence per Definition of done line; the single batched owner message if any; one-line judgment calls. No trailing questions.
