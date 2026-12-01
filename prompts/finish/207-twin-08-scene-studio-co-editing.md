# twin 08: Real-time co-editing in Scene Studio, presence, cursors, pinned comments and shared undo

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

Every vendor in the research doc leans on a proprietary collaboration server for "live collaboration". Scene Studio is single-user today. Yjs gives us a shared scene document with presence and offline merge, under MIT.

## Step 0: re-derive the current state

    sed -n 1,40p src/scene-studio/README.md; ls src/scene-studio
    grep -n "version" api/scene/agent.js | head
    npm view yjs license version; npm view y-websocket license version

## Tasks

1. **Shared document.** Map the editor's scene graph (objects, transforms, materials, lights) to a Yjs document. Vendored editor code stays untouched: integrate through the sibling-module pattern Scene Studio already uses, translating `editor.execute(Command)` to and from Yjs updates.
2. **Transport.** A y-websocket server route behind our auth (Cloud Run supports WebSockets), persisting snapshots into the same scene versions the agent tab writes, so history stays one timeline.
3. **Presence.** Avatars and names in the toolbar, each user's selection outline in their color, live cursors projected into the 3D view.
4. **Comments.** Pin a comment to a point on a mesh; threads, resolve, mention. Pins follow the object when it moves.
5. **Undo.** Per-user undo with `Y.UndoManager` so one person never undoes another's work.
6. **Agent as a participant.** The agent tab's edits appear as a named collaborator.
7. **Share.** Invite by link with viewer or editor role.

## Definition of done

- [ ] Two real browsers editing one scene converge within 200 ms on LAN (Playwright test with two contexts).
- [ ] Offline edits in one browser merge on reconnect without loss.
- [ ] Per-user undo verified in the test.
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
| Vendored editor has no hook for remote changes | Apply remote updates through the same Command objects the editor uses, from the sibling module. |

## Close out (required)

1. Verify every Definition of done line with the actual command output in front of you. Never claim a line you did not verify.
2. Commit with explicit paths and a subject that describes the diff (`type(scope): what changed and why a reader cares`).
3. If every line passes, delete this file in that commit (`git rm prompts/finish/207-twin-08-scene-studio-co-editing.md`) and append a dated entry to [_context/twin-PROGRESS.md](_context/twin-PROGRESS.md) with the commit SHAs. If an owner action or outside party is the last step, finish everything else, leave this file, and log exactly what remains and who owns it.
4. Final report: what step 0 measured; what changed (files and SHAs); evidence per Definition of done line; the single batched owner message if any; one-line judgment calls. No trailing questions.
