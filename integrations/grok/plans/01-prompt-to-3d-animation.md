# Build: "Prompt to 3D Animation", a recipe for the xAI cookbook

You are building one complete open-source contribution from start to finish. This file is self-contained. It does not depend on any other prompt, file, or earlier conversation. Read all of it before starting.

## The goal

Build a recipe for **xai-org/xai-cookbook** called **Prompt to 3D Animation**:

> Type a move, like "a backflip" or "a victory dance". Grok writes a video prompt made for motion capture, Grok Imagine films a person doing the move, pose estimation in the browser pulls the skeleton out of every frame, and the motion is put on a rigged 3D character. You download an animated GLB you can drop into a game engine or a three.js scene.

Why this one:
- As of 2026-12-18 the cookbook has about 30 examples and **none use 3D**. Across 13,459 listings on grok-bot.directory there are **zero** for motion capture.
- Animation is one of the most expensive parts of making a game. This makes a usable clip cost cents. It takes Grok Imagine into games and 3D, a new medium for it.
- It teaches real API skills: Imagine text-to-video, structured outputs, Grok vision as a judge, streaming progress to a web UI, and cost tracking.

Secondary venue: **cursor/cookbook** has an "xAI API" section and merges outside work more often. Build for the xAI cookbook first. Keep the layout portable so it can also be offered there.

## Who you are working for

- The owner is GitHub user `nirholas`, who builds three.ws (a 3D and AI agent platform; repo `nirholas/three.ws`).
- Commit identity is `nirholas <22895867+nirholas@users.noreply.github.com>`. Check `git config user.email` before every commit. Never use any other name or email.
- For repos the owner owns: commit to `main` and push after every working step. Run `git pull --rebase` first, and never force-push `main`. Work that doesn't build yet goes to a hidden ref (`git push -f origin HEAD:refs/wip/<name>`). Delete that ref once the work is on `main`.
- Never commit secrets. Keys live in mode-600 files under `~/.config/<project>/`.
- Build without asking. Pick the conventional default, write it down in the ledger, and keep going.
- Stop only for things that belong to the owner: their accounts, money, credentials, and anything public. That means making a repo public, forking, or opening a PR on someone else's repo, submitting to a directory, publishing a package, deploying to a live host, or posting anywhere. Do everything up to that line, then list it under **Owner actions** at the very end.

## Environment (Google Cloud Shell)

- **Disk guard:** the root disk (where `/tmp` lives) is often above 95% full, and other builds share it. Check `df -h / /home` before any install, Docker build, or download over 200 MB. If less than 1.5 GB is free, don't start it. Push your work, write "paused: disk" in the ledger, and stop with a clear report. Share caches where possible (for example, one `PLAYWRIGHT_BROWSERS_PATH` for all builds) and delete your own large temporary files when you're done with them.
- `/home` is about 4.8 GB and shared with other sessions. Check `df -h /home` before large installs. Work in your session scratchpad (or `/tmp`).
- The machine can reboot without warning and wipe `/tmp`, so push after every chunk of work.
- Node may be off PATH. It lives at `/usr/local/nvm/versions/node/v26.14.0/bin`. The cookbook requires Node 22.13 or newer.
- There is no GPU.
- Headless WebGL works in Playwright Chromium with `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`. `page.screenshot()` can stall on WebGL pages. Instead, set `preserveDrawingBuffer: true` with an init script and read the canvas back with `toDataURL`.
- **xAI key:** as of 2026-12-18, no xAI API key was found on this machine. Look for one without printing it: `grep -rlE 'XAI_API_KEY' ~/.config 2>/dev/null` and `env | grep -c XAI_API_KEY`.
  - If you find one: use it for live runs, with a hard total spend cap of **$15** that you track in the ledger.
  - If you don't: build and test everything against recorded fixtures and a mock server. Keep a one-command live test (`npm run test:live`) ready, and list the live run as an owner action.

## Public wording rules

- Never say or imply that xAI/SpaceXSI, Cursor, or X partners with, endorses, sponsors, or uses three.ws or this project. The only link is that xAI's cookbook maintainer, Eric Zakariasson, sent one routine PR to three.ws (#883, an SDK package migration).
- No Elon Musk, Tesla, SpaceX, or Starship themes, names, or imagery.
- No crypto, tokens, or wallets.
- **The cookbook forbids promotion.** The recipe must not depend on, link to, or advertise three.ws at runtime. The author field may name `nirholas`.
- Refer to the company and API using whatever names the cookbook uses at the time you build (in December 2026 it says "SpaceXSI" and "Grok API").

## Resumability: this prompt may run more than once

1. Run `gh repo view nirholas/prompt-to-3d-animation`. If the repo exists, read its `LEDGER.md` and continue from where it stops.
2. If it doesn't exist, create it **private**: `gh repo create nirholas/prompt-to-3d-animation --private`.
3. Keep a `LEDGER.md` in the repo: decisions and why, phase status, evidence for every claim (commands and outputs), spend so far, and open items. Update it and push after each phase.
4. Before building, re-verify the gap: is there still no 3D or animation example in `xai-org/xai-cookbook`? Read `registry.yaml`, and search for open PRs on the same topic. If someone shipped the same idea, change the angle so ours is clearly different, and note this in the ledger.

## Study the house style first (required)

Clone `xai-org/xai-cookbook` (shallow) into the scratchpad and read:
- `CONTRIBUTING.md`, `templates/example/`, `catalog/schema.json`, `catalog/build.py`, `registry.yaml`.
- At least three TypeScript recipes, read fully, code included: `examples/photo-to-talking-character/`, `examples/storyboard-to-short-film/`, `examples/screenshot-to-react-component/`, and `examples/database-over-mcp/`.

Mirror these exactly:
- **The README voice and sections:** front matter, a one-paragraph intro, "What you'll learn", "Run it", "How it works", and the cost line.
- **The project layout:** `typescript/`, `src/`, `public/`, `npm run web` and `npm start -- "<input>"`, and output saved under `output/`.
- **The SDK:** use `@grok/sdk` at the version the cookbook pins, with its stream events and its approach to cost reporting.
- **The demo video:** one at the top, in the format the other recipes use.

Copy their patterns for Imagine video calls, polling, and errors. Don't invent new ones. Use the current model IDs from the SDK and docs, never ones from memory.

## What to build

Build the repo laid out so that `examples/prompt-to-3d-animation/` can be dropped into a fork unchanged:

```
examples/prompt-to-3d-animation/
  README.md            # cookbook front matter + full write-up
  typescript/          # the app
```

### Pipeline

1. **Move to shot plan.** Grok takes the user's move, plus optional style and duration, and returns a structured shot plan through a JSON schema. The plan contains:
   - The Imagine prompt, tuned for capture: one person, whole body in frame head to toe, static locked-off camera, plain contrasting background, even light, a three-quarter or side view as the move needs, no cuts, and a duration of 5 to 8 s.
   - Expected key poses.
   - Whether the move should loop.
2. **Filming.** Grok Imagine text-to-video. Optionally, take a reference image first and use image-to-video, if that keeps the body more consistent. Measure both approaches and keep the better one as the default.
3. **Capture in the browser.**
   - Run MediaPipe Pose Landmarker (Apache-2.0; heavy model; world landmarks) on every frame in a Web Worker, with progress reporting.
   - Clean up the motion: One Euro filtering, filling short occlusion gaps, ground-plane estimation, foot locking to stop foot sliding, root motion extraction, and optional loop blending for moves that loop.
4. **Retargeting.**
   - Map the landmarks onto a standard humanoid rig as bone rotations (proper swing and twist, no stretching), and show the result on a bundled rigged character.
   - Let the user load their own GLB or VRM humanoid in the browser and retarget onto it too.
   - The bundled character must have a license that allows redistribution and commercial use (CC0 preferred). Record its source and license in `NOTICE` or the README.
5. **Quality check with Grok vision.**
   - Render matching frames of the retargeted 3D animation (same camera angle as the video) and send them to Grok next to the source frames.
   - Get back a structured verdict: a score per body part, and named problems such as swapped limbs, jitter, wrong facing, or sliding feet.
   - When the score is below the threshold, show the problems in the UI, and offer one automatic retry: a better prompt and a new clip. Cap retries so the cost stays bounded.
6. **Export.** An animated GLB, with the motion on the bundled character or the user's own, plus BVH. Use the move as the clip name. Also save the source video and a JSON report, with each step's settings, its cost, and the verdict.

### Web UI (`npm run web`)

A notebook-style page, like the other recipes:
- A move input, with sample chips such as "backflip", "victory dance", "zombie walk", "jab-cross", and "sit down on a chair".
- Each step appears as a cell while it runs.
- A player with the video and the 3D view side by side, synced. You can scrub them together and orbit the 3D view.
- The quality verdict, cost so far, and download buttons.
- A **Stop** button that cancels any work in progress.
- Keyboard accessible, with labeled controls and AA contrast, and usable at a phone width of 400 px.

### Terminal mode (`npm start -- "a backflip"`)

Runs the same pipeline. Capture runs headless in Chromium through Playwright, reusing the same browser code. It writes `output/<move>/` with the GLB, BVH, video, and report. It prints each step and the total cost.

### Limits and honesty

- Hard caps on clip length, resolution, frame count, and retries.
- Clear errors for an Imagine refusal or moderation block, timeouts, and capture failure (for example, "No full body found in 40% of frames").
- **The feasibility gate (Phase 1 below) decides what the README promises.** If capture works on 7 of 10 moves, the README says so, names which kinds of moves fail, and explains why.

## Phases (push and update the ledger after each)

1. **Feasibility gate (do this before the UI).**
   - Build the capture core as a headless script.
   - Without a key: test it on 10 or more real full-body human clips with licenses that allow testing (for example, CC-licensed Wikimedia Commons dance and sport clips). Record sources and licenses. Measure, per clip:
     - the share of frames with a usable pose,
     - jitter (mean frame-to-frame angular velocity after filtering),
     - foot sliding (cm per foot-planted frame),
     - and a visual check of the retargeted result, rendered as contact sheets you look at yourself.
   - With a key: also generate 10 Imagine clips across move types and measure the same numbers.
   - Write the results into the ledger as a table.
   - If generated video captures badly, iterate on the shot-plan prompt and on filtering before going further.
   - If it is still not usable, the recipe also accepts an uploaded video as input. It then becomes "Prompt or Video to 3D Animation", and the README is honest about which works better.
2. **The whole pipeline in terminal mode**, with tests.
3. **The web UI.**
4. **Hardening:** limits, cancellation, error paths, and cost tracking.
5. **Tests and audit** (see the quality bar).
6. **Docs, the demo video, and screenshots.**
7. **Independent review and fixes.**
8. **The final report.**

## Quality bar (definition of done)

**No shortcuts.** No stubs, TODOs, placeholder data, fake progress, or fake success paths. Every claim in the README is backed by a command you ran.

**Tests:**
- Unit tests: shot-plan schema validation, every filter, retargeting math (known poses in, known bone rotations out), the BVH writer, and GLB export (re-import it and check that tracks and durations match).
- Integration tests: the whole pipeline against recorded Imagine and Grok responses, using fixture videos.
- End-to-end tests: Playwright drives the web UI through a full run with the mock server, including Stop and error states.
- Live tests: `npm run test:live`, gated on the key and the spend cap.
- Wire up `npm test`, a GitHub Actions workflow, and a type-check, with zero errors. The owner's Actions may be billing-locked, so also run everything locally and paste the results into the ledger.

**Security audit, written up in `SECURITY-REVIEW.md` in the repo:**
- A threat model.
- The API key never reaches the browser. Follow the cookbook's server-proxy pattern.
- Validate every input. Cap upload and file sizes. Guard against SSRF on anything the server fetches. Prevent path traversal in output paths.
- Model output is untrusted. Never `eval` it, and validate it against the schema.
- `npm audit` shows zero high or critical issues.
- Audit the license of every dependency and asset. Nothing with a non-commercial license, and nothing GPL.
- Logs contain no keys and no full prompts with user data.

**Measurements in the README:** time per run, and cost per run (min, median, max over at least 5 live runs). If there was no key, give the measured token and second counts from the mocks, give an estimate from published prices clearly labeled as an estimate, and make "replace the estimate with live numbers" an owner action.

**Review:**
- Run the `code-review` skill at high effort, and the `security-review` skill if available.
- Then start a fresh subagent with none of your context. Give it this spec and the repo, and ask it to find bugs and gaps between the spec and the build.
- Fix every verified finding, and record the findings and their fixes in the ledger.

**Demo:** a 30 to 60 s MP4 recorded from the real running app. Use real output only, never mocks. If there's no key, record the UI with fixture data, mark it clearly in the ledger as a fixture recording, and make re-recording it an owner action. Also save 3 PNG screenshots of at least 1000 px.

**Cookbook check:**
- Running `uv run catalog/build.py` in a scratch copy of the cookbook with our example added succeeds.
- The front matter validates against `catalog/schema.json`.
- The README reads like the other recipes.

## Final report (your last message)

1. What was built, with the repo URL (private) and the final commit.
2. Evidence: test counts and the commands to reproduce them, the feasibility table, and the measured cost and time.
3. Known limits, stated honestly.
4. The review findings and how each was fixed.
5. **Owner actions**: write this section only after everything above is complete. Number each item and give the exact command, URL, or text to paste. Expected items:
   - Run the live test with an xAI key, then re-record the demo if it was a fixture recording.
   - Decide when to show Eric Zakariasson. The plan is to share the finished demo in the three.ws PR #883 thread rather than open a cold PR. Draft that comment for the owner.
   - When ready, fork `xai-org/xai-cookbook`, add `examples/prompt-to-3d-animation/`, run `uv run catalog/build.py`, and open a `[Content] Prompt to 3D Animation` PR. Draft the PR description following their template.
   - Optionally, offer it to `cursor/cookbook`'s xAI section too. Draft that PR text as well.
   - Make the repo public, if the owner wants it public before the PR.

If you have a persistent memory system, save one project memory with the repo, its state, and the open owner actions.
