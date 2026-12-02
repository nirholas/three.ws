# twin 03: Live industrial twin, MQTT and OPC UA tags bound to 3D geometry with guarded writes

**Status (2026-12-02):** every DoD line verified except applying `20261201130000_twin_industrial.sql` to production, which the owner applies (`npm run db:status`, then `npm run db:migrate`). Commits 45ca1217f, cb4adf397, 4d335749a, 01ea6e441 (page, swept in by order 203), 5047f0fa3, 376165c62 (OPC UA dial-out relay, swept in by a sibling commit). Source: [docs/research/openusd-twin-startups-2026-12.md](../../docs/research/openusd-twin-startups-2026-12.md).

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

The automation vendor sold a live-synced factory twin and was acquired into an enterprise PLM suite on 2025-07-11, leaving small and mid-size factories without a startup option. Our live home twin already proves the hard pattern (multi-tenant bridge, SSE into a 3D scene, ghosts for unreachable devices, stale versus disconnected, guarded writes that answer 409, agent tools). This order generalizes it to industrial protocols.

## Step 0: re-derive the current state

    sed -n 1,60p docs/home-scene.md
    ls api/_lib/home; grep -rn "class .*Bridge\|export function" api/_lib/home/*.js | head -30
    npm view mqtt license version; npm view node-opcua license version

## Tasks

1. **Adapter interface.** Extract the protocol-independent part of the home bridge runtime into a twin bridge with an adapter interface (connect, browse, subscribe, read, write, health). Home Assistant becomes the first adapter with no behavior change (its existing tests must stay green). Do not regress the measured home latency.
2. **MQTT adapter.** `mqtt` (MIT): topic browsing, JSON and Sparkplug B payloads, TLS and username or certificate auth, credentials encrypted with the existing connection store.
3. **OPC UA adapter.** `node-opcua` (MIT): endpoint discovery, security modes, address-space browse, monitored items with deadband, method calls. For plants that cannot accept inbound connections, reuse the dial-out relay pattern from the home campaign.
4. **Binding editor.** In the twin page, click any mesh and bind a tag: color ramp by value, rotate or translate by value, a floating readout, alarm thresholds with an amber or red outline. Bindings are stored per twin and validated by one pure module shared with the server.
5. **History.** Downsampled tag history in Postgres (migration via the documented `db:status` then `db:migrate` flow), trend sparkline on hover, CSV export.
6. **Agent.** Tools to list tags, read current and historical values, explain an alarm, and propose a setpoint change. Every write goes through the existing confirmation protocol and approvals inbox; writes are never automatic.
7. **Semantics.** Import an Asset Administration Shell (AAS) package with the BaSyx SDK models (MIT) to name and group tags.
8. **Page and docs.** `/twin/:id` reusing the home scene renderer, with a scene loaded from GLB or USD (order 201). `docs/industrial-twin.md`.

## Definition of done

- [ ] Integration tests against a real Mosquitto broker (EPL-2.0 or BSD-3-Clause) and a real OPC UA server (node-opcua's server) in the test harness, covering subscribe, reconnect, stale, disconnected and a guarded write that returns 409 until approved.
- [ ] Home Assistant tests unchanged and green; home latency re-measured and recorded.
- [ ] A browser session shows a bound mesh change color within 250 ms of a published MQTT value (measured and recorded).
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
| No real plant to connect to | Run node-opcua's sample server and a Mosquitto container with a publisher replaying a recorded production trace; these are real protocols, not mocks. |

## Close out (required)

1. Verify every Definition of done line with the actual command output in front of you. Never claim a line you did not verify.
2. Commit with explicit paths and a subject that describes the diff (`type(scope): what changed and why a reader cares`).
3. If every line passes, delete this file in that commit (`git rm prompts/finish/202-twin-03-live-industrial-twin.md`) and append a dated entry to [_context/twin-PROGRESS.md](_context/twin-PROGRESS.md) with the commit SHAs. If an owner action or outside party is the last step, finish everything else, leave this file, and log exactly what remains and who owns it.
4. Final report: what step 0 measured; what changed (files and SHAs); evidence per Definition of done line; the single batched owner message if any; one-line judgment calls. No trailing questions.
