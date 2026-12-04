# twin 05: Reality capture to twin, lidar ingest, streamed point clouds, measured plans and IFC

**Status (2026-12-02):** built and committed; worker live (min 0, revision 00002), live /ingest of Autzen COPC (10.4M pts, 164 s) and live /extract of the HL2 bedroom (x span 3.529 m vs 3.54 m reference, IFC4 validates clean in IfcOpenShell); API env set. Open: 30 fps laptop measurement, an owner step (Benchmark button on the page). Source: [docs/research/openusd-twin-startups-2026-12.md](../../docs/research/openusd-twin-startups-2026-12.md).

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

The asset-store vendor builds large factory twins from lidar point clouds. We already turn video into dense point clouds and 360 captures into splats, but we cannot ingest real scanner formats, stream large clouds, or exchange BIM. This order closes that with permissive tools.

## Step 0: re-derive the current state

    sed -n 1,30p workers/model-video2scene/README.md
    npm view copc license version; npm view 3d-tiles-renderer license version; npm view web-ifc license version
    gh api repos/PDAL/PDAL/license --jq .content | base64 -d | head -5

## Tasks

1. **Ingest worker.** `workers/pointcloud-ingest/` (CPU, Cloud Run): PDAL (BSD) reads LAS, LAZ, E57 and PLY (our own video2scene output included), reprojects, denoises, and writes COPC to GCS. Large uploads use resumable signed URLs.
2. **Streaming viewer.** Render COPC in three.js with level of detail using `copc` (MIT) and `3d-tiles-renderer` (Apache-2.0), or Potree (BSD-2-Clause) as reference. Color, intensity and classification modes, eye-dome lighting, a measure tool, and section boxes.
3. **Structure extraction.** Open3D (MIT) RANSAC plane fitting for floors, walls and ceilings; a floor-height slice rasterized and passed to our floor plan vectorizer for walls, doors and rooms with measured positions. SpatialLM is Llama-licensed and gated: do not adopt it without the owner's yes.
4. **Twin output.** Extruded walls plus the cloud as a reference layer, exported to USD (export worker) and glTF.
5. **IFC.** Load and save IFC with web-ifc (MPL-2.0, unmodified) and That Open components (MIT): walls from step 3 become IfcWall and IfcSpace; an existing IFC model loads into the viewer alongside the scan for clash checking.
6. **Docs.** `docs/reality-capture-twin.md`.

## Definition of done

- [ ] A real public lidar dataset of at least 50 million points (record the source and its license) streams at 30 fps or better on a mid-range laptop, measured.
- [ ] Extracted floor plan of a scanned room is within 5 cm of a hand measurement on the same scan.
- [ ] IFC written by us opens in IfcOpenShell (`ifcopenshell.open`) with valid schema; worker tests pass.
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
| No lidar file at hand | Use an openly licensed public scan (USGS 3DEP is public domain) and our own video2scene PLY outputs. |

## Close out (required)

1. Verify every Definition of done line with the actual command output in front of you. Never claim a line you did not verify.
2. Commit with explicit paths and a subject that describes the diff (`type(scope): what changed and why a reader cares`).
3. If every line passes, delete this file in that commit (`git rm prompts/awaiting-owner/204-twin-05-reality-capture-to-twin.md`) and append a dated entry to [_context/twin-PROGRESS.md](_context/twin-PROGRESS.md) with the commit SHAs. If an owner action or outside party is the last step, finish everything else, leave this file, and log exactly what remains and who owns it.
4. Final report: what step 0 measured; what changed (files and SHAs); evidence per Definition of done line; the single batched owner message if any; one-line judgment calls. No trailing questions.
