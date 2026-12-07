# best3d 02: Pixal3D fidelity lane and 1 to 4 image multi-view input in Forge

**Status (2026-12-05):** Re-run; left open because the last step belongs to the owner. Step 0: TencentARC/Pixal3D still MIT (2,724 stars, last push 2026-09-01); `npm run forge:lanes` shows 0 Pixal3D jobs in 7 days; `/api/forge?health=1` read the lane ok/idle while the worker URL answered Google's front-end 404 (the old project set every service to internal ingress on 2026-12-05), and `three-ws` has no L4 quota (requests auto-denied until the billing account is paid). A real 3-view request (fox renders, front/right/back, uploaded through `/api/forge-upload`) was submitted 8 times over 16 minutes on production and every answer was "busy or warming up, try again in a moment". That exposed two bugs, both fixed test-first: the poster renderer ignored `--orbit` (`b41ec15efa`), and Forge called an unreachable worker busy and retryable with a 90 s cooldown (fix in `7bb4223cf0`, swept into another session's commit with identical content: Pixal3D now answers `503 lane_offline`, not retryable, pauses the lane 30 minutes, and the page offers engine switches). Verified: the 14 pixal3d vitest files 719 passed; `workers/model-pixal3d` pytest 114 passed, 2 skipped; the new tests (`tests/forge-pixal3d-offline.test.js`, `tests/forge-lane-unreachable.test.js`, `tests/forge-throttle.test.js`) 35/35 on main; `npm run audit:docs` 18 findings, none in Forge files. Remaining, owner: make the billing account paid so `three-ws` gets L4 quota, deploy `model-pixal3d` there, set `MODEL_PIXAL3D_URL` on `three-ws-api` with `--update-env-vars`, then rerun the 3-view request (`REUSE_URLS` inputs already uploaded) and delete this file.

**Status (2026-11-04):** Moved from `068` into the owner-blocked band, because only the GPU deploy remains. Re-verified today: worker suite 87 passed, 1 skipped; the five pixal3d JS test files 75/75; `npm run audit:docs` 1 finding, unrelated (`docs/microsoft-marketplace-offer-plan.md`). Weights are now staged in `gs://three-ws-model-weights/pixal3d` (47.7 GB, plus `dinov3/` 1.2 GB and `birefnet/` 0.44 GB), so step (1) of OWNER-ACTIONS row 39 is done; the MV-Adapter rung is staged too: `pixal3d-mvadapter/` holds 63.0 GB across `sdxl-base/`, `sdxl-vae-fix/` and `mv-adapter/` (Cloud Build `8c196fd8-4335-4f0f-b018-0eec6ae58fd7` SUCCESS, log ends "mv-adapter weights staged"). Staging exposed a stager bug: a failed Hugging Face listing inside `done < <(list_repo ...)` is invisible to `set -e`, so the script printed "weights staged" and exited 0 having copied nothing; fixed with a regression test in both `workers/model-pixal3d` and `workers/model-trellis2` (`f6701eadd`). The stager needs `python3`, which `cloud-sdk` images lack; run it locally or in a Cloud Build step that installs `python3` first. What remains is the owner's: the `gcloud builds submit` deploy and the `MODEL_PIXAL3D_URL` env update in row 39, then one real 3-image generation.

**Evolve status (2026-10-11):** Everything except the production deploy is done. `workers/model-pixal3d/` is built and tested (81 passed, 1 skipped); `api/forge.js`, `api/_lib/forge-tiers.js`, `api/_lib/forge-options.js` and `api/_providers/gcp.js` register and wire the `pixal3d` backend end to end (1-4 images, `view_labels`, `fill_other_sides`, request-boundary validation, opt-in only, never a default or failover target); `src/forge.js` and `pages/forge.html` ship the "Match my photo" engine button, panel, and per-engine slot cap; docs, STRUCTURE.md row and the changelog entry are in. What remains is the owner-gated GPU deploy (row 39 of `_context/production-100-OWNER-ACTIONS.md`): `gcloud run services describe model-pixal3d --region us-central1` still answers "Cannot find service", so the lane reports `backend_unconfigured` in production and the first two Definition of done lines (a real 3-image request returning a GLB; the `forge_creations` row recording all input URLs) cannot be verified against production until that deploy lands. Commits: `5b4f31d05` (backend + worker + tests), `d85ce1936` (frontend UI), `192c01233` (docs + changelog).

How to run: paste this file's repo path into a fresh Claude Code chat in this repository and say "run this work order". Runnable now, no gate.

## Operating clause (binding)

- Read CLAUDE.md first, then [_context/best3d-00-CONTEXT.md](../finish/_context/best3d-00-CONTEXT.md). CLAUDE.md overrides everything, including this file.
- Finish 100% in this session. Never end the turn with a question, an option list, or an unexecuted plan. A judgment call goes in one line of the final report.
- The only permitted stops are the CLAUDE.md stop-and-ask gates: irreversible spend, git push or deploy, external posting, committing content that names a crypto project other than $THREE, destroying unrecoverable data. Batch every such ask into ONE message at the end.
- Commercial vendors are "Vendor A, B..." in every committed file. Open-source projects are named and credited.
- Verify each upstream license from its LICENSE file before adopting (see the license rules in the context file). Reference-only means build our own, never copy code.
- No mocks, fake data, placeholders, unfinished-work markers or commented-out code. The em-dash and en-dash characters are banned.
- Concurrent agents share this worktree: stage explicit paths only and commit finished work promptly.
- Before committing, run `npm run check:rules -- --paths <files you touched>`. It must exit 0.

## Why this matters

Multi-image input is table stakes at every serious vendor and Forge takes one image. TencentARC/Pixal3D (MIT) back-projects pixel features so the result matches the input photo; MV-Adapter (Apache-2.0) generates consistent extra views.

Source of the finding: [docs/research/3d-landscape-2026-10.md](../../docs/research/3d-landscape-2026-10.md).

## Step 0: re-derive the current state

    gh api repos/TencentARC/Pixal3D --jq '[.stargazers_count,.pushed_at[:10],.license.spdx_id]|@tsv'
    grep -rn "image_url\|imageUrl" api/forge* api/_lib/forge* -l 2>/dev/null | head
    ls workers/model-trellis2 2>/dev/null

## Tasks

1. Run Pixal3D inside the `workers/model-trellis2` image as a second entrypoint (they share the backbone) or as its own worker if dependencies conflict.
2. Extend the Forge request schema with `images: [url...]` (1 to 4) plus an optional view label (front, back, left, right). Validate count and dimensions at the boundary. Single image keeps working unchanged.
3. Add MV-Adapter as the optional view-synthesis rung: when only one image is given and the user picks "fill in the other sides", synthesize views first, then reconstruct.
4. Forge UI: a multi-image drop zone with view labels, the fidelity lane named "Match my photo", real progress from the worker.
5. Docs: api-reference.md Forge section, changelog entry, worker README.

## Definition of done

- [ ] A 3-image request returns a GLB and the forge_creations row records all input URLs.
- [ ] Single-image requests are byte-for-byte the same path as before (existing tests green).
- [ ] `npm test` passes for the touched areas and `npm run audit:docs` reports nothing new.
- [ ] Docs, STRUCTURE.md row where a surface or directory landed, and a `data/changelog.json` entry (then `npm run build:pages`).

## Never blocked

| Blocker | Resolution (act, do not ask) |
|---|---|
| Missing credential or env var | Follow the credential row of the CLAUDE.md self-unblock playbook; read it from the Cloud Run service with `node scripts/read-service-env.mjs`. |
| GPU quota | File the increase, route to another region or class, continue. |
| Upstream repo moved or changed license | Re-read the LICENSE file; if no longer permissive, switch to reference-only and build our own. |
| Weights missing | Stage them from `gs://three-ws-model-weights` or the upstream README. |

## Close out (required)

1. Verify every Definition of done line with the actual command output in front of you. Never claim a line you did not verify.
2. Commit with explicit paths and a subject that describes the diff (`type(scope): what changed and why a reader cares`).
3. If every line passes, delete this file in that commit (`git rm prompts/awaiting-owner/943-best3d-02-pixal3d-multiview.md`) and append a dated entry to [_context/best3d-PROGRESS.md](../finish/_context/best3d-PROGRESS.md) with the commit SHAs. If an owner action or outside party is the last step, finish everything else, leave this file, and log exactly what remains and who owns it.
4. Final report: what step 0 measured; what changed (files and SHAs); evidence per Definition of done line; the single batched owner message if any; one-line judgment calls. No trailing questions.
