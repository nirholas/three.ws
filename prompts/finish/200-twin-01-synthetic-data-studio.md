# twin 01: Synthetic Data Studio, labeled training datasets from Forge and catalog assets

**Status (2026-12-02, update 5):** every Definition of done line is verified except production reachability, which waits on the owner-gated three-ws-api code deploy. Since update 4: the production synthetic-data worker now carries the whole photoreal pass (SAM 2 and its pinned checkpoint baked into the image, COSMOS_URL and COSMOS_KEY set; 8a8fe75aa, revision 00003-785). The first production photoreal job dropped both frames (IoU 0.60 and 0.80). Diagnosis: a shaded red crate was prompted as brown, and Cosmos draws about 6 px above its depth control in every scene and frame. Both were fixed test-first (b1f01cf80 lit-side colours, e15a34c80 registration before the gate), and the worker version was bumped (b8be628a4). Rerun on revision 00004-rzx (job c54d80e7c46a5c9a87b5ce3efc03070589531899): 2 of 2 frames transferred at IoU 0.9086 and 0.903, in 1264 s from a cold Cosmos. Remaining (owner): deploy three-ws-api so /api/synthetic and the MCP tool are reachable on three.ws, since production answers 404 for /api/synthetic today. Earlier work: recipe, API, MCP, /synthetic page, worker, 500-image checks, auto-label 18 of 18; see docs/synthetic-data.md and [_context/twin-PROGRESS.md](_context/twin-PROGRESS.md). Source: [docs/research/openusd-twin-startups-2026-12.md](../../docs/research/openusd-twin-startups-2026-12.md).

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

The synthetic-data vendor in the research doc sells physically based, fully labeled computer-vision datasets, quote-only, through a hosted platform, a Python SDK and an MCP server. We already own most of the inputs: thousands of labeled assets (CC0 library plus NVIDIA SimReady, CC BY 4.0), Forge to generate any missing class on demand, semantic labels on every USD export, Cosmos depth and edge conditioning for photoreal passes, MCP servers, and x402 payments. What is missing is the generator itself. This is the highest-revenue order in the campaign.

## Step 0: re-derive the current state

    ls workers | grep -E "cosmos|usd-export|texture"; sed -n 1,40p docs/cosmos.md
    node -e "const c=require('./public/objects/simready/catalog.json'); console.log(Array.isArray(c)?c.length:Object.keys(c).length)"
    grep -n "semantic" api/_lib/usd-export.js | head
    gh api repos/google-research/kubric/license --jq .content | base64 -d | head -5
    gh api repos/princeton-vl/infinigen/license --jq .content | base64 -d | head -5

## Tasks

1. **Recipe format.** A versioned JSON dataset recipe: classes (catalog ids, Forge prompts, or uploaded GLBs), counts per class, scene recipe (tabletop, warehouse floor, indoor room via Infinigen, aerial, studio), randomization ranges (pose, scale, materials, lighting, HDRI, distractors, occlusion, camera intrinsics and extrinsics), sensor (RGB, depth, normals, optional thermal-style or noise model), image count and resolution, and output formats. One pure validator module shared by client and server, with unit tests.
2. **Browser preview lane.** A page `/synthetic` that renders labeled preview frames instantly in three.js from the recipe: RGB, an instance-ID pass (flat unlit ID colors), a semantic pass, depth, and 2D boxes drawn over the frame. Exact labels come from geometry (ID passes and projected bounds), never from image models. Let the user scrub through seeds before paying.
3. **Batch worker.** `workers/synthetic-data/` on Cloud Run GPU: Kubric (Apache-2.0) for randomization and ground truth (RGB, depth, normals, instance and semantic segmentation, 2D and 3D boxes, keypoints for rigged assets), Infinigen (BSD-3-Clause) for the indoor scene recipe. Inputs are meshopt-decoded GLBs from our catalog and Forge. Writes COCO, YOLO and KITTI plus a FiftyOne-loadable manifest and a `report.json` (seed, recipe hash, counts, class histogram, per-image label stats) to GCS, zipped. Content-addressed jobs like the USD export worker, so a repeated recipe returns at once.
4. **Photoreal pass (optional per job).** Route rendered frames through the existing Cosmos worker with depth and edge conditioning to close the sim-to-real gap. Labels stay pixel-exact because they come from the render, and the report records which images were transferred. Measure label alignment on a sample (mask IoU between the conditioning silhouette and a SAM 2 mask of the output) and drop frames below a threshold.
5. **API, MCP, payment.** `POST /api/synthetic` (create job, quote first), `GET /api/synthetic/:id` (status, preview grid, download), an MCP tool `generate_synthetic_dataset` on the 3D MCP server, and x402 pricing per 1,000 images with Solana as the first rail and a free preview tier. The quote is shown before any job runs.
6. **Auto-label real images (second lane).** Upload real images, label them with SAM 2 (Apache-2.0) plus the recipe's class prompts, and export in the same formats for review in CVAT (MIT). This matches the vendor's "auto-label your real data" offer.
7. **Docs.** `docs/synthetic-data.md` with the recipe schema, a worked example (a forklift dataset), the label guarantees, prices and the MCP call.

## Definition of done

- [ ] Recipe validator unit tests, including rejection of out-of-range randomization and unknown classes.
- [ ] A real batch job of at least 500 images completes on the worker; the COCO file loads in FiftyOne (`fiftyone.Dataset.from_dir`) and `pycocotools` with zero errors, and a spot check of 20 masks against their RGB frames shows correct alignment.
- [ ] A real model trained for one epoch on the dataset (any small detector) runs end to end, proving the format is usable, and the result is recorded in the doc.
- [ ] The MCP tool returns a quote, then a dataset URL, in a live call.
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
| Kubric pip build is stale (2023) | Build from the repo at a pinned commit in the worker Dockerfile; record the commit in the README. |
| Infinigen is too heavy for one job | Pre-generate a pool of indoor scenes offline to GCS and sample from it per job. |

## Close out (required)

1. Verify every Definition of done line with the actual command output in front of you. Never claim a line you did not verify.
2. Commit with explicit paths and a subject that describes the diff (`type(scope): what changed and why a reader cares`).
3. If every line passes, delete this file in that commit (`git rm prompts/finish/200-twin-01-synthetic-data-studio.md`) and append a dated entry to [_context/twin-PROGRESS.md](_context/twin-PROGRESS.md) with the commit SHAs. If an owner action or outside party is the last step, finish everything else, leave this file, and log exactly what remains and who owns it.
4. Final report: what step 0 measured; what changed (files and SHAs); evidence per Definition of done line; the single batched owner message if any; one-line judgment calls. No trailing questions.
