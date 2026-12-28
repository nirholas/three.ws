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
`RESIN`) sets the fit clearances and minimum wall; `--printer bambu-a1` sets the
build volume for one of 29 common printers (`--help` lists them), and
`--bed 256x256x256` for any other; `--rounds` (default 3) caps the review rounds;
`--max-usd` (default 1.00) stops before a call once the run has spent that much
(a stopped run keeps the best part it had built and all its answers, and says how
to go on without paying for them again); `--model` or `XAI_MODEL` changes the model (default `grok-4.7`); `--record DIR`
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
| `grok-4.7` (default) | yes | Full runs of all eight test objects, three brackets and a knob: $0.23 to $1.39 per part, 10 to 68 minutes. |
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
| `part-print.stl` | The one to print: already turned the way the report suggests |
| `part.stl`, `part.3mf` | The part as modelled, for other tools |
| `renders/` | Front, right, top and iso views of the final part |
| `rounds/<n>/` | Each round's source, STL, a four-view sheet, and views from each photo's angle |
| `photos/` | The photos as sent: re-encoded, with EXIF and GPS removed |
| `answers/` | Only after a run that stopped early: every answer so far, for `--record DIR --resume` |
| `report.html` | One self-contained page: photos next to the final views, the sizes to measure before you print, every round with its mismatches, printability, parameters, what Grok read, and cost |
| `report.json` | All of it as data |

## Print it

The report says which way up to print the part, weighing supports against the
direction it gets pulled in use. `part-print.stl` is already turned that way.
Check the sizes under "Measure these before you print" first.

**In your slicer.** Open `part-print.stl` and don't let the slicer turn it.

**On [three.ws/print](https://three.ws/print)**, by the maker of this project.
Uploading needs a free account.

1. Upload `part-print.stl` and choose your printer.
2. Under **Change it first**, set **Side that goes down** to **Keep it upright**.
   Otherwise the page turns the part to need the least support, and it doesn't
   know which way the part gets pulled.
3. Open the plate in your slicer app, or, for the printers that have the option,
   get the G-code in PLA or PETG.

The page keeps 5 mm clear at each edge of the bed and cuts anything longer into
pieces to glue. If it shows more than one part and yours has to carry a load, use
your own slicer or a bigger printer instead.

To have the part made instead, the same page shows prices from print shops that ship it.

**From an AI app.** [`@three-ws/printer-mcp`](https://www.npmjs.com/package/@three-ws/printer-mcp)
puts a G-code file on a Klipper, OctoPrint or PrusaLink printer on your own network.
It checks the file first, and starts a print only if you turned that on:

```bash
claude mcp add printer -e PRINTER_URL=http://192.168.1.50 -- npx -y @three-ws/printer-mcp
```

Stay near the printer for the first layer, and don't trust a printed part with a
load that could hurt someone if it broke.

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

`src/photo_to_part/pipeline.py` runs six steps:

1. **Read.** The photos (labelled "Photo 1", "Photo 2", ...) and the known
   measurements go to Grok, which returns a `PartSpec`
   (`spec.py`): the part's purpose; its features (plates, bosses, holes, slots,
   ribs, fillets, chamfers, threads); every dimension with a snake_case name, a
   value, where its two ends are in the photo (in pixels), whether the photos
   show it at full length, at a slant or not at all, a source (`measured`,
   `derived` from the known size, or `assumed` from a standard), a confidence
   and a basis; symmetry; which features mate
   with something and need clearance; the load direction; each photo's camera
   angle and the box around the part; and the questions it is unsure about. A size
   the photos can't show is always marked `assumed`, at 0.5 confidence or less,
   and goes on the list of sizes to measure before printing.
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
4. **Fit.** `fit.py` corrects the sizes from the photos themselves, with no model
   call. A vision model judges proportions by eye, and a slanted view fools it: a
   5 mm shelf pin's 8 mm length was read as 14.2 mm, and a washer's 1.6 mm rim as
   3 mm. So the pipeline draws the built part's visible edges into each photo,
   slides them onto the edges there, and solves for the camera angles and the
   named sizes together, with the known measurement held fixed. A size it settles
   to within 5% replaces the reading, unless the two already agree. A size that
   moves no visible edge is marked `assumed`. If the part's shape doesn't match
   the photo well enough, the fit is refused and the readings stay. It runs after
   round 1 and after every rewrite, takes about 15 seconds to a few minutes, and
   the report shows what it changed.
5. **Review.** `render.py` draws the part from each photo's angle and from four
   standard views. Grok gets each photo, the photo cropped to the part and framed
   like the render, its matching render, and the four-view sheet, with how much
   wider or narrower the render's outline is than the photo's. It returns a `Review`: each mismatch with its feature, its
   kind (missing, extra, wrong size, wrong position), its severity, and a
   suggested parameter change. When every high and medium mismatch is a
   parameter change, the pipeline applies the numbers itself, with no model
   call. Two rules hold whatever the review asks for: a wall under the
   material's minimum is raised to it, and a size settled by the fit is not
   changed. Otherwise Grok rewrites the body at low effort. The loop stops when
   no high-severity mismatch is left, or at the round cap.
6. **Finish.** The round with the fewest high, then medium, mismatches is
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
  what ruled out a pose with fewer overhangs. `part-print.stl` is saved in the
  chosen pose.
- **Bed fit**, turning the part on the bed if needed. When a bigger printer would
  allow a much better pose, the report says how big. The gray bracket in
  [`examples/`](examples) stands 250 mm tall on the default 220 x 220 mm bed, and
  lies flat, 4 mm tall, with `--printer bambu-a1`.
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

All eight objects ran live on 2026-12-21, every answer fresh, for $4.26. Two
parts went wrong, which led to two general fixes, and those two were run again
from the start for $1.26. The table has the latest run of each part, next to its
best result from 2026-12-19. Cost is what the API reported.

| Object | Photos | Mean size error before | Mean size error now | Largest now | Bounding box error now | Printable | Cost | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2020-extrusion (rerun) | synthetic, 2 | 4.8% | 0.0% | 0.0% | 0.0% | yes | $0.774 | 2123 s |
| 608-bearing | wikimedia, 1 | 0.0% | 0.0% | 0.0% | 1.2% | yes | $0.336 | 1008 s |
| 6304-bearing | wikimedia, 2 | 7.6% | 7.6% | 11.8% | 11.8% | yes | $0.381 | 1140 s |
| din-rail | wikimedia, 1 | 0.0% | 0.0% | 0.0% | 0.0% | yes | $0.724 | 1476 s |
| m8-hex-nut | synthetic, 2 | 0.0% | 0.0% | 0.0% | 1.9% | yes | $0.874 | 1932 s |
| m8-washer | synthetic, 1 | 29.2% | 2.1% | 6.2% | 6.2% | yes | $0.285 | 640 s |
| nema17-plate | synthetic, 1 | 0.4% | 0.1% | 0.2% | 0.5% | yes | $0.625 | 1690 s |
| shelf-pin (rerun) | synthetic, 2 | 21.1% | **36.2%** | 107.5% | 80.6% | yes | $0.485 | 1301 s |

Mean over the eight: 5.7%, from 7.9%. Without the shelf pin: 1.4%, from 6.0%. All
eight are printable. One feature of 30 was not found, the shelf pin's round rest,
which was modelled as a flat tongue.

What they show:

- **Fitting to the photos works where the model has the right shape.** The motor
  plate was read as 48 mm wide and corrected to 42.4 (true 42.3). The extrusion's
  slot depth went from 6.0 to 4.8 mm, which is exact. The washer's thickness, read
  as 3 mm before, is 1.7 (true 1.6). A review then asked to shrink the washer's
  correct hole from 8.4 to 7.6 mm, and was overruled.
- **The shelf pin is still wrong, and worse than before.** In the side view its
  lower half is in shade. Grok took the pin to be about 90 pixels high where it is
  about 150, so the 5 mm that sets the scale was laid on part of it, and the rest
  came out too long: 16.6 mm for an 8 mm pin. In the full run the same mistake
  made every size about twice too large (75.5% mean error). The review passed it
  both times. The current code notices that the photos don't bear those sizes out
  and lists them to be measured, but it can't put them right.
- **Hidden sizes are still guesses, now labelled as such.** The 6304's width can't
  be seen in its two face-on photos. It came from ISO 15 (15 mm; this bearing
  measures 17), is marked `assumed`, and is on the list to measure. Its bore was
  read as 20 mm against a measured 18; the photos show several rings between 16
  and 22 mm and don't settle which is the bore.
- **One run is one sample.** Grok's readings change from run to run: the
  extrusion's length was 20% short in the full run and exact in the rerun. The two
  reruns are therefore not proof that the fixes alone made the difference.
- **It is slow and costs cents.** A part took 11 to 35 minutes, almost all of it
  reasoning, and $0.29 to $0.87.

After those runs the fit was improved once more (it could mix up corners a few
hundredths of a millimetre apart). Replaying every recorded answer through the
final code gives the same sizes, and the shelf pin's now all go on the list to measure. The first full run, both parts included, is in
[`eval/results-live.md`](eval/results-live.md), the rerun in
[`eval/results-live-rerun.md`](eval/results-live-rerun.md), and the answers in
`eval/recordings/20261221-060854/` and `20261221-071421/`. The 2026-12-19 runs are
described in [`docs/BUILD-NOTES.md`](docs/BUILD-NOTES.md).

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
- Everything is scaled from the known measurement, so if Grok lays it on the wrong
  edge, every other size is off by the same factor. A side in deep shade can cause
  that (the shelf pin in the test set). Even, soft light helps, and so does giving
  a second measurement.
- Every important size should be checked with calipers before printing
  something that has to fit. `rebuild` makes that correction quick.
- Scale comes only from `--known`. A model can still misjudge the other sizes
  against it: `grok-4.20-0309-reasoning` read the test bracket about 1.5 times
  too large while matching the given 5 mm hole.
- A live run takes minutes per call. A run that stops part-way keeps its answers
  in `output/<name>/answers` and can go on with `--record DIR --resume`. Only a
  run killed from outside loses them, unless it was started with `--record`.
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
python -m pytest -q            # 242 tests, no API calls (the live test is left out)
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

`--model grok-4.3` makes step 2 cost about a quarter as much ($0.10 against $0.37
on the 6304 bearing). A live eval run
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
  printers.py       build volumes for --printer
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
