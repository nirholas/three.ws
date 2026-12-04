# twin 06: Home configurator, a floor plan becomes a walkable house with priced, rule-checked options

**Status (2026-12-02, update 2):** built and committed (fe51a0cfb, 6b9661f79, cac0563d0, 47578999c, c60178229, c11f638f7; furnishing and PDF fixes 57e8e2b26, 9425dc7f2, 9abc1ab16; phone-budget furniture 4de17fd13, 122f866d5). Measured on the devbox: PDF drop to furnished house 29.1 s (target 60 s; 16 pieces placed, rooms named by production vision, no page errors); furniture slimmed from 55.4 MB to 11.0 MB for the two-bed apartment; buyer page under phone emulation loads in 11.8 s with option switches of 29 to 71 ms, no console problems and no overflow. Remaining owner items: real-phone dollhouse and walk fps (30 fps target; needs a physical phone), and the three-ws-api code deploy that ships the slimmed furniture data (production still serves the old home.json). See [_context/twin-PROGRESS.md](_context/twin-PROGRESS.md). Source: [docs/research/openusd-twin-startups-2026-12.md](../../docs/research/openusd-twin-startups-2026-12.md).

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

The pre-construction vendor lets buyers configure and walk a home before it is built, with options wired to the builder's ERP so only buildable choices appear; category rivals add a rules engine and pixel streaming. We have the floor plan vectorizer, material variants in `<agent-3d>`, AR, walk mode, splat capture of real show homes and a voice agent that can host. This order delivers it in a phone browser with no streaming bill.

## Step 0: re-derive the current state

    git log --oneline -- src/floorplan api/floorplan.js | head
    sed -n 1,40p src/khr-variants.js; grep -n "variant" src/element.js | head
    sed -n 1,30p api/_lib/ar-launch.js

## Tasks

1. **Plan to house.** From the vectorized plan: extruded walls with real door and window openings (three-bvh-csg, MIT, or opening-aware extrusion), floors per room, ceilings, a parametric roof (hip or gable), and a facade elevation option. Furnish each room by type from the catalog, with Forge filling gaps.
2. **Options and rules.** A versioned options file (JSON, or CSV exported from the builder's ERP) of option groups (flooring, cabinets, counters, fixtures, elevation, structural upgrades) with prices, plan applicability and rules (requires, excludes, only-with). One pure rules module runs in the browser and on the server so a price the buyer sees is a price the server will honor. Material options map to `KHR_materials_variants` through the existing module; structural options swap geometry.
3. **Buyer page.** `/homes/:plan`: orbit, walk and dollhouse views; option picker with live price and rule explanations ("Requires the 9 ft ceiling package"); save and share a configuration link; itemized PDF summary; AR placement on the lot (existing AR path); an agent host that answers plan questions from the options file.
4. **Builder side.** No admin page (owner rule): a local CLI (`--prod-env`) uploads plans and options files, and an optional webhook ingests ERP CSV exports on a schedule.
5. **Lead capture.** A buyer can request a call or reserve a lot; this posts to the builder's configured endpoint. No payment in this order.
6. **Docs.** `docs/home-configurator.md`.

## Definition of done

- [ ] Rules module unit tests: requires, excludes, plan applicability, price totals, and server rejection of a tampered configuration.
- [ ] A real PDF floor plan becomes a walkable, furnished house in under 60 seconds in a browser (measured), with doors where the plan has doors.
- [ ] On a mid-range phone the buyer page holds 30 fps or better and the option switch updates in under 200 ms (measured).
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
| Floor plan endpoint has not landed yet | Run the vectorizer module in a Web Worker directly and switch to the endpoint when it lands. |

## Close out (required)

1. Verify every Definition of done line with the actual command output in front of you. Never claim a line you did not verify.
2. Commit with explicit paths and a subject that describes the diff (`type(scope): what changed and why a reader cares`).
3. If every line passes, delete this file in that commit (`git rm prompts/awaiting-owner/205-twin-06-home-configurator.md`) and append a dated entry to [_context/twin-PROGRESS.md](_context/twin-PROGRESS.md) with the commit SHAs. If an owner action or outside party is the last step, finish everything else, leave this file, and log exactly what remains and who owns it.
4. Final report: what step 0 measured; what changed (files and SHAs); evidence per Definition of done line; the single batched owner message if any; one-line judgment calls. No trailing questions.
