# Multiplayer SDK for creator scenes: make any published scene shared and live (presence, synced objects, shared state) on our own game server

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/059-studio-w10-multiplayer-sdk.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/059-studio-w10-multiplayer-sdk.md`.

**Priority:** P3 (Later) · **Area:** interactive worlds, multiplayer server, developer building blocks · **Dev port:** 5059 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row W10 ("Multiplayer for creator-made scenes (shared state, presence)", Partial, L, Later)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/059-studio-w10-multiplayer-sdk` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/059-studio-w10-multiplayer-sdk`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5059 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/059-studio-w10-multiplayer-sdk.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

**This row is L-sized and may not finish in one session.** Ship a usable, tested first slice pushed to main (defined in "First slice" below), then log in the progress file exactly what is left. Keep this order runnable again later: Step 0 detects what exists, and a rerun continues from there.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -60 prompts/finish/_context/studio-PROGRESS.md   # earlier W10 entries say where the last run stopped
curl -s https://three.ws/api/version | head -c 300; echo
curl -s https://mp.three.ws/health; echo
grep -n "W10 " docs/3d-studio-roadmap.md

# Has any of this landed?
ls multiplayer/src/rooms/ | grep -i scene
ls src/shared/scene-multiplayer/ 2>&1
grep -n "gameServer.define" multiplayer/src/index.js

# The patterns to reuse
sed -n 1,60p multiplayer/src/rooms/StudioRoom.js
grep -n "^export\|class " multiplayer/src/studio-schemas.js multiplayer/src/guest-token.js multiplayer/src/presence-token.js multiplayer/src/room-compat.js
grep -n "^export" src/shared/game-server-url.js src/shared/colyseus-connect.js
cat multiplayer/package.json | head -25
grep -n "sync" api/_lib/scene-forge/three-live-guide.md | head -3

# Optional neighbours (used when present)
ls src/shared/scene-components/ src/three-scene/ 2>&1
```

## What is known (re-verify)

- **The game server** is `multiplayer/` (Colyseus 0.16, `@colyseus/schema` 3.0.76; read `multiplayer/README.md`). One Node process hosts `walk_world` (`WalkRoom`), `agora_world`, `irl_world`, `clash_arena`, `stage_world` and `studio_world` (`multiplayer/src/rooms/StudioRoom.js`: the AR Studio's shared build rooms, keyed by `roomKey`, with owner-gated edits, finite-only payloads, a 10 Hz patch rate, per-client op budgets, per-room and per-owner caps, a heartbeat reaper, schemas in `multiplayer/src/studio-schemas.js`). Rooms are registered with `gameServer.define(...)` in `multiplayer/src/index.js`. Local: `npm run dev:multi` boots it on `:2567` with no credentials (memory-only). Tests: `multiplayer/test/*.test.js` (`node --test`), `tests/studio-room.test.js`, `tests/colyseus-connect.test.js`.
- **Production:** the server runs as the `multiplayer` container on the Oracle host `three-ws-amd`, reachable at `wss://mp.three.ws` since 2026-12-18 (commit 6ba7b67ce; `https://mp.three.ws/health` answered `{"ok":true,"name":"three.ws-multiplayer",...}` that day). Redeploying it is an owner step. The live release was hand-patched on 2026-12-18, so any production deploy must be built from commit 41b57980 or later.
- **Clients** resolve the server with `defaultGameServerUrl()` in `src/shared/game-server-url.js` (runtime override, localhost, `<meta name="game-server">`, Vite env) and join with the bounded join in `src/shared/colyseus-connect.js` (never hangs on a half-open socket).
- **What creators have today:** `/play` multiplayer is a fixed world; Scene Studio has edit-time co-editing (Yjs, `src/scene-studio/collab/`, `docs/scene-studio-co-editing.md`), not play-time sharing; Scene Forge scenes accept a three-live `sync` trait ("multi-user shared-room transform sync") whose transport is three-live's own (measure whether it does anything on three.ws today). There is no SDK that makes a creator's published scene multiplayer.

## First slice (must ship this session)

1. **Room** `multiplayer/src/rooms/SceneRoom.js` registered as `scene_world` with `filterBy(['sceneId'])`, schemas in `multiplayer/src/scene-schemas.js`: players (id, display name, color, head position and yaw, optional avatar URL validated like `avatar-url.js`), synced objects keyed by a creator-assigned id (position, quaternion, scale, visible, owner id, lock holder), and a small shared key-value state (string keys, JSON values, size-capped). Server rules copied from `StudioRoom`'s discipline: finite-only numbers, per-client op budget, caps per room (players, objects, state bytes), owner and lock checks (only the lock holder moves a locked object; locks expire on disconnect), heartbeat reaper, unknown-message guard from `room-compat.js`. Guests join with the existing guest token flow; no account needed to join a public scene.
2. **Client SDK** `src/shared/scene-multiplayer/index.js`: `joinScene({ sceneId, scene, camera, name, serverUrl })` returning `{ players, syncObject(object, { id, owner: 'shared' | 'me' }), unsync(object), lock(object), unlock(object), state: { get, set, on }, on('player-join' | 'player-leave' | 'state' | 'disconnect'), leave() }`. Remote transforms are interpolated (100 to 150 ms buffer), local ones sent at most at the room's patch rate and only when changed. Presence avatars: simple capsules with name labels, or the player's avatar URL when given. Uses `defaultGameServerUrl()` and the bounded join; reconnects with backoff and resubscribes.
3. **Scene Studio Player integration:** a "Multiplayer" toggle in the Project settings (wrapper module) that, when on, makes Play join `scene_world` with the scene's id and sync every object whose `userData.components.sync` (or `userData.sync`) is set; a small "Sync" checkbox in the object panel sets it (undoable). When the scene-component registry exists, register `sync` as a component; when it does not, read the flag directly.
4. **Tests:** server unit tests in `multiplayer/test/scene-room.test.js` (join, sync, lock rules, caps, op budget, reaper) against a real local Colyseus server; a two-browser Playwright test on `http://localhost:5059/scene` plus `npm run dev:multi`: two contexts open the same scene with Multiplayer on, each sees the other's presence, a synced cube moved in one appears moved in the other within 500 ms, and a locked cube cannot be moved by the other. Screenshots under `prompts/finish/_context/studio-shots/w10/`.
5. **Docs:** `docs/scene-multiplayer.md` (the SDK API, limits, privacy: what is shared with other players) linked from `docs/scene-studio.md` and `multiplayer/README.md` (add the `scene_world` row to its room table). Changelog entry.

## After the first slice (continue if the session allows; otherwise log as left)

6. Publish-zip support: bundle the SDK into the Scene Studio publish zip so a hosted build joins `wss://mp.three.ws` (the server origin allow-list in `multiplayer/README.md` must admit the hosting origin; document what a creator must set).
7. Scene Forge: map the three-live `sync` trait onto `scene_world` for scenes played on three.ws, if Step 0 showed three-live's own sync does nothing here.
8. `<three-scene multiplayer>` when `src/three-scene/` exists.
9. A public script build of the SDK (`https://three.ws/scene-mp/<version>/scene-mp.js`) alongside the `<agent-3d>` lib release; the release itself is an owner step.
10. Private scenes: a signed join ticket from the API (reuse `presence-token.js` or `world-access-pass.js`) so only invited players join.

## Definition of done (first slice)

- [ ] `cd multiplayer && npm test` passes, including `scene-room.test.js`; `npx vitest run tests/studio-room.test.js tests/colyseus-connect.test.js` still passes.
- [ ] The two-browser Playwright test passes against a local `npm run dev:multi`.
- [ ] `grep -n "scene_world" multiplayer/src/index.js multiplayer/README.md` finds the registration and the doc row.
- [ ] `docs/scene-multiplayer.md` exists; changelog updated.
- [ ] The progress log entry lists which of tasks 6 to 10 shipped (with hashes) and which are left. Roadmap row W10: tick only when tasks 1 to 10 are all done; otherwise update the row's Today column to say what exists, and leave this order in `prompts/incomplete/` with a dated `**Status:**` line naming what is left.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| Production server needs the new room | Owner step: redeploy the `multiplayer` container per `multiplayer/README.md` "Deploy (Oracle, production)", built from 41b57980 or later. Never deploy it yourself. Everything is proven locally. |
| `npm ci` in `multiplayer/` on a full disk | Install it in the `/tmp` checkout; `tests/multiplayer-lockfile.test.js` must still pass (no lockfile drift). |
| Colyseus schema version pinning | `tests/multiplayer-colyseus-pin.test.js` guards it; do not bump Colyseus in this order. |
| Redis or Upstash not reachable locally | The server boots memory-only without them by design; the scene room keeps no durable state in this slice. |
| Two Playwright contexts on one machine are slow | Raise the sync assertion window only with a measured reason, and report the measured latency. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/059-studio-w10-multiplayer-sdk main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5059` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/059-studio-w10-multiplayer-sdk`, log the state in the progress file, delete the ref later once the work is on main. |
| You want to see it in production | Owner step. Put the deploy command (`deploy/oracle/up.sh` per `docs/ops/oracle-production.md`) in the owner message; never run it. |

## Report

End the session with exactly this, nothing else:

1. **Step 0 output:** the measured starting state in a few lines (what already existed, what was missing).
2. **Commits pushed:** each hash with its subject, and `git log threews/main --oneline -5`.
3. **Tests:** the commands you ran and their pass/fail summary; screenshots or recordings with their paths.
4. **Live vs main:** what is only on main (everything, until the owner deploys) and what `curl -s https://three.ws/api/version` reported.
5. **Owner steps (one batched list):** deploys, publishes or anything else gated, each with its exact command.
6. **Judgment calls:** one line each.
7. **Found, not fixed:** bugs outside this order's scope, with file paths.
