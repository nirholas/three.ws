# Spatial audio: sounds placed in a scene with distance falloff, plus scene ambience, in the shared stage and Scene Studio

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws`, or say "run prompts/incomplete/041-studio-w6-spatial-audio.md". Self-contained: it depends on no other order and is safe to run alone, in any order, and in parallel with every other order. Its path: `prompts/incomplete/041-studio-w6-spatial-audio.md`.

**Priority:** P2 (Next) · **Area:** 3D studio, interactive worlds, embeds · **Dev port:** 5041 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md` row W6 ("Spatial audio", Gap, S, Next)

## Operating clause (binding)

- Read `CLAUDE.md` and `AGENTS.md` at the repo root first. They override this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then push; never force-push, never open a PR or a branch. The push target is the `threews` remote (`git push threews main`; in a fresh clone that is `origin`, same URL `https://github.com/nirholas/three.ws`). Work that does not build yet: push a snapshot to a hidden ref `git push threews HEAD:refs/wip/041-studio-w6-spatial-audio` (not a branch) and delete that ref once the work is on main. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Concurrent agents share this worktree. Stage explicit paths only (never `git add -A` / `git add .`). Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits). `grep -nP '[\x{2013}\x{2014}]' <changed files>` must print nothing.
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Any commit whose diff references a crypto project other than $THREE is a stop-and-ask (Binance, BNB Chain and CZ are pre-approved).
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a fresh clone under `/tmp` (`git clone --filter=blob:none https://github.com/nirholas/three.ws.git /tmp/041-studio-w6-spatial-audio`), pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack. Open-source libraries (MIT, Apache-2.0, BSD, ISC) are fine; record the license and bundle cost in the commit message, and lazy-load anything heavy so it never lands on another page's critical path.
- Public copy and docs promise only what the product really does. Every nirholas website honors Global Privacy Control. Never call Coinbase or xAI a "partner".
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name).
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live. `npm run db:migrate` APPLIES migrations immediately: never run it against production. No GitHub Actions.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (data/changelog.json + docs).
- Start a dev server only on this order's port: `npx vite --port 5041 --strictPort`. Stop only the processes you started.
- When every definition-of-done line is verified, tick the row in `docs/3d-studio-roadmap.md` (box in the phase list, Status column in the table, same commit, per "How to work an item" in that page), then `git mv prompts/incomplete/041-studio-w6-spatial-audio.md prompts/archive/` in its own closing commit and push. If only an owner step remains, leave the order in place and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: the order number and ID, what shipped (commit hashes), what you measured, what is left. Never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase threews main || git pull --rebase
df -h /home /tmp
git log --oneline -5
tail -40 prompts/finish/_context/studio-PROGRESS.md
curl -s https://three.ws/api/version | head -c 300; echo
grep -n "W6 " docs/3d-studio-roadmap.md

# Existing positional audio in the codebase
grep -n "AudioListener\|audioListener" src/viewer.js | head
grep -ln "PositionalAudio" src/ -r | head
sed -n 1,20p src/shared/stage-voice.js

# Has this order already landed?
ls src/shared/spatial-audio/ 2>&1
grep -rn "components.audio\|ambience" src/scene-studio/ src/element.js | head

# Scene Forge's audio trait (same vocabulary)
grep -n "audioEmitter\|audioCues" api/_lib/scene-forge/three-live-guide.md | head -3

# Shared scene-component registry and the Scene Studio play hook (see "Shared scene-component contract")
git cat-file -e HEAD:src/shared/scene-components/index.js && echo registry-present || echo registry-missing
grep -n "runtimeFactory\|scene-components" src/scene-studio/vendor/js/libs/app.js public/scene-studio/app/app.js src/scene-studio/vendor/js/Player.js
ls src/shared/scene-components/ src/shared/behaviors/ src/shared/spatial-audio/ src/shared/particles/ src/shared/world-ui/ src/shared/navmesh/ src/shared/xr/ src/physics/ 2>&1
```

## What is known (re-verify)

- **The shared stage** behind `<agent-3d>` is the `Viewer` class in `src/viewer.js` (3,241 lines). It already creates `this.audioListener = new AudioListener()` (near line 400) and attaches it to the default camera; agent speech uses it. `src/shared/stage-voice.js` routes TTS through a host avatar's `PositionalAudio` with an `AnalyserNode` for lip-sync, used by `/stage` (`src/stage.js`) and the plaza stage (`src/game/plaza-stage-show.js`). There is no general "place a sound in the scene" feature anywhere, and no ambience (checked 2026-12-18).
- **Scene Studio** (`src/scene-studio/`, vendored three.js editor, `Menubar.Add.js` adds meshes, lights, cameras, no audio) has no audio objects. Published scenes run `public/scene-studio/app/app.js` from the publish zip.
- **Scene Forge's three-live trait** `audio` / `audioEmitter`: `'hum'` or `{ preset: 'hum' | 'reactor' | 'wind' | 'beacon' | 'geiger' | 'chimeLoop' | 'machinery' | 'water' | 'confirm', src, volume, loop, autoplay, playOnSelect, distanceModel: 'inverse' | 'linear' | 'exponential', refDistance, maxDistance, rolloffFactor, coneInnerAngle, coneOuterAngle, coneOuterGain, pitchHz }`. Use exactly these field names for the `audio` component.
- Browsers block audio until a user gesture. Pressing Play in Scene Studio, or the first pointer or key event on an embed, is the gesture. Never try to autoplay before it, and show a clear "tap for sound" affordance when a scene has sound that is waiting.
- Audio files already in the repo live in places like `public/club/audio/` and `character-studio/public/sound/`; there is no shared CC0 ambience set. Presets in this order are synthesized with Web Audio (oscillators, filtered noise), which is real sound generation, not a placeholder.

### Shared scene-component contract (check, then reuse or create)

Several studio orders attach data-driven components (physics, behaviors, audio, particles, in-world UI, navigation) to scene objects. They meet in one small registry so Scene Studio, published builds and `<three-scene>` all run the same code. This order may be the first to need it, or another order may have built it already; Step 0 tells you which.

- Paths: `src/shared/scene-components/index.js` (registry) and `src/shared/scene-components/runtime.js` (runner), test `tests/scene-components.test.js`. Does not exist yet (checked 2026-12-18).
- Data lives on `object.userData.components.<name>` as plain JSON, so it survives Scene Studio autosave (`editor.toJSON()`), the collab Yjs document, the publish zip and GLB export (`extras`).
- Registry API: `registerComponent(name, { schema, defaults, attach(object, data, ctx) -> handle, detach(handle, ctx), update?(handle, dt, ctx) })`, `getComponent(name)`, `listComponents()`. `schema` is a small JSON-schema-style field list used to render editor panels and validate agent input.
- Runtime API: `createSceneRuntime({ scene, camera, renderer, domElement })` returns `{ start(), update(dt), stop(), dispose(), services }`. `start` walks the scene and attaches every registered component found in `userData.components`; `stop` detaches in reverse order and restores the scene; `ctx` is `{ scene, camera, renderer, domElement, runtime, services }`, where `services` is a `Map` components use to share one singleton each (one physics world, one audio listener, one pointer raycaster).
- Field names follow the three-live trait vocabulary in `api/_lib/scene-forge/three-live-guide.md` where a trait exists (`physics`, `joint`, `audio`, `particles`, `navigable`, `zone`, `character`), so a Scene Forge trait and a Scene Studio component mean the same thing.
- If Step 0 finds the registry: register into it and change its API only additively. If it is missing: create exactly the API above with its test, commit and push it on its own first (`feat(scene-components): shared component registry and runtime`), then build on it. Another order may create it in parallel: on a rebase conflict keep one copy and merge both sides' additions.
- Scene Studio play hook: the vendored player is `src/scene-studio/vendor/js/libs/app.js` (`APP.Player`; `await renderer.init()` path for `WebGPURenderer`, `WebGLRenderer` otherwise), copied to `public/scene-studio/app/app.js` for the publish zip, and started by `src/scene-studio/vendor/js/Player.js` on `signals.startPlayer` (`player.load(editor.toJSON()); player.play()`). If Step 0 finds no hook, add the smallest one: an optional `runtimeFactory` option on `APP.Player` (both copies, kept identical) that is called after `load`, ticked inside the update loop and disposed on `stop`; `Player.js` passes `createSceneRuntime`. The publish zip keeps working without it. Record the change in `src/scene-studio/vendor/README.md`, which lists every local change to vendored files.

## Tasks

1. **Module** `src/shared/spatial-audio/index.js` (if Step 0 shows a minimal version already exists, grow that one): `createAudioEmitter(object, data, { listener })` (three.js `PositionalAudio` from a URL or a synthesized preset, with the trait's falloff and cone fields), `createAmbience(data, { listener })` (non-positional loop with fade in and out), a shared `AudioContext` and listener per runtime in `ctx.services`, `resumeOnGesture(element)`, global mute, and full disposal (stop sources, disconnect nodes) on `detach`. Register `audio` and `ambience` components in the scene-component registry.
2. **Presets:** implement the nine three-live presets with Web Audio graphs in `src/shared/spatial-audio/presets.js` so a Scene Forge scene and a Scene Studio scene sound the same for the same preset name. Each preset is a pure function from params to a node graph, unit-tested with `OfflineAudioContext` (RMS above a floor, no NaN, loop length stable).
3. **Scene Studio:** "Add > Audio emitter" and "Add > Ambience" (wrapper module, not a vendor edit unless the menu needs a documented hook), an Audio panel for the selected emitter (source: preset, URL, or an uploaded file; volume, loop, autoplay, falloff model, ref and max distance, rolloff, cone), a speaker helper icon with a range sphere drawn only in the editor, and preview in the editor. Uploaded files: accept mp3, ogg, wav, m4a up to 2 MB, stored with the scene the way the editor stores other embedded resources; larger files get a plain message to host the file and paste its URL. Every edit is an undoable command.
4. **Play and publish:** Play runs emitters through the runtime; Stop silences and disposes everything. The publish zip plays them too (include the module next to `app.js`, the same way the zip already carries the player).
5. **The shared stage and `<agent-3d>`:** an `ambience` attribute (preset name or audio URL, plus `ambience-volume`) using the viewer's existing `audioListener`, starting on the first gesture, and documented in `docs/web-component.md`. Emitters placed in a scene the viewer loads from a GLB with `extras.components.audio` play too.
6. **Agent parity:** Scene Studio Agent tab tool `add_sound` (object or position, preset or URL, falloff) and `set_ambience`, as undoable commands.
7. **Docs:** an Audio section in `docs/scene-studio.md` and the attribute in `docs/web-component.md`. Changelog entry.

## Definition of done

- [ ] `npx vitest run tests/spatial-audio*.test.js tests/scene-components.test.js` passes (presets rendered with `OfflineAudioContext`, falloff math, dispose leaves no running source).
- [ ] Playwright on `http://localhost:5041/scene`: add an emitter with the `water` preset, press Play, move the camera from 1 m to 15 m and assert the measured gain (an `AnalyserNode` tap exposed for tests) falls monotonically; Stop leaves zero active sources.
- [ ] Playwright on a page with `<agent-3d ambience="wind">`: no audio before a gesture, audio after a click.
- [ ] The same Scene Studio scene, published as a zip and served from `/tmp`, plays the emitter after a click.
- [ ] Docs and changelog updated; roadmap row W6 ticked.
- [ ] No em or en dash in changed files; everything pushed (`git log threews/main --oneline -5`).

## Never blocked

| Blocker | Answer |
|---|---|
| Headless Chromium has no audio device | Launch with `--autoplay-policy=no-user-gesture-required` only in tests that measure gain, keep the gesture tests on the default policy, and measure through an `AnalyserNode` rather than speakers. |
| No CC0 sound files for presets | Presets are synthesized; URL and upload sources cover real recordings. Never ship a silent preset. |
| A remote audio URL lacks CORS | Report it in the panel ("this host blocks playback in 3D scenes") and do not add a broken emitter. |
| Two orders add Scene Studio menu items at once | Keep your menu additions in your own wrapper module; on a rebase conflict merge both lists. |
| `/home` is full | Work in `/tmp` (fresh `--filter=blob:none` clone or `git worktree add /tmp/041-studio-w6-spatial-audio main`), `npm ci --cache /tmp/npm-cache`, push often. |
| A full `npm ci` does not fit | Install into the `/tmp` checkout only; if even that fails, install just the packages the targeted tests import and run those test files. Say which suites you could not run. |
| Push rejected | `git pull --rebase`, re-run the touched tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, keep your diff small in shared files, commit by explicit path. On a rebase conflict keep both sides' intent; never drop another session's lines. |
| Headless WebGL | Playwright Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` works in this workspace; read pixels back from the canvas to assert a render. |
| The port is taken | Use only `5041` with `--strictPort`. If your own earlier run holds it, kill that PID only. |
| You must stop before it builds | `git push threews HEAD:refs/wip/041-studio-w6-spatial-audio`, log the state in the progress file, delete the ref later once the work is on main. |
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
