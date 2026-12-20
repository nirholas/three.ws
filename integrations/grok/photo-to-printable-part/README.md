# Photo to Printable Part

[![CI](https://github.com/nirholas/photo-to-printable-part/actions/workflows/ci.yml/badge.svg)](https://github.com/nirholas/photo-to-printable-part/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-blue.svg)](pyproject.toml)
[![CAD: build123d](https://img.shields.io/badge/CAD-build123d-orange.svg)](https://github.com/gumyr/build123d)
[![Model: Grok (xAI)](https://img.shields.io/badge/model-Grok%20(xAI)-black.svg)](https://docs.x.ai)

**Turn phone photos of a broken part and one measurement into a 3D-printable
replacement: parametric CAD (build123d), STEP, STL and 3MF, plus a printability
report.**

Take one to four phone photos of a broken or missing part (a shelf bracket, a
knob, a clip, a cable holder, a hinge pin) and give one measurement you know,
like "the hole is 8 mm". Grok reads the photos, writes the part as parametric
[build123d](https://github.com/gumyr/build123d) CAD code, and this example runs
the code in a sandbox and renders it. Grok then compares the renders with the
photos and fixes what doesn't match. You get a STEP file for CAD, an STL and a
3MF to print, and a printability report.

![Photos next to the final model, the printability table, and every round](docs/report.png)

It uses the [xAI Python SDK](https://github.com/xai-org/xai-sdk-python) with
structured output for every step, images at high detail, and the cost each
response reports. Every dimension ends up as a named number at the top of
`part.py`, so you can change one and rebuild without calling the model.

## Getting Started

Use Python 3.12 or newer (build123d 0.15 needs it). The install pulls in
OpenCascade, about 900 MB.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -e ".[dev]"
```

Try it without a key, on recorded answers for a small bracket:

```bash
photo-to-part tests/fixtures/bracket/photo-1.jpg --known "hole diameter = 5 mm" \
  --replay tests/fixtures/bracket
open output/shelf-bracket/report.html
```

Create an API key at [console.x.ai](https://console.x.ai), then run it on your own photos:

```bash
export XAI_API_KEY="xai-..."
photo-to-part photos/*.jpg --known "hole diameter = 8 mm" --material PETG \
  --purpose "bracket that holds a shelf to the wall"
```

`--known` is required, and you can give several. A photo has no scale of its own:
without one real size, every dimension would be a guess. Measure whatever is
easiest, like a hole, the overall width, or the thickness. A ruler in the photo
helps too.

Other options: `--material` (`PLA`, `PETG`, `ABS`, `ASA`, `TPU`, `NYLON`,
`RESIN`) sets the fit clearances and minimum wall; `--bed 256x256x256` sets your
printer's build volume; `--rounds` (default 3) caps the review rounds;
`--max-usd` (default 1.00) stops before a call once the run has spent that much;
`--model` or `XAI_MODEL` changes the model (default `grok-4.7`); `--record DIR`
saves every answer as a fixture you can `--replay` later, and `--record DIR --resume`
reuses the answers already in `DIR`, so a run that stopped part-way only pays for the
steps it is missing.

A live run is slow: each step is one structured-output call, and at high
reasoning effort `grok-4.7` thinks for 1 to 20 minutes per call. Expect 10 to
50 minutes and $0.20 to $1.20 per part (see [Models and cost](#models-and-cost)).
Progress lines are printed as each step finishes; a run that stops part-way
says what it had spent.

## Models and cost

`grok-4.7` is the default and the model the test set was measured on. Any xAI
chat model that takes images and structured output works with `--model`.
Checked live on 2026-12-19, with one structured image call each and, where
noted, a full run:

| Model | Works | Notes |
| --- | --- | --- |
| `grok-4.7` (default) | yes | Full runs of all eight test objects and the bracket: $0.20 to $0.87 per part (median about $0.39), 10 to 40 minutes. |
| `grok-4.6` | yes | Structured image call only. Same price as 4.7. |
| `grok-4.5` | yes | Structured image call only. Reported 0 reasoning tokens at every effort. |
| `grok-4.3` | yes | Full run on the 6304 bearing: $0.10, 6 minutes, 5 calls, printable; bore and width taken from ISO 15, like 4.7. |
| `grok-4.20-0309-reasoning` | yes | Refuses `reasoning_effort`, so it is called without it. Full run on the bracket: $0.28, 11 minutes, printable, but every size read about 1.5 times too large. |
| `grok-4.20-0309-non-reasoning`, `grok-4.20-multi-agent-0309` | yes | Structured image call only, without `reasoning_effort`. The multi-agent model bills about six times the image tokens. |

The `grok-imagine-*` image and video models are not used. Prices are in
`PRICES` in [`grok.py`](src/photo_to_part/grok.py) and are used only to
estimate replayed runs; live runs record the cost the API reports for each
call (`usage.total.cost_usd` in `report.json`). `--max-usd` is checked before
each call, so a run can end up to one call over it. A call cut off by the
30-minute timeout may still be billed, so it is counted at an upper bound
(30 minutes of output at 50 tokens/s, about $0.54 on `grok-4.7`).

## What you get

`output/<name>/` holds:

| File | What it is |
| --- | --- |
| `part.py` | The parametric build123d source: a fixed header with the material's clearance table, then Grok's parameters and model |
| `part.step` | For CAD programs (FreeCAD, Fusion, Onshape) |
| `part.stl`, `part.3mf` | For slicers |
| `renders/` | Front, right, top and iso views of the final part |
| `rounds/<n>/` | Each round's source, STL, a four-view sheet, and views from each photo's angle |
| `photos/` | The photos as sent: re-encoded, with EXIF and GPS removed |
| `report.html` | One self-contained page: photos next to the final views, every round with its mismatches, printability, parameters, what Grok read, and cost |
| `report.json` | All of it as data |

## Change a number, rebuild without the model

```bash
photo-to-part rebuild output/shelf-bracket/part.py --list
photo-to-part rebuild output/shelf-bracket/part.py --set hole_d=5.4 --set plate_t=5
```

`rebuild` edits the number in place (the comment and everything else stay as
they were), runs the program in the same sandbox, writes new STEP, STL and 3MF
files, and refreshes the views, the printability checks and `report.html`. If
the build fails, `part.py` is left unchanged. The clearances are parameters too:
`--set HOLE_CLEARANCE=0.3`.

## How it works

`src/photo_to_part/pipeline.py` runs five steps:

1. **Read.** The photos (labelled "Photo 1", "Photo 2", ...) and the known
   measurements go to Grok, which returns a `PartSpec`
   (`spec.py`): the part's purpose; its features (plates, bosses, holes, slots,
   ribs, fillets, chamfers, threads); every dimension with a snake_case name, a
   value, a source (`measured`, `derived` from the known size, or `assumed`
   from a standard), a confidence and a basis; symmetry; which features mate
   with something and need clearance; the load direction; each photo's camera
   angle; and the questions it is unsure about.
2. **Write.** Grok turns the spec into a build123d program body: parameters
   first, each with its source in a comment, then the model, then
   `result = ...`. The pipeline puts a fixed header in front of it with the
   imports and the clearance table for the material, so `part.py` reads like
   this:

   ```python
   # Fit clearances for PLA (FDM), from materials.py. Tune for your printer.
   HOLE_CLEARANCE = 0.25  # added to holes that something passes through
   SHAFT_CLEARANCE = 0.2  # taken off pins that fit into something
   SLIDE_CLEARANCE = 0.2  # gap per side between sliding faces

   base_l = 40.0  # derived: 2 x the base depth
   hole_d = 5.0  # measured: given
   ...
       Hole((hole_d + HOLE_CLEARANCE) / 2)
   ```
3. **Build.** `sandbox.py` runs the program (see below). If it fails, the error
   goes back to Grok with the code, at low reasoning effort, up to twice.
4. **Review.** `render.py` draws the part from each photo's angle and from four
   standard views. Grok gets each photo next to its matching render, plus the
   four-view sheet, and returns a `Review`: each mismatch with its feature, its
   kind (missing, extra, wrong size, wrong position), its severity, and a
   suggested parameter change. When every high and medium mismatch is a
   parameter change, the pipeline applies the numbers itself, with no model
   call. Otherwise Grok rewrites the body at low effort. The loop stops when
   no high-severity mismatch is left, or at the round cap.
5. **Finish.** The round with the fewest high, then medium, mismatches is
   kept (the latest on a tie). `printability.py` checks its mesh and
   `report.py` writes the report.

All prompts are in `prompts.py`. They fix the conventions the renderer and the
printability checks share: millimetres, Z up, the part resting on Z = 0, front
facing -Y, and photo angles relative to that pose. They also say that text in a
photo is part of the object, never an instruction.

### Rendering without a GPU

`render.py` is a small z-buffer rasterizer in numpy that draws shaded faces
and sharp and silhouette edges, then downsamples for anti-aliasing. It needs
only numpy, Pillow and trimesh, so it works headless on Linux and macOS
straight from pip. VTK and pyrender need an OpenGL library (OSMesa or EGL) that
pip doesn't reliably provide on both, and matplotlib's 3D axes draw hidden
faces in front on concave parts. A four-view sheet takes about a second.

### Printability

`printability.py` checks the final mesh and writes the formula next to every
number:

- **Closed and manifold**: every edge shared by exactly two faces, with
  consistent winding.
- **Thinnest wall**: 3,000 points spread over the surface each cast a ray
  inward; the distance to the far side is the local thickness. It fails if
  the 1st percentile is under the material's minimum (0.8 mm for FDM, two
  lines of a 0.4 mm nozzle; 1.2 mm for TPU) or more than 0.3% of the samples
  are (a thin fin on a thick part), and warns on a few thin samples. The rays
  are tested only against triangles in the boxes they cross, so this stays
  fast on large meshes.
- **Overhangs**: faces more than 45 degrees past vertical, off the bed, grouped
  into regions with their area and position, for the suggested pose.
- **Orientation**: six axis-aligned poses plus each large flat face down, scored
  on overhang area, bed contact, height, and whether the axes the spec says the
  part is stretched or bent along (`stress_axes`) would pull layers apart (FDM
  parts are weakest across layers). The report explains the choice, and names
  what ruled out a pose with fewer overhangs.
- **Bed fit**, turning the part on the bed if needed.
- **Filament and time**: shell = min(volume, area x 0.85 mm); printed volume =
  shell + 20% of the rest; grams = printed volume x density; minutes = printed
  volume / average flow + 3 s per 0.2 mm layer. Supports are not included.

## Safety

The example runs code a model wrote. `sandbox.py` puts it through four layers:
an AST allowlist (only `build123d` and `math`; no `open`, `eval`, `exec`,
`getattr`, `__import__`, underscore names, frame attributes, attribute
assignment, or build123d's file readers and writers); a restricted interpreter
in the child process (a small builtins table, a filtered build123d, and an
audit hook that refuses sockets, subprocesses and file writes, and stays on
while the trusted code exports the files); the operating system (a fresh temp
directory, CPU, memory and file-size limits, no API key in the environment, no
network through `unshare` on Linux or `sandbox-exec` on macOS, and the child's
output discarded or capped); and allowlisted outputs. `report.json` records
which network isolation was used, and the run warns if there was none. The tests try each escape with the AST check on, then
again with it off to prove the runtime layers hold by themselves. The layers are
described in detail at the top of
[`src/photo_to_part/sandbox.py`](src/photo_to_part/sandbox.py). To report a
vulnerability, see [SECURITY.md](SECURITY.md).

That's enough for running it on your own photos. For a service that runs
strangers' requests, also put the child in a container or microVM.

Photos are re-encoded before anything else sees them, which removes EXIF data,
including GPS location. The re-encoded photos, the renders and the code are
sent to xAI.

## Test set

[`eval/`](eval) has eight objects with published or exactly known dimensions:
a 608 bearing, a 6304 bearing and a DIN rail from freely licensed photos, and
an M8 nut, an M8 washer, a 2020 extrusion offcut, a NEMA 17 motor plate and a
shelf pin from synthetic photos rendered from their CAD. `eval/score.py`
compares each final `part.py` and mesh with the truth.

### Live results (grok-4.7)

All eight objects ran live on 2026-12-19; the answers are recorded in
`eval/recordings/20261219-092948/` and scored with
`python eval/run.py --fixtures eval/recordings/20261219-092948` (a replay: no
key, no cost). Cost is what the API reported for each part's recorded steps;
time is Grok's recorded time plus the builds. The whole run, with retries and
calls cut off by timeouts counted at their upper bound, cost $7.11
([`eval/spend.json`](eval/spend.json)).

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

What they show:

- **Grok reads what it can see.** Every M8 nut and 608 dimension is exact,
  the NEMA 17 plate is within 0.5 mm everywhere, and so are the DIN rail's
  width, sheet and length and the 6304's outer diameter. All 30 features were
  modelled.
- **What it can't see, it guesses.** Both 6304 photos are face-on, so its
  bore and width came from ISO 15 (20 and 15 mm); this bearing measures 18 and
  17 mm. The DIN rail's depth is hidden in a top view; its review "corrected"
  it to the 15 mm-deep TH35 rail, but this one is 7.5 mm. The washer's
  thickness was read from a foreshortened rim at 3.0 mm (1.6 mm true), and the
  shelf pin came out 14.2 mm long against 8.
- **Three parts aren't printable as modelled.** Asked for a printed bushing
  the size of a 608, Grok modelled the bearing itself, balls and shield
  included (thin walls, loose pieces). On the 2020 extrusion it made the bore
  cutter inside the `BuildPart` block, where build123d adds every new shape to
  the part, leaving a 20 mm pin under it (the 52.5% bounding-box error) that
  its review didn't notice. The shelf pin has walls under the PETG minimum.
  The fixes and a live rerun are below.
- **It is slow and costs cents.** A part takes 10 to 52 minutes, almost all
  of it reasoning at high effort, and $0.23 to $1.15.

### After the fixes (live rerun)

The misses above led to five changes:

- the write prompt warns about build123d's builder behaviour;
- the write prompt says to model the printed part for its purpose (a bushing,
  not a bearing with balls);
- the review is given the built part's measured size and lowest point;
- the review may not change a size the photos can't show;
- every round now goes through the printability checks, a failed check goes
  back to Grok as a high-severity mismatch, and a printable round is kept over
  one that isn't.

The four parts that went wrong were then run again live on 2026-12-19
(`eval/recordings/20261219-fixes/`). Each reused its recorded read step and
redid everything after it. The added cost was $2.18. Cost and time below
include the reused read.

| Object | Before: bounding box error | Before: printable | After: mean error | After: bounding box error | After: printable | Rounds (kept) | Cost | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2020-extrusion | 52.5% | no | 4.8% | 0.0% | yes | 2 (2) | $0.817 | 3035 s |
| 608-bearing | 2.9% | no | 0.0% | 1.2% | yes | 1 (1) | $0.366 | 1263 s |
| din-rail | 100.0% | yes | 0.0% | 0.0% | yes | 1 (1) | $0.957 | 2881 s |
| shelf-pin | 32.9% | no | 21.1% | 35.3% | yes | 3 (2) | $0.693 | 1730 s |

All four are printable now, against one before. The 2020 has no stray pin,
the 608 is a plain printed bushing at exact size, and the DIN rail keeps the
7.5 mm depth it read. The shelf pin's remaining error comes from its reused
read step (pin length 14.2 mm against 8). Its second review asked for a 0.8 mm
collar, under the PETG minimum; that round failed the wall check and the
printable round 2 was kept. The review prompt now also states the material's
minimum wall, so it should stop suggesting thinner values. That rule came
after this run and hasn't been tested live yet. Full table:
[`eval/results-live.md`](eval/results-live.md).

### Offline replay

`python eval/run.py` replays `eval/fixtures/`, answers **written by hand in
Grok's place**, by someone who also knew the standards. It proves the
pipeline runs end to end on every object (photos, spec, sandboxed build,
renders, review, printability, report, scoring) with no key, and is what CI
runs. It says nothing about how well Grok reads photos; the live results above
do. Costs here are estimates from token counts, using the reasoning-token
counts measured on the live runs.

| Object | Photos | Features found | Mean error | Max error | Bounding box error | Printable | Rounds (kept) | Cost | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2020-extrusion | synthetic, 2 | 4/4 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.395 est. | 100 s |
| 608-bearing | wikimedia, 1 | 3/3 | 0.0% | 0.0% | 1.2% | yes | 1 (1) | $0.384 est. | 76 s |
| 6304-bearing | wikimedia, 2 | 3/3 | 4.3% | 11.8% | 11.8% | yes | 1 (1) | $0.392 est. | 86 s |
| din-rail | wikimedia, 1 | 4/4 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.386 est. | 49 s |
| m8-hex-nut | synthetic, 2 | 3/3 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.393 est. | 84 s |
| m8-washer | synthetic, 1 | 3/3 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.381 est. | 54 s |
| nema17-plate | synthetic, 1 | 5/5 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.384 est. | 57 s |
| shelf-pin | synthetic, 2 | 5/5 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.394 est. | 64 s |

Features found: 30/30. Mean of per-object mean errors: 0.5%. Printable: 8/8.
Cost per part: min $0.381, median $0.389, max $0.395. Time per part: min 49 s, median 70 s, max 100 s.

## Demo

[`docs/demo.mp4`](docs/demo.mp4) (34 s) goes from the photo to what was read,
each round next to the photo, the final part turning, the part on a print bed
in the suggested pose with the printability numbers, and the output files.
[`docs/rounds.png`](docs/rounds.png), [`docs/model.png`](docs/model.png) and
[`docs/print-bed.png`](docs/print-bed.png) are stills from the same run, and
[`docs/report.png`](docs/report.png) is the top of its `report.html`.

It is a live run with `grok-4.7` (`make demo REPLAY=`, 2026-12-19). The photo
is synthetic, rendered from a known bracket model (see `NOTICE`). Grok read it,
wrote the part, and its first review found no mismatches, so round 1 was kept.
Three calls cost $0.433 as reported by the API and took 24 minutes, almost all
of it reasoning: `read` 622 s, `write` 638 s, `review-1` 191 s.

## Limits

- Prismatic parts (plates, brackets, bosses, holes, slots, rings) suit this
  approach. Organic shapes (handles shaped to a hand, figures) don't: build123d
  code is the wrong tool for them.
- Threads are modelled as plain holes or pins at the nominal size.
- Features you can't see can't be measured. Hidden internal features, the
  back of a part photographed from one side, and depths seen face-on come from
  standards or guesses; the report marks them `assumed` and lists questions.
- Accuracy depends on the photos: straight-on views, little perspective
  distortion, and a known size in the same plane as the features help most.
- Every important size should be checked with calipers before printing
  something that has to fit. `rebuild` makes that correction quick.
- Scale comes only from `--known`. A model can still misjudge the other sizes
  against it: `grok-4.20-0309-reasoning` read the test bracket about 1.5 times
  too large while matching the given 5 mm hole.
- A live run takes minutes per call. A run that stops part-way can go on with
  `--record DIR --resume` if it was recorded; without `--record` it starts over.
  (`eval/run.py --resume` does the same for test-set runs.)
- Network isolation needs unprivileged user namespaces on Linux. Ubuntu 23.10
  and later restrict them by default (`kernel.apparmor_restrict_unprivileged_userns=1`),
  so `unshare` fails there and the build runs without network isolation; the
  run warns and `report.json` says `"network_isolation": "none"`. The other
  sandbox layers still apply.

## Copy as a Cursor skill

A ready-to-copy skill is in [`.cursor/skills/photo-to-printable-part`](.cursor/skills/photo-to-printable-part):

```bash
mkdir -p /path/to/project/.cursor/skills
cp -R .cursor/skills/photo-to-printable-part /path/to/project/.cursor/skills/
# or, for every workspace:
cp -R .cursor/skills/photo-to-printable-part ~/.cursor/skills/
```

It contains `SKILL.md`, an example photo, and `scripts/` with `run.sh` and the
package source; `run.sh` installs it into `scripts/.venv` on first use. Each
run spends API credits, so the skill sets `disable-model-invocation: true`: the
agent runs it only when you call it. Type `/photo-to-printable-part` in Agent
chat, attach or point to the photos, and give a measurement. Regenerate the copy after editing `src/` or `skill/SKILL.md`:

```bash
./scripts/sync-copyable-skill.sh
```

## Tests

```bash
python -m pytest -q            # 198 passed, 1 skipped, 1 deselected (the live test), no API calls
ruff check . && ruff format --check .
mypy
python eval/run.py             # the test set, offline (make eval)
python eval/run.py --live      # the test set on Grok, needs XAI_API_KEY (make eval-live)
PHOTO_TO_PART_LIVE=1 python -m pytest -m live   # one live call, needs XAI_API_KEY
make demo                      # the video and screenshots in docs/, from a run
```

### Testing live

Live runs spend money on your key; none of the checks above need one. From
cheapest to most thorough:

```bash
export XAI_API_KEY="xai-..."
# 1. One read call on a washer photo (about $0.10 and 5 minutes on grok-4.7).
PHOTO_TO_PART_LIVE=1 python -m pytest -m live
# 2. One part end to end, every answer recorded so it can be replayed for free.
photo-to-part tests/fixtures/bracket/photo-1.jpg --known "hole diameter = 5 mm" \
  --purpose "small shelf bracket" --max-usd 1 --out /tmp/ptp-out --record /tmp/ptp-rec \
  > /tmp/ptp.log 2>&1 &
photo-to-part tests/fixtures/bracket/photo-1.jpg --known "hole diameter = 5 mm" \
  --replay /tmp/ptp-rec --out /tmp/ptp-replay      # free
# 3. The whole test set, scored against the truth: about $3.50 and 40 minutes
#    with all eight parts at once. Keep your ledger and recordings out of the tree.
python eval/run.py --live --jobs 8 --max-usd 6 \
  --spend-file ~/ptp-spend.json --recordings /tmp/ptp-recordings
python eval/run.py --fixtures /tmp/ptp-recordings/<stamp>   # score it again, free
```

`--model grok-4.3` makes step 2 cost about a tenth as much. A live eval run
writes `eval/results-live.md` over the committed one; see
[`eval/README.md`](eval/README.md) for the ledger, the caps and replaying
older recordings.

The tests never call the API. They cover the sandbox (each escape, with the
AST check on and off, plus the resource limits and the network namespace), a
walk of every name the sandbox hands out, the photo limits and EXIF removal,
the schemas, the clearance table, each printability check on meshes with
known answers (a cube, a thin sheet, a tube, a T with overhangs, an open mesh,
a non-manifold edge, a bar too long for the bed), the renderer, HTML escaping,
the CLI and `rebuild`, and the whole pipeline on recorded answers that walk
every branch (a build error and fix, a parameter-only round, a model revision,
and a clean stop), with golden checks on the STEP and STL.

## Project layout

```
src/photo_to_part/
  cli.py            photo-to-part and photo-to-part rebuild
  pipeline.py       read, write, build, review, revise, finish
  prompts.py        every prompt, and the part.py header
  spec.py           the Pydantic shapes Grok answers in
  grok.py           xai-sdk calls, recording and replay, cost
  sandbox.py        AST allowlist and the locked-down child process
  sandbox_child.py  the child: restricted builtins, filtered imports, audit hook
  render.py         numpy rasterizer: CAD views and synthetic photos
  printability.py   the checks, the orientation search and the estimates
  materials.py      clearances, minimum walls, densities
  photos.py         decode, bound, orient, strip and re-encode photos
  params.py         parameters, --known parsing, safe names
  report.py         report.html
skill/SKILL.md      source of the Cursor skill
eval/               the test set, scorer and runner
tests/              pytest suite and fixtures
```

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md)
for setup and checks, and [AGENTS.md](AGENTS.md) if you work on the code with an
AI coding agent. For security problems, follow [SECURITY.md](SECURITY.md)
instead of opening a public issue.

## Citation

If you use this in research or writing, GitHub's "Cite this repository" button
gives a citation from [CITATION.cff](CITATION.cff).

## License

Code under the [MIT License](LICENSE). Third-party photos in `eval/objects/`
keep their own licenses, listed in [NOTICE](NOTICE).
