# Build: "Photo to Printable Part", a Grok recipe for cursor/cookbook (also fits the xAI cookbook)

You are building one complete open-source contribution from start to finish. This file is self-contained. It does not depend on any other prompt, file, or earlier conversation. Read all of it before starting.

## The goal

Build **Photo to Printable Part**:

> Take one to four phone photos of a broken or missing part, like a shelf bracket, a knob, a clip, a cable holder, or a hinge pin, and give one known measurement ("the hole is 8 mm"). Grok reads the photos, writes the part as parametric CAD code, renders it, compares the render with the photos, and fixes the code until it matches. You get a STEP file for CAD, an STL and a 3MF ready to print, and a printability report.

Why this one:
- It's simple, and huge numbers of people want it. Millions of people own 3D printers. "I need a replacement for this part" is the most common reason to print something. Today that takes CAD skills most people don't have.
- As of 2026-12-18 there is **no** STL, printable-part, or CAD-from-photo example in `xai-org/xai-cookbook` or `cursor/cookbook`. Across 13,459 listings on grok-bot.directory, there are **zero** with "stl" in the name.
- It shows Grok doing real engineering. It looks at photos, reasons about dimensions, writes code, and checks its own work visually. The output is a physical object you can hold.

**Main venue:** **cursor/cookbook**, under its "xAI API" section. That section has Python examples such as `sdk/grok-coding-agent-cli` and `voice-agents/grok-patient-intake`, and the repo merges outside work. Ship it in a form that is both a runnable example and a copyable Cursor skill, as their `dag-task-runner` does.

**Second venue:** the layout should also adapt cleanly to an `xai-org/xai-cookbook` Python recipe.

## Who you are working for

- The owner is GitHub user `nirholas`, who builds three.ws (a 3D and AI agent platform; repo `nirholas/three.ws`).
- Commit identity is `nirholas <22895867+nirholas@users.noreply.github.com>`. Check `git config user.email` before every commit. Never use any other name or email.
- For repos the owner owns: commit to `main` and push after every working step. Run `git pull --rebase` first, and never force-push `main`. Work that doesn't build yet goes to a hidden ref (`git push -f origin HEAD:refs/wip/<name>`). Delete that ref once the work is on `main`.
- Never commit secrets. Keys live in mode-600 files under `~/.config/<project>/`.
- Build without asking. Pick the conventional default, write it down in the ledger, and keep going.
- Stop only for things that belong to the owner: their accounts, money, credentials, and anything public. That means making a repo public, forking, or opening a PR on someone else's repo, submitting to a directory, publishing a package, deploying to a live host, or posting anywhere. Do everything up to that line, then list it under **Owner actions** at the very end.

## Environment (Google Cloud Shell)

- **Disk guard:** the root disk (where `/tmp` lives) is often above 95% full, and other builds share it. Check `df -h / /home` before any install, Docker build, or download over 200 MB. If less than 1.5 GB is free, don't start it. Push your work, write "paused: disk" in the ledger, and stop with a clear report. Share caches where possible (for example, one `PLAYWRIGHT_BROWSERS_PATH` for all builds) and delete your own large temporary files when you're done with them.
- `/home` is about 4.8 GB and shared with other sessions. Check `df -h /home` before large installs. Put virtualenvs and caches in your session scratchpad (or `/tmp`).
- The machine can reboot without warning and wipe `/tmp`, so push after every chunk of work. Rebuilding a venv must be a single command.
- There is no GPU. Use Python 3.10 or newer. Node is at `/usr/local/nvm/versions/node/v26.14.0/bin`, if you need it.
- **xAI key:** as of 2026-12-18, no xAI API key was found on this machine. Look for one without printing it: `grep -rlE 'XAI_API_KEY' ~/.config 2>/dev/null` and `env | grep -c XAI_API_KEY`.
  - If you find one: use it for live runs, with a hard total spend cap of **$10** that you track in the ledger.
  - If you don't: build and test everything against recorded fixtures. Keep a one-command live eval (`make eval-live` or similar) ready, and list the live run as an owner action.

## Public wording rules

- Never say or imply that xAI/SpaceXSI, Cursor, or X partners with, endorses, sponsors, or uses three.ws or this project.
- No Elon Musk, Tesla, SpaceX, or Starship themes, names, or imagery.
- No crypto.
- **Cookbooks forbid promotion.** The example must not depend on or advertise three.ws.
- three.ws has its own "CAD Forge" (`api/_lib/cad/photos.js` and `review.js`, plus a build123d worker in `nirholas/three.ws`). You may read it for lessons; it is the owner's code. But this example must stand on its own, with clean, small, teachable code.

## Resumability: this prompt may run more than once

1. Run `gh repo view nirholas/photo-to-printable-part`. If the repo exists, read its `LEDGER.md` and continue from where it stops.
2. If it doesn't exist, create it **private**.
3. Keep a `LEDGER.md` in the repo: decisions and why, phase status, evidence (commands and outputs), spend, and open items. Update it and push after each phase.
4. Before building, re-verify the gap in both cookbooks (examples, open PRs). If someone shipped the same idea, change the angle and note it.

## Study the house style first (required)

Clone `cursor/cookbook` (shallow) and read:
- The root `README.md`.
- `sdk/grok-coding-agent-cli/` (its code, `pyproject.toml`, and tests).
- `voice-agents/grok-patient-intake/`.
- `software-factory/agent-readiness/`.
- The `.cursor/skills/dag-task-runner` skill.
- The merged outside PRs, for format and review expectations: `gh pr list -R cursor/cookbook --state merged`.

Then clone `xai-org/xai-cookbook` and read `CONTRIBUTING.md`, `catalog/schema.json`, and `examples/screenshot-to-react-component/`. Its render, compare, and fix loop is the closest pattern to ours.

Match their conventions:
- `pyproject.toml`, layout, README sections, and test style.
- Using the xAI API the way their xAI examples do: the official `xai-sdk` Python package, or whatever the current examples use.
- Current model IDs, taken from the docs and SDK at build time, never from memory.

## What to build

### Pipeline

1. **Input.** One to four photos, plus at least one known measurement for scale (the CLI and UI insist on it, and explain why). Optional: what the part is for, what material it's printed in, and the printer's bed size.
2. **Reading the photos (Grok vision with structured output).** Return a JSON part spec with:
   - The part's purpose and the features it needs (plates, bosses, holes, slots, ribs, fillets, chamfers, threads stated but simplified).
   - Every dimension, each with its source (measured, derived from the scale reference, or assumed) and a confidence score.
   - The axes of symmetry.
   - Which features must mate with something else, so they need clearance.
   - A list of the questions it's unsure about.
3. **Writing the CAD.**
   - Grok turns the spec into **build123d** code (Apache-2.0). Every dimension is a named parameter at the top of the file, so a person can change one number and rebuild without the model.
   - Clearances follow the material: about +0.2 to 0.3 mm on holes for FDM printing, and so on. Keep these values in a table in the code.
4. **Running the code safely. This is a hard requirement, because it runs code the model wrote.**
   - Run it in a separate subprocess, with a wall-clock timeout and memory and CPU limits (`resource` rlimits).
   - No network, with a documented way to enforce that.
   - A temporary working directory.
   - An AST allowlist: only `build123d` and `math` imports. No `open`, `exec`, `eval`, `__import__`, dunder attribute access, `os`, `sys`, or `subprocess`.
   - Allowlisted outputs only.
   - Write tests that try to escape the sandbox and prove each attempt is blocked.
5. **Rendering.**
   - Produce four views (front, side, top, and isometric) with edges drawn, plus one view matched to each photo's camera angle as closely as the spec allows.
   - Must work **headless with no GPU, on Linux and macOS, using only pip.** Pick the renderer and justify the choice in the ledger.
   - Options: VTK offscreen with OSMesa wheels, `pyrender` with OSMesa or EGL, a small numpy software rasterizer, or matplotlib.
   - Prefer the one that installs reliably and looks clean.
6. **Comparing.**
   - Grok vision gets the photos next to the renders and returns a structured diff: each mismatch with its feature, its kind (missing, extra, wrong size, wrong position), its severity, and a suggested parameter change.
   - Revise and repeat until there are no high-severity mismatches or the round cap is reached (default 3).
   - Show every round.
7. **Printability report.** Check the final mesh for:
   - Watertight and manifold geometry.
   - The thinnest wall against the material's minimum.
   - Overhangs steeper than 45° (and where they are).
   - A suggested print orientation that minimizes supports while keeping strength along the load path. Explain the reasoning.
   - Whether it fits the bed.
   - Volume, an estimate of filament grams, and print time, using a documented formula.
8. **Outputs** in `output/<name>/`:
   - `part.py` (the parametric source).
   - `part.step`, `part.stl`, `part.3mf`.
   - The renders for each round.
   - `report.html`: a single self-contained file with the photos next to the final renders, every round, the printability table, the parameters, and the cost.
   - `report.json`.

### Interfaces

- **CLI:**
  - `photo-to-part photos/*.jpg --known "hole diameter = 8 mm" --material PLA`
  - `photo-to-part rebuild output/<name>/part.py --set hole_d=8.4` (rebuilds without the model, for quick tweaks)
- **A copyable Cursor skill** (`.cursor/skills/photo-to-printable-part/SKILL.md` with scripts) that lets the Cursor agent run the same pipeline inside a user's project. Follow the structure of the `dag-task-runner` skill.
- Optional: a small local web page for drag-and-drop. Only build it if it doesn't bloat the example. The cookbook's xAI examples are CLI-first.

### Test set with known answers (required; it's what makes the claims honest)

- Pick 8 to 12 objects that have **published standard dimensions**, and use only photos with licenses that allow it (CC0 or CC-BY from Wikimedia Commons, with attribution in `NOTICE`). Examples: an ISO 4032 M8 hex nut, a DIN 125 washer, a 608 bearing, a 2020 aluminum extrusion end, a standard shelf bracket, a GoPro-style mount, and a pipe clamp.
- If good licensed photos don't exist for an object, make synthetic "photos" by rendering a known CAD model with realistic lighting and a background. Label these clearly as synthetic.
- For each object, record the ground-truth dimensions and the scale measurement you give the model.
- `make eval` scores each run on dimensional error per feature (mean and max %), whether each feature was found, and whether the part is printable. The ledger keeps the results table.
- The README reports the real numbers, including the failures.

## Phases (push and update the ledger after each)

1. Sandbox, renderer, and build123d running headless, with sandbox escape tests.
2. Pipeline with fixtures: spec, code, render, compare, revise, outputs.
3. Printability checks, with unit tests on known meshes (a cube, a thin wall, an overhang, a non-manifold mesh).
4. The CLI, `rebuild`, `report.html`, and the Cursor skill.
5. The test set: offline with recorded responses, and live if a key exists.
6. Tests and audit, docs, and the demo.
7. Independent review and fixes.
8. The final report.

## Quality bar (definition of done)

**No shortcuts.** No stubs, TODOs, placeholder data, or faked results. Every README claim is backed by a command you ran.

**Tests (pytest):**
- Unit tests: schema validation, the sandbox (including escape attempts), each printability check, and the clearance table.
- Integration tests: the full pipeline against recorded Grok responses.
- Golden-file tests on the generated STEP and STL (volume and bounding box within tolerance).
- Live tests gated on the key and the spend cap.
- Also: `ruff`, a type check (`mypy` or `pyright`) with zero errors, and a GitHub Actions workflow. The owner's Actions may be billing-locked, so also run everything locally and paste the results into the ledger.

**Security audit, written up in `SECURITY-REVIEW.md`:**
- A threat model focused on running model-written code and on file outputs.
- Image size and decompression-bomb limits, and EXIF stripping (photos can carry GPS).
- Path traversal on output names.
- No keys in logs.
- `pip-audit` shows zero high or critical issues.
- A license audit of all dependencies and assets: Apache, MIT, BSD, CC0, and CC-BY only.

**Measurements:** cost and time per part (min, median, max). If there was no key, label the numbers as estimates from token counts, and make "replace them with live numbers" an owner action.

**Review:**
- Run the `code-review` skill at high effort, and the `security-review` skill if available.
- Then start a fresh subagent with none of your context. Give it this spec and the repo, and ask it to find bugs and gaps between the spec and the build.
- Fix every verified finding, and record the findings and their fixes in the ledger.

**Demo:**
- A 30 to 60 s MP4 that runs from photos to the turning model to the printability report.
- 3 PNG screenshots of at least 1000 px.
- If possible, a render of the final STL on a virtual print bed.
- Use real output only. If there's no key, record a fixture run, label it as one in the ledger, and make re-recording an owner action.

## Final report (your last message)

1. What was built, with the private repo URL and the final commit.
2. Evidence: test counts and the commands to reproduce them, the test-set results table, and cost and time.
3. Known limits: which parts it handles well, and which it fails on (organic shapes, threads, hidden internal features).
4. The review findings and how each was fixed.
5. **Owner actions**: write this section only after everything above is complete. Number each item and give the exact command or text. Expected items:
   - Run the live eval with an xAI key, and re-record the demo if it was a fixture recording.
   - Optional: print one test-set part and photograph it next to the original. That's the most convincing picture we can have.
   - Fork `cursor/cookbook`, add the example in the "xAI API" section of their README, and open the PR. Draft the PR text, following merged outside PRs as a model.
   - Optionally, adapt it to `xai-org/xai-cookbook`. The plan there is to share a demo with Eric Zakariasson in the three.ws PR #883 thread before any cold PR. Draft both.
   - Make the repo public, when the owner wants it public.

If you have a persistent memory system, save one project memory with the repo, its state, and the open owner actions.
