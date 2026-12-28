# Build notes

How this example was built: the decisions and why, the test and eval results with the
commands that produced them, the dependency and license audit, and what review found.

## Conventions followed

- Layout as in the Python examples of the Cursor cookbook's "xAI API" section: `src/` package,
  `pyproject.toml` with a `[dev]` extra, pytest, ruff, line length 100.
- README sections: intro, Getting Started (venv + `pip install -e`), key setup, usage, safety,
  offline tests.
- The copyable Cursor skill follows the cookbook's skill pattern: the source lives in the example,
  and `scripts/sync-copyable-skill.sh` regenerates `.cursor/skills/photo-to-printable-part/`
  (SKILL.md, a `scripts/` runtime, examples), with runtime dependencies installed on first use.
- The render, compare and fix loop borrows from xAI's screenshot-to-component recipe: structured
  output, images at `detail="high"`, the model lists differences before it rewrites code, low
  reasoning effort for later rounds, and the best round is kept.

## Decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | Model `grok-4.7` by default, `--model`/`XAI_MODEL` override | The xAI models page (2026-12-18) lists grok-4.7 first at $2/M input, $0.50/M cached, $6/M output; `GET /v1/language-models` returned the same prices on 2026-12-19. |
| D2 | `xai-sdk==1.21.0`, `chat.parse(PydanticModel)` for structured output, `image(data_url, detail="high")` | The official SDK. `Response.usage` carries `prompt_image_tokens` and the cost in USD ticks, so live cost is reported by the API, not guessed. |
| D3 | Python >= 3.12 | build123d 0.15.0, the latest, requires it. |
| D4 | Renderer: a numpy z-buffer rasterizer + Pillow | Must run headless, without a GPU, on Linux and macOS, from pip alone. VTK and pyrender need OSMesa or EGL system libraries that pip does not reliably provide on both; matplotlib 3D sorts whole triangles and draws hidden faces on concave parts. Scanline spans in numpy render a 4-view sheet in about 1 s. |
| D5 | Sandbox in 4 layers: AST allowlist, restricted child interpreter (builtins table, filtered build123d, audit hook), OS limits (rlimits, temporary working directory, scrubbed environment, `unshare -rn` on Linux or `sandbox-exec` on macOS), allowlisted outputs | Each layer alone stops the common escapes; the tests run every escape with the AST layer on, and again with it off. See [sandbox.py](../src/photo_to_part/sandbox.py). |
| D6 | `sys._getframe` is not blocked by the audit hook | build123d's builders (`BuildPart`) call it to find the active context. Model code cannot name `sys` or reach frames (AST check, no globals), so blocking it buys nothing and breaks every build. |
| D7 | The child starts with `python -I -c <bootstrap> workdir package_root`, not `-m` | `-I` drops PYTHONPATH and the current directory from `sys.path`; passing the package folder explicitly keeps isolation and also works from the copied Cursor skill, where the package is not installed. |
| D8 | License MIT | Simple and compatible with both cookbooks. |
| D9 | Dev tool pins: pytest 9.2.0, ruff 0.17.6, mypy 2.4.1, pip-audit 2.10.1 | Newest releases at least two weeks old at build time. |
| D10 | Structured output through Pydantic models with no numeric bounds or string patterns in the schema; ranges checked after parsing (`PartSpec.check`) | Keeps the schemas inside what structured output accepts; a test asserts that no `minimum`, `pattern` or similar keyword appears. |
| D11 | `part.py` = a fixed header (imports and the material's clearance table) + the body Grok writes | Clearances are always present and exact for the material, and the model can't forget or redefine them; they remain plain parameters for `rebuild`. |
| D12 | Review mismatches that are all parameter changes are applied directly, without a revise call | Cheaper and deterministic; a model revision runs only when code must change (missing or extra features). |
| D13 | Keep the round with the fewest high, then medium, mismatches (latest on ties); since D31, a printable round comes first | A worse later round is undone. |
| D14 | Revise and fix calls at reasoning effort `low`; read, write and review at `high` | Low effort is enough once the model is shown exactly what to change. |
| D15 | Photo views are relative to the modelled pose (the prompt states this with a ring example) | A face-on photo of a ring modelled lying flat is elevation 90, not 0; at 0 the "matched" render showed the ring's side. |
| D16 | Test set: 3 real photos from Wikimedia Commons (608, 6304, DIN rail) + 5 synthetic | No freely licensed photos of known-size nuts, washers, extrusions, NEMA plates or shelf pins were found on Commons (2026-12-18). The synthetic ones are rendered from exact CAD and labelled as such in [NOTICE](../NOTICE). |
| D17 | 6304 truth = the photographer's caliper measurement (18 x 52 x 17 mm), not ISO 15 (20 x 52 x 15 mm) | The photo's description says this bearing measures off-standard, so it tests reading against assuming. |
| D18 | `eval/fixtures/` holds hand-written answers, labelled `origin: authored` | They let the whole pipeline run offline in tests and CI with no key. They prove the pipeline, not Grok's accuracy; the live results below do that. |
| D19 | Replay cost estimates: images by xAI's published tile rule (448 px tiles x 256 tokens, at most 6 + 1), text at 4 characters per token, assumed reasoning tokens per effort | Only replayed fixtures are estimated; live runs use the cost the API reports. The assumed reasoning tokens were raised after the live runs measured them (see Live results). |
| D20 | The license audit is strict: OpenCascade (`nanocct`, LGPL-2.1 WITH OCCT-exception-1.0) and `certifi` (MPL-2.0) are reported as exceptions, not passed | build123d has no other kernel. pip installs OCCT as dynamic libraries and nothing of it is redistributed here, which the LGPL allows. |
| D21 | The thin-wall check fails when the 1st percentile is under the minimum **or** more than 0.3% of samples are thin; it warns from 2 thin samples | The percentile alone let a small thin fin pass; 0.3% is about 9 of 3000 samples, above stray slivers at sharp corners. |
| D22 | Wall rays use a one-level BVH (32-triangle leaves, slab test) in numpy | Same answers as brute force on every eval mesh, with no new native dependency for one check. |
| D23 | The audit hook stays on during export; ctypes and the exact output writes are allowed there only while no `part.py` frame is on the stack | build123d's 3MF writer drives lib3mf through ctypes; the stack check keeps model code out of that window. |
| D24 | The Cursor skill keeps `disable-model-invocation: true` | Each run spends API credits, so it runs only when the user calls it. |
| D25 | Each live call may take up to 30 minutes. A high-effort call that hits the deadline is tried once more at medium effort; any other timeout is not retried. A cut-off call is counted at an upper bound (30 minutes of output at 50 tokens/s) | Live high-effort calls took 50-1,200 s, and some ran past the deadline. Retrying at the same effort mostly repeats the overthinking, and a cut-off call may still be billed, so it counts against the cap. Only `UNAVAILABLE` is retried as is. |
| D26 | `eval/run.py --jobs N` runs parts in separate processes; a live run's cap is split evenly per part | Live parts take tens of minutes each. Processes, not threads, because the sandbox starts its child with `preexec_fn`; an even split means no budget is shared between processes, and only the parent writes `eval/spend.json`. |
| D27 | `eval/run.py --resume STAMP` goes on with a stopped live run: recorded steps are replayed at no new cost, only missing steps call Grok | A live eval takes hours; a run cut off part-way should not pay again for steps it already has. Replayed steps keep their recorded cost and time, so each part's totals stay true. |
| D28 | The scorer skips parameters that size an edge treatment, a fit allowance or a modelling helper (chamfer, fillet, clearance, gap, overlap), and the truth patterns try the specific names first (`outer_d` and `^od` before `outer`; `axial` for a bearing's width; `height` for the 2020's length, which the truth CAD extrudes along Z; `mount.*hole_d` before a hole pattern that could match its spacing). `tab`, `paddle` and `ledge` were added as names for a shelf pin's rest after a live run called it `tab_l` | Name matching picked `outer_race_id`, `od_chamfer_w` and `mounting_hole_spacing` on live runs whose sizes were right. Tests cover the live names and the authored ones. |
| D29 | The review prompt carries the built model's measured size and its Z range next to the spec's overall size, and calls a >10% difference or anything below Z = 0 a high-severity mismatch | The review looked at renders of the 2020 extrusion with a 20 mm pin under it and found no mismatch; the numbers are exact and cost nothing to compute. |
| D30 | The write rules say that a shape constructed inside `with BuildPart()` is added to the part at once, so cutters go before the block or use `mode=Mode.PRIVATE` | The cause of the 2020 pin, confirmed in build123d 0.15 (bounding box -21 to 40 mm with the cutter made inside the block, 0 to 40 with `Mode.PRIVATE`). |
| D31 | Every round's mesh goes through the printability checks after its review. Each failed check is added as a high-severity mismatch for the revise step, and the kept round is printable first, then D13 | On the live run the shelf pin and the 608 failed printability only in the final report, after the rounds that could have fixed it. A part that is slightly off but prints beats one that matches and can't print. |
| D32 | The write rules say to model what will be printed for the stated purpose, as one solid (a plain bushing, not a bearing with balls, cage or shield), and give the material's minimum wall | Asked for a printed bushing the size of a 608, Grok modelled the whole bearing, which failed the manifold and wall checks. |
| D33 | The review rules say that a size the photos cannot show (hidden at every angle, or marked assumed) is not a mismatch; it goes in the summary instead | The DIN rail's review changed a hidden depth it had read correctly (7.5 mm) to the 15 mm TH35 variant. |
| D34 | The review prompt names the material and says never to suggest a wall, rib or lip thinner than its minimum, even where the real part is thinner | On the rerun, the shelf pin's second review asked for a 0.8 mm collar in PETG; that round failed the wall check (D31 kept the round before it). |
| D35 | An API error that retrying won't fix (wrong key, no credit, refused request) becomes a one-line `ApiError` naming the gRPC status and the API's message, and is not retried | With a wrong key, the CLI printed a full gRPC traceback: the raw `RpcError` is not a `RuntimeError`, so the CLI and the eval runner did not catch it. |
| D36 | Models whose name starts with `grok-4.20` are called without `reasoning_effort`; any other model that answers INVALID_ARGUMENT naming `reasoningEffort` is asked again without it, once per model | Checked live 2026-12-19: all three grok-4.20 models refuse the parameter before doing any work (not billed); grok-4.3 to 4.7 accept it. A model without it gets no medium-effort retry after a timeout, since the retry would be the same call. |
| D37 | Structured answers come from `chat.create(response_format=Shape)` and `sample()`, validated after the cost is charged, instead of `chat.parse()` | `parse()` validates before returning the response, so an answer that didn't fit left a billed call out of the budget. |
| D38 | A dimension name repeated with the same value is one shared parameter; only different values under one name are refused | grok-4.20-0309-reasoning listed `plate_t = 5` under both flanges and `hole_d = 5` under both holes, and the run stopped after a paid read. |
| D39 | The fix prompt gets build errors renumbered to the body's lines, with the failing line quoted | The body follows a 14-line header in `part.py`, and build123d messages such as "Expected floats" don't say where; a live grok-4.20 run failed both fixes looking at the wrong line, and built after one fix once the line was quoted. |
| D40 | `eval/run.py --spend-file/--project-cap/--recordings` | `eval/spend.json` is the maintainers' ledger; a clone should not inherit their spend, nor write recordings into the tree by default when testing. |
| D41 | A dimension may be zero or negative (any value under 2000 mm either way); sizes that come out negative fail the build and go to the fix step | Positions are dimensions too: a live grok-4.7 read of a gusset shelf bracket (2026-12-20) gave `brace_shelf_y = -20` and `shelf_tip_hole_y = -113`, and the run stopped after a paid read. |
| D42 | `photo-to-part --record DIR --resume` replays the answers already in `DIR` and calls Grok only for the missing steps, as `eval/run.py --resume` does | That stopped bracket run went on from its recorded read instead of paying for it again. |
| D43 | The demo video is made from a live run on a real photo (`examples/knob`), and shows the code Grok wrote, each round's render next to the photo with the review's mismatches and failed print checks, and the change made | The first demo used a synthetic photo whose first review found nothing, so it never showed the compare-and-fix loop that is the point of the example. The knob's three rounds show both kinds of fix: what didn't match the photo, and what wouldn't print. |
| D44 | `examples/` keeps three live runs (photos, every recorded answer, the final `part.py`, STL and 3MF), excluded from ruff since the code is Grok's output kept as written | Anyone can replay them with no key and get the same part (checked: identical STL volume and bounds on the white bracket). |
| D45 | `fit.py`: after a round builds, its visible edges are slid onto the edges in the photos, and the camera angles and named sizes are solved together (reweighted least squares, known measurement fixed). A size settled to within 5% replaces the reading. No model call, no new dependency | Grok's misses on visible sizes were judgement by eye and foreshortening undone in the head: a washer rim about 0.05 of the diameter wide read as 0.16, a pin about 1.7 diameters long read as 2.84. The photos hold both to a pixel or two. Tried first and dropped: a second call asking Grok for the pixel position of each landmark (1 to 5% of the image off, so good sizes got worse), and a copy of each photo under a numbered grid (no better, slower, and one read ran out of time) |
| D46 | A fit has to earn its trust: it is refused when under 70% of the drawn edges lie on edges in the photo, and a size is not settled when its own edges are off, run into another feature's, or fit as well at the first reading, or when another start gives another answer | A bearing's bore settled on the ring around it, 18.6 mm for 8, with 88% of the edges matching. A wrong correction is worse than none |
| D47 | A review can't change a fitted size, in code as well as in the prompt; the same for D34's minimum wall | Reviews judge by eye: live, one moved the washer from 2 to 3 to 1.6 mm. A suggested number is applied without another model call, so a prompt rule alone is not a guarantee |
| D48 | A hidden size is always `assumed`, at 0.5 confidence or less, and every assumed or shaky size goes in `to_measure`: printed at the end of a run and shown in the report | A 6304's hidden width came back at 0.86 confidence, 2 mm off |
| D49 | A run that stops part-way finishes with the best round it built, keeps all answers in `output/<name>/answers`, and prints the command to go on; exit code 1. An eval part that stopped is never scored as done | `--max-usd 0.10` stopped as it should, but the $0.35 read was lost and nothing said how to continue |
| D50 | Each photo has to match the fitted model by itself. One that doesn't is left out, named in the report and named to the reviewer. If none does, the readings stay and every `derived` size goes on the list to measure | The extrusion's top view matched so well that a side view far off the model's edges was accepted with it |
| D51 | The read prompt says a face in shade is part of the feature, and asks for one ratio to be compared between photos; the review prompt asks first whether the known size is on the right feature, whole | The shelf pin's shaded half was left out of the 5 mm reference, so every other size came out too large |
| D52 | The fit builds each size 0.15% larger, not 1%, to see what it moves, and keeps the variants close together in the file | Grok overlaps solids by 0.05 mm; a 1% step moved corners further than that, so some were matched to their neighbours and a pin that should have shrunk to 17 mm came out bent at 22.7 |
| D53 | `run.sh` installs again when the copied code changes | A newer skill copied over an older one went on running the old code without a word |
| D54 | `part-print.stl` is saved in the suggested pose; `part.stl` stays as modelled | The report chose a pose, but the file didn't have it. Slicers and three.ws/print then pick their own by support alone: for `examples/gray-bracket` that gave a different way up. `part.stl` can't be turned itself, because the renders, the fit and the overhang positions use its axes |

## Evidence

### Sandbox, renderer and headless build123d

- `unshare --user --map-root-user --net` works unprivileged on the Linux build machine; a connect
  to 1.1.1.1 inside it fails with `OSError: [Errno 101] Network is unreachable`.
- build123d builds and exports STEP, STL and 3MF headless inside the sandbox.
- `pytest tests/test_sandbox.py`: 28 AST escape cases (imports, `open`, `eval`, `exec`, `getattr`,
  dunder walks, generator frames, format-string dunders, build123d `import_step`, `export_stl`,
  `Mesher`, `font_path`), plus runtime cases with the AST check off: `open` missing, other imports
  refused, `os.system`, `os.popen`, `FileIO` writes and reads outside Python, `os.symlink`, all
  stopped by the audit hook; no `XAI_API_KEY` in the child; CPU limit (SIGXCPU), wall-clock limit,
  memory limit (MemoryError) and the network namespace.
- `pytest tests/test_namespace.py`: a 3-level walk over the public attributes of every name the
  sandbox hands out reaches no module and no `open`, `exec`, `eval`, `compile` or `__import__`
  (over 1000 objects visited).
- `pytest tests/test_render.py`: camera convention, silhouette proportions, hidden-surface
  removal, through-holes, edges, sheet sizes.

### Pipeline and golden files

- The bracket fixture (`tests/fixtures/bracket`) walks every path: read, write (the build fails:
  `Box` missing a height), fix, round 1 builds, review finds a high-severity size error,
  parameters applied without a model call, round 2, review finds a missing rib, model revision,
  round 3, review finds only low-severity items, stop, round 3 kept.
- Golden: bracket STL volume 7802.89 mm³ against the analytic 7802.82 mm³ (base 3200 + upright
  4160 + gusset 616 - two 5.25 mm holes 173.2); bounding box (-20, -10, 0) to (20, 10, 30);
  `import_step(part.step)` volume within 0.1% and bounding box within 0.01 mm
  (`tests/golden/bracket.json`, `test_golden_step_and_stl`).

### Tests, lint and types

- `python -m pytest -q`: **198 passed, 1 skipped, 1 deselected**. The deselected one is the live
  test (`-m live`, which needs `XAI_API_KEY` and `PHOTO_TO_PART_LIVE=1`). The skipped one needs
  `unshare -rn`, which the container used here does not allow; it runs where network namespaces
  are available.
- `ruff check .`: "All checks passed!"; `ruff format --check .`: all files formatted.
- `mypy` (strict, over `src`, `tests`, `eval` and `scripts`): "Success: no issues found in 42
  source files".

### Dependency and license audit

- `pip-audit --skip-editable`: "No known vulnerabilities found" (the whole environment, dev tools
  included).
- `python scripts/license_audit.py`: 63 dependencies under Apache, MIT, BSD or CC0; 5 other
  permissive (aiohappyeyeballs, numpy, pexpect, ptyprocess, typing-extensions: PSF, ISC or Zlib
  parts); 2 weak copyleft (certifi MPL-2.0; nanocct LGPL-2.1 WITH OCCT exception, see D20);
  0 unknown; 0 GPL.
- Assets: 3 CC BY 4.0 photos and 1 public-domain photo, attributed in [NOTICE](../NOTICE); the
  rest are rendered by this project.

### Offline replay of the test set

`python eval/run.py` replays the hand-written answers in `eval/fixtures/` (D18). It shows the
pipeline runs end to end on every object, not how well Grok reads photos:

| Object | Photos | Features found | Mean error | Max error | Bounding box error | Printable | Rounds (kept) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2020-extrusion | synthetic, 2 | 4/4 | 0.0% | 0.0% | 0.0% | yes | 1 (1) |
| 608-bearing | wikimedia, 1 | 3/3 | 0.0% | 0.0% | 1.2% | yes | 1 (1) |
| 6304-bearing | wikimedia, 2 | 3/3 | 4.3% | 11.8% | 11.8% | yes | 1 (1) |
| din-rail | wikimedia, 1 | 4/4 | 0.0% | 0.0% | 0.0% | yes | 1 (1) |
| m8-hex-nut | synthetic, 2 | 3/3 | 0.0% | 0.0% | 0.0% | yes | 1 (1) |
| m8-washer | synthetic, 1 | 3/3 | 0.0% | 0.0% | 0.0% | yes | 1 (1) |
| nema17-plate | synthetic, 1 | 5/5 | 0.0% | 0.0% | 0.0% | yes | 1 (1) |
| shelf-pin | synthetic, 2 | 5/5 | 0.0% | 0.0% | 0.0% | yes | 1 (1) |

### Live results

`python eval/run.py --live` ran on 2026-12-19 (`eval/recordings/20261219-092948/`). Three
parts finished in the first pass; the run stopped when the session's process host restarted,
and was resumed several times with `--resume` (recorded steps replayed at no cost). The DIN
rail's third review was run twice by mistake, by two sessions at once; both answers found the
same mismatch, the workstation's is the one kept, and both are in `eval/spend.json`. The shelf pin also fails the thin-wall
check (9.5% of samples under the PETG minimum). $7.11 of the $10 cap was spent in all,
cut-off calls counted at their upper bound (D25; `eval/spend.json`). Scored by replaying the
recordings (`python eval/run.py --fixtures eval/recordings/20261219-092948`), with the
API-reported cost of each part's recorded steps and Grok's recorded time:

| Object | Photos | Features found | Mean error | Max error | Bounding box error | Printable | Rounds (kept) | Cost | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2020-extrusion | synthetic, 2 | 4/4 | 4.8% | 19.1% | 52.5% | no | 1 (1) | $0.606 | 2238 s |
| 608-bearing | wikimedia, 1 | 3/3 | 0.0% | 0.0% | 2.9% | no | 2 (2) | $0.714 | 2639 s |
| 6304-bearing | wikimedia, 2 | 3/3 | 7.6% | 11.8% | 11.8% | yes | 1 (1) | $0.371 | 1210 s |
| din-rail | wikimedia, 1 | 4/4 | 25.0% | 100.0% | 100.0% | yes | 3 (3) | $1.154 | 3120 s |
| m8-hex-nut | synthetic, 2 | 3/3 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.515 | 1636 s |
| m8-washer | synthetic, 1 | 3/3 | 29.2% | 87.5% | 87.5% | yes | 3 (3) | $0.347 | 1064 s |
| nema17-plate | synthetic, 1 | 5/5 | 0.4% | 2.2% | 0.0% | yes | 1 (1) | $0.225 | 615 s |
| shelf-pin | synthetic, 2 | 5/5 | 21.1% | 77.5% | 32.9% | no | 1 (1) | $0.365 | 1138 s |

Features found: 30/30. Mean of per-object mean errors: 11.0%. Printable: 5/8.
Cost per part: min $0.225, median $0.443, max $1.154. Time per part: min 615 s, median 1423 s, max 3120 s.

- **Reading.** Visible sizes are right: M8 nut 3/3 and 608 3/3 exact, NEMA 17 plate within
  0.5 mm, DIN rail width, sheet and length exact. Hidden ones are guessed: the 6304's bore and
  width are ISO 15 values (D17); the DIN rail's depth became the 15 mm TH35 variant in review
  (true 7.5); the washer's thickness was read off a foreshortened rim (3.0 against 1.6); the
  shelf pin is 14.2 mm long against 8.
- **Modelling.** For the 608, asked for a printed bushing of the same size, Grok modelled the
  whole bearing (balls, shield), which fails the manifold and thin-wall checks. On the 2020
  extrusion it built the bore cutter inside `BuildPart`, which adds the cutter to the part: a
  20 mm pin under the part, reproduced in isolation with build123d 0.15. The review round
  missed it. D29 and D30 respond to this, and D31 to D33 to the other misses; see the rerun below.
- **Reasoning tokens.** The 33 recorded calls used 565 to 77,257 reasoning tokens. The median
  of the 29 high-effort calls was 19,998 and of the 4 low-effort ones 1,983, against the
  3,000 and 600 the replay estimates had assumed. D19 now uses the measured medians.
- **Scoring.** Scored as first written, the live runs showed 37% mean error on a 608 whose
  sizes were all right and 811.8% on the NEMA 17 plate: `outer_race_id`, `od_chamfer_w` and
  `mounting_hole_spacing` had matched the wrong features. D28 fixed the scorer; the offline
  replay scores the same as before (30/30, 0.5%).

### Live rerun after the fixes

The four parts that went wrong live were run again on 2026-12-19 with D29 to D33 in place
(`eval/recordings/20261219-fixes/`, scores in `eval/results-live.md`). Each reused its read
step from `20261219-092948` with `--resume`; write, build, review and revise ran fresh. The
added cost was $2.18, bringing the project total to $9.30 of the $10 cap (`eval/spend.json`).
Cost and time include the reused read.

| Object | Before: mean error | Before: bounding box | Before: printable | After: mean error | After: bounding box | After: printable | Rounds (kept) | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2020-extrusion | 4.8% | 52.5% | no | 4.8% | 0.0% | yes | 2 (2) | $0.817 |
| 608-bearing | 0.0% | 2.9% | no | 0.0% | 1.2% | yes | 1 (1) | $0.366 |
| din-rail | 25.0% | 100.0% | yes | 0.0% | 0.0% | yes | 1 (1) | $0.957 |
| shelf-pin | 21.1% | 32.9% | no | 21.1% | 35.3% | yes | 3 (2) | $0.693 |

- **2020 extrusion.** No stray pin; the bounding box is exact. The 4.8% is the centre bore,
  read as 5.0 mm against 4.2, from the reused read.
- **608.** Modelled as a plain bushing at 8 x 22 x 7 mm, printable in one round.
- **DIN rail.** The review left the hidden 7.5 mm depth alone, where before it changed it to 15.
- **Shelf pin.** Printable. The pin length (14.2 mm against 8) comes from the reused read. The
  reviews disagreed with each other on the tab: the first asked for it full height, the second
  for 3.2 mm. The second also asked for a 0.8 mm collar, under the PETG minimum, so round 3
  failed the wall check and round 2 was kept (D31). D34 came from this and is not yet tested live.

### Live results, 2026-12-21

A fresh run of all eight objects (`eval/recordings/20261221-060854/`, $4.26, no reused
answers) with D45 to D49 in place: 8/8 printable, 29/30 features, mean error 11.3%. Seven
parts averaged 2.1%; the shelf pin was at 75.5% and the extrusion's length 20% short. D50 and
D51 came from those two, which were then run again from the start
(`eval/recordings/20261221-071421/`, $1.26): the extrusion is exact, the shelf pin at 36.2%.
D52 came after that rerun and has been checked by replaying the recorded answers, not by a new
live run.

- **D34 (walls).** Neither of the shelf pin's two live reviews asked for a wall under the PETG
  minimum of 0.8 mm, and both parts pass the wall check (collars of 2.0 and 1.2 mm). The rule
  is also enforced in code now (D47).
- **The spending limit.** `--max-usd 0.10` on two photos of a steel bracket: the read cost
  $0.3484, the next call was refused, exit code 1. The overshoot is one call. A call that is
  cut off after 30 minutes counts as $0.54.
- **The copied skill.** Run from an empty project, following SKILL.md: the first review got no
  answer in 30 minutes, the default $1 cap then stopped the run, and it kept a printable
  part and all its answers. Run again with the command it printed, on the final
  code, it reused the paid answers and finished: printable, exit code 0, $0.95 for the part
  (plus the cut-off call). `rebuild --set` with no key set changed the STL, STEP
  and 3MF as asked (watertight, 170 to 149.8 mm).
- **Tried and dropped.** Asking Grok for landmark pixels in a second call, and a copy of each
  photo under a numbered grid (D45). About $6 went on these reads.
- **Not solved.** The shelf pin. Grok saw it about a third lower than it is in the side view,
  in its box around the part as well as in its measurements, and the strongest edge on the pin
  is the shadow line along it, which misleads the fit too.

## Review

The code was reviewed three times before release: an independent read of the spec against the
build, a focused correctness review of the changes, and a security pass over the sandbox, photo
handling, output paths, the HTML report and key handling. Rows 19 to 22 came later, from the
live runs. Every verified finding was fixed and has a test where one applies:

| # | Finding | Fix |
| --- | --- | --- |
| 1 | Audit hook: `os.open` reports mode `None`, so `O_WRONLY\|O_CREAT` writes passed; the read check was a string prefix, so `<prefix>/../../etc/x` passed | Writes judged by mode and flags; `realpath` before the root check. `test_runtime_blocks_os_open_writes`, `test_runtime_blocks_reading_through_dotdot` |
| 2 | The hook was off during export, and an attribute store such as `Box.solids = f` (allowed by the AST) let model code run there; `Box.is_valid = True` skipped the validity check | The AST check refuses every attribute store and delete; the hook stays on during export (D23). Two new AST cases and `test_hook_stays_on_during_export` |
| 3 | The parent buffered all of the child's output | stdout to /dev/null, stderr to a temporary file, last 64 KB read. `test_output_flood_is_bounded` (50 MB printed) |
| 4 | `--set n=4` wrote `n = 4.0`, breaking `range(n)` | Whole numbers stay ints. `test_set_keeps_whole_counts_as_ints` |
| 5 | A 0.4 mm fin on a 5 mm plate passed the wall check | D21. `test_a_thin_fin_on_a_thick_plate_fails` |
| 6 | Wall rays were brute force (rays x triangles) | D22; the nema17 eval went from 121 s to 28 s |
| 7 | The orientation text blamed stress even with no stress axes | It names the score term that decided. `test_reason_names_what_decided_without_stress` |
| 8 | Overhang locations were given for the as-modelled pose | Given for the suggested pose, shown in the report |
| 9 | After `rebuild`, the photo-angle views were stale | Final photo views are redrawn by `rebuild`. `test_report_records_isolation_and_final_photo_views` |
| 10 | The CLI showed tracebacks for API and fixture errors; failed runs left no report | Caught; failed runs write `report.json` with the error |
| 11 | The STEP golden test checked only the header | Volume and bounding box via `import_step` |
| 12 | `report.html` embedded any path named in `report.json` (`../../.ssh/...`, symlinks) | The resolved path must be inside the run folder, not a symlink, and under 50 MB. `test_images_outside_the_run_folder_are_refused` |
| 13 | `network_isolation` was claimed in the report but not recorded | Recorded per round and in `report.json`; a warning is printed and noted in `report.html` when it is not available |
| 14 | Photos: a FIFO or `/dev/zero` was read forever; `--bed` accepted sizes <= 0 | Reads capped at 25 MB + 1 byte, regular files only; bed sizes must be positive |
| 15 | A failed `rebuild` could leave new STEP and STL files beside the old `part.py` | All outputs are checked before any is copied |
| 16 | `rebuild --material/--bed` was not saved to `report.json` | Saved, with a test |
| 17 | A minimal failure report made `rebuild` crash while writing HTML | The failure report is the full report plus the error; HTML is written only for successful runs |
| 18 | The demo script crashed on a round that failed to build | Unbuilt rounds are skipped |
| 19 | Live: a high-effort call ran past the 900 s deadline and was retried, so one step could take 45 minutes | D25. `test_a_timed_out_call_is_not_retried`, `test_an_unavailable_api_is_retried`, `test_three_unavailable_answers_give_up` |
| 20 | Live: the eval crashed outright on an API error instead of failing that one part | API errors fail the part and the run goes on (D26) |
| 21 | Live, with a wrong key: the CLI printed a full gRPC traceback, and the eval runner would have stopped, because gRPC's error is not a `RuntimeError` | D35. `test_a_refused_call_is_one_clear_error_not_a_grpc_dump`; checked against the API with an invalid key |
| 22 | Live rerun: a review suggested a 0.8 mm PETG collar, under the minimum wall | D34. `test_review_never_suggests_a_wall_under_the_material_minimum` |

## Known limits

- If Grok lays the known measurement on the wrong edge, everything is scaled wrong and the review
  may pass it (the shelf pin). The run lists the sizes to measure but does not fix them.
- Good fit: prismatic parts (plates, brackets, bosses, holes, slots, rings, spacers, clips).
- Poor fit: organic shapes (build123d code is the wrong tool), threads (modelled as plain holes or
  pins at nominal size), hidden internal features and depths seen only face-on (taken from
  standards or guessed, marked `assumed` with questions).
- Live calls are slow: each high-effort step takes minutes, almost all of it reasoning.
- Reviews can disagree from one round to the next about a size the photos show only loosely
  (the shelf pin's tab height). D13 and D31 keep the best round, but they can't tell which
  review was right.
- The 3MF writer drives lib3mf through ctypes, so the audit hook allows ctypes during the export
  phase, and only while no model-written code is on the call stack (`sandbox_child.py`).
