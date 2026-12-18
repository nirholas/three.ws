# Animation state machines and blend trees: per-avatar graphs of states and transitions, blend by speed, with an editor and a runtime

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/039-studio-w4-animation-state-machines.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/039-studio-w4-animation-state-machines.md`.

**Priority:** P2 (Next) · **Area:** 3D studio, avatars, animation · **Dev port:** 5039 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row W4 ("Animation state machines and blend trees", Partial, M, Next)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/039-studio-w4-animation-state-machines` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/039-studio-w4-animation-state-machines`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5039 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/039-studio-w4-animation-state-machines.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "W4 " docs/3d-studio-roadmap.md

# The existing pure state machine and its consumers
wc -l src/animation-state-machine.js
grep -n "^export\|DEFAULT_STATES\|DEFAULT_TRANSITIONS\|fire(" src/animation-state-machine.js | head -20
grep -n "AnimationStateMachine\|animationGraph\|_sm\b\|\.fire(" src/agent-avatar.js | head -20
grep -n "animationGraph\|buildAnimGraphPayload" src/agent-edit.js | head
grep -n "animationGraphSchema\|animationGraph" api/agents/_id/_sub.js | head
npx vitest run tests/animation-state-machine.test.js tests/animation-slots.test.js tests/choreography.test.js 2>&1 | tail -5

# Has a graph runtime or blend tree landed already?
ls src/ | grep -i "anim.*\(graph\|blend\)"
grep -rn "blend1d\|blendTree\|animgraph" src/ api/ --include=*.js | head

# Where speed is known today (drives the blend parameter)
grep -n "speed\|walk'\|'run'" src/walk.js | head -20
```

## What is known (re-verify)

- **`src/animation-state-machine.js`** (336 lines) is pure: no three.js, no DOM, no async. Fixed roles `idle`, `talk`, `walk`, `react`, `emote`, `listen`, `think` (`DEFAULT_STATES`), event-driven transitions (`DEFAULT_TRANSITIONS`: `speak`, `speak-end`, `walk`, `walk-end`, ...), one-shots with a return stack, and a gesture layer (`GESTURES`, `playGesture`, `endGesture`). Playback is a single `onTransition({ state, clip, crossfade })` callback. Per-agent overrides come from `meta.animationGraph` (only the clip per role). Tests: `tests/animation-state-machine.test.js`.
- **Consumers:** `src/agent-avatar.js` builds `new AnimationStateMachine(this.identity?.animationGraph || {}, ...)` (near line 370) and calls `fire('speak')`, `fire('speak-end')` and others. `src/agent-edit.js` edits the graph (`buildAnimGraphPayload()`, saved with `animations` near line 867). The API validates it with `animationGraphSchema` (zod) in `api/agents/_id/_sub.js`. Docs: `docs/choreography.md`, `docs/tutorials/animate-your-agent.md`.
- **Playback:** `src/animation-manager.js` (crossfades three.js `AnimationAction`s), `src/runtime/animation-slots.js`, shared clip library at `/animations/manifest.json` (retargeted by `playClip`, see `docs/web-component.md`). Today there is no parameter (speed, grounded) and no blending of more than two clips by weight: walk and run hard-switch.
- **A node canvas already exists** in `/forge/workflows` (`src/forge-workflows/`, typed ports). Check whether its canvas can be reused for the graph editor before writing a new one; a small SVG canvas is fine if reuse costs more than it saves.

## Tasks

1. **Graph model** `threews.animgraph.v1` in `src/animation-graph.js` (pure): `parameters` (`float`, `bool`, `trigger`, with defaults), `states` (each either `{ clip, loop, speed }` or `{ blend1d: { param, children: [{ clip, threshold }] } }`), `transitions` (`from` (a state or `any`), `to`, `conditions` like `{ param: 'speed', op: '>', value: 1.5 }` or a trigger name, `duration`, `exitTime`), `entry`. A `validateGraph()` that returns plain-sentence errors, and `migrateLegacyGraph(meta.animationGraph)` that turns today's role-to-clip overrides plus the default transitions into an equivalent v1 graph. Unit tests: migration of every shape the API accepts today, unreachable states and unknown clips reported.
2. **Evaluator** (pure, same file or `src/animation-graph-eval.js`): `createGraphState(graph)`, `setParam`, `trigger`, `tick(dt)` returning the target weights per clip for this frame (crossfade progress and 1D blend weights by linear interpolation between neighbouring thresholds, weights always sum to 1). Tests: speed 0 is idle 1.0; a speed exactly between walk and run thresholds gives 0.5 / 0.5; a transition mid-crossfade interrupted by another resolves without a weight jump.
3. **Runtime** `src/animation-graph-runtime.js`: applies the evaluator's weights to three.js `AnimationAction`s through `src/animation-manager.js` (sync phase of locomotion clips in a blend so feet do not slide), and keeps `AnimationStateMachine.fire(event)` working by mapping events to triggers, so every caller of `fire` is unchanged. `src/agent-avatar.js` uses the runtime when the agent has a v1 graph and the old path otherwise.
4. **Persistence:** extend `animationGraphSchema` in `api/agents/_id/_sub.js` to accept v1 graphs (validated server-side with the same rules as `validateGraph`), keep accepting the legacy shape, size cap the payload. Test-first for the API change (`tests/` next to the existing sub-resource tests).
5. **Editor** in the agent editor (`src/agent-edit.js`, mounted where the animation graph is edited today): a canvas of states and transition arrows, a side panel for the selected state (clip picker from `/animations/manifest.json` and the GLB's own clips, blend children with thresholds) or transition (conditions, duration), a parameter panel with live sliders and trigger buttons that drive the avatar preview in real time, "Reset to default", undo/redo, keyboard reachable, works at 400 px width.
6. **Element API:** `<agent-3d>` gets `setAnimParam(name, value)` and `triggerAnim(name)`, documented in `docs/web-component.md`, so host pages and agents can drive the graph. `/walk` feeds the avatar's real ground speed into `speed` when the avatar has a v1 graph with that parameter.
7. **Docs:** update `docs/choreography.md` and `docs/tutorials/animate-your-agent.md` (graph schema, blend trees, the editor, the element API). Changelog entry.

## Definition of done

- [ ] `npx vitest run tests/animation-graph*.test.js tests/animation-state-machine.test.js tests/animation-slots.test.js tests/choreography.test.js tests/agent-avatar*.test.js` passes; the legacy state machine tests pass unchanged.
- [ ] An API test proves a v1 graph round-trips through the agent sub-resource endpoint and a legacy graph still saves.
- [ ] Playwright on the agent editor `http://localhost:5039/agent/<id>/edit` (`pages/agent-edit.html`, signed in as the QA account per the `self-unblock-playbook` skill): build idle/walk/run as a 1D blend on `speed`, drag the slider from 0 to max, and assert (through an exposed debug read of action weights, not pixels) that weights follow the thresholds; screenshot under `prompts/finish/_context/studio-shots/w4/`.
- [ ] `grep -n "setAnimParam\|triggerAnim" docs/web-component.md src/element.js` finds the documented methods.
- [ ] Docs and changelog updated; roadmap row W4 ticked.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| An agent's GLB lacks a run clip | Use the shared library clip retargeted by the existing `playClip` path; the editor lists both sources and says which one each state uses. |
| Feet slide in a blend | Sync normalized time across the blend's children (scale each action's time scale by its clip duration ratio); add a test on the computed time scales. |
| Old saved graphs in production data | Never rewrite stored data. Migrate on read with `migrateLegacyGraph`; save in v1 only when the owner edits and saves. |
| The forge-workflows canvas is too coupled to reuse | Write a small SVG canvas in the agent editor; note the decision in one line. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/039-studio-w4-animation-state-machines main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5039` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/039-studio-w4-animation-state-machines`, log the state in the progress file, delete the ref later once the work is on main. |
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
