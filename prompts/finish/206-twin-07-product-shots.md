# twin 07: Product Shots, generative scenes around a hero product that is never hallucinated

**Status (2026-12-01):** not started. Source: [docs/research/openusd-twin-startups-2026-12.md](../../docs/research/openusd-twin-startups-2026-12.md).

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

The configurator vendor sells AI image generation around 3D products, composed by drag and drop. The category recipe is depth and edge conditioning from a 3D layout while protecting a hero asset. Our `/cosmos` page already renders three.js depth and edge passes and conditions a world model on them; Scene Studio already composes scenes. This order adds a still-image lane where the product's pixels are guaranteed exact, plus batch personalization.

## Step 0: re-derive the current state

    sed -n 1,60p docs/cosmos.md; ls workers/model-cosmos workers/texture
    gh api repos/black-forest-labs/flux/license --jq .content | base64 -d | head -5

## Tasks

1. **Compose.** From Scene Studio or a product page, place the hero GLB (upload or Forge) in a layout with simple blocking geometry. Render passes in three.js: beauty of the product alone, product mask, scene depth, edges and normals.
2. **Generate.** A GPU worker lane for stills conditioned on depth and edges: FLUX.1 [schnell] (Apache-2.0) with a commercially licensed control path, and SDXL with depth and canny ControlNets (Open RAIL++-M, already run by our texture worker) as the fallback. FLUX.1 [dev] is non-commercial: excluded. Video stays on the Cosmos lane.
3. **Hero lock.** Composite the real product render back over the generated image through the mask, then a relight and shadow pass (contact shadows from depth, color matching from the generated background) so it sits in the scene. Measure product fidelity (SSIM inside the mask against the clean render) and fail any image below threshold.
4. **Batch personalization.** Upload a CSV of audiences, seasons or locales (prompt, aspect ratio, copy line); get one image set per row. Uses the "Use it anywhere" studio for sizes and formats.
5. **Provenance and pricing.** Content credentials naming the source asset on every output; per-image price over x402 (Solana first) with a free preview.
6. **MCP.** `product_shot` tool. **Docs.** `docs/product-shots.md`.

## Definition of done

- [ ] SSIM inside the product mask is at least 0.98 against the clean render on 20 real generations (measured and recorded).
- [ ] A batch CSV of 5 rows returns 5 sets in a live run.
- [ ] Content credentials verify on a downloaded image.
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
| FLUX control weights carry a non-commercial license | Use the SDXL ControlNet path (already licensed and running) and record the decision. |

## Close out (required)

1. Verify every Definition of done line with the actual command output in front of you. Never claim a line you did not verify.
2. Commit with explicit paths and a subject that describes the diff (`type(scope): what changed and why a reader cares`).
3. If every line passes, delete this file in that commit (`git rm prompts/finish/206-twin-07-product-shots.md`) and append a dated entry to [_context/twin-PROGRESS.md](_context/twin-PROGRESS.md) with the commit SHAs. If an owner action or outside party is the last step, finish everything else, leave this file, and log exactly what remains and who owns it.
4. Final report: what step 0 measured; what changed (files and SHAs); evidence per Definition of done line; the single batched owner message if any; one-line judgment calls. No trailing questions.
