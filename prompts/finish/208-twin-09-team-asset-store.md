# twin 09: Team asset store with references, versioned assets that update every scene that uses them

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

The asset-store vendor runs a cloud USD asset store for teams. We have a public catalog, saved models, remix lineage and content credentials, but no team workspace where a scene references an asset by id and picks up its new version, the way USD references work.

## Step 0: re-derive the current state

    grep -rn "workspace\|team" api/_lib --include=*.js -il | head
    sed -n 1,30p api/catalog.js
    grep -rn "lineage" api/_lib --include=*.js -l | head

## Tasks

1. **Workspaces.** Team workspaces with members and roles (owner, editor, viewer), reusing existing auth and households-style membership if present.
2. **Versioned assets.** Assets with immutable versions, semantic labels, license and attribution fields, thumbnails, and lineage (Forge prompt, remix parent, scan source).
3. **References.** Scenes (Scene Studio and twins) store references (asset id plus version policy: pinned or latest). Updating an asset prompts every referencing scene; USD export writes real USD references with a payload per asset.
4. **Search.** Text and embedding search across the workspace, filters by class, license and polycount, and one-click use in Scene Studio, Synthetic Data Studio (order 200) and Product Shots (order 206).
5. **API and MCP.** REST under `/api/workspaces/:id/assets` and MCP tools to search and fetch.
6. **Docs.** `docs/asset-store.md`.

## Definition of done

- [ ] Migration applied via the documented status-then-migrate flow; unit tests for version policy resolution.
- [ ] In a browser: update an asset, see a referencing scene offer the new version and apply it.
- [ ] Exported USD contains references that resolve in usdchecker with 0 errors.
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
| Membership model unclear | Reuse the households role model from the home campaign; record the choice in one line. |

## Close out (required)

1. Verify every Definition of done line with the actual command output in front of you. Never claim a line you did not verify.
2. Commit with explicit paths and a subject that describes the diff (`type(scope): what changed and why a reader cares`).
3. If every line passes, delete this file in that commit (`git rm prompts/finish/208-twin-09-team-asset-store.md`) and append a dated entry to [_context/twin-PROGRESS.md](_context/twin-PROGRESS.md) with the commit SHAs. If an owner action or outside party is the last step, finish everything else, leave this file, and log exactly what remains and who owns it.
4. Final report: what step 0 measured; what changed (files and SHAs); evidence per Definition of done line; the single batched owner message if any; one-line judgment calls. No trailing questions.
