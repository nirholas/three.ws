# Photo to Printable Part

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
saves every answer as a fixture you can `--replay` later.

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
again with it off to prove the runtime layers hold by themselves. Details and
residual risks are in [SECURITY-REVIEW.md](SECURITY-REVIEW.md).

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

The results below are from an **offline replay of hand-written answers, not
from Grok**. No xAI API key was available while this example was built, so
`eval/fixtures/` holds answers written by hand in Grok's place, by someone who
also knew the standards. They prove the pipeline runs end to end on every
object, and say little about how well Grok reads photos. Run
`python eval/run.py --live` for real numbers.

| Object | Photos | Features found | Mean error | Max error | Bounding box error | Printable | Rounds (kept) | Cost | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2020-extrusion | synthetic, 2 | 4/4 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.089 est. | 41 s |
| 608-bearing | wikimedia, 1 | 3/3 | 0.0% | 0.0% | 1.2% | yes | 1 (1) | $0.077 est. | 44 s |
| 6304-bearing | wikimedia, 2 | 3/3 | 4.3% | 11.8% | 11.8% | yes | 1 (1) | $0.086 est. | 39 s |
| din-rail | wikimedia, 1 | 4/4 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.079 est. | 25 s |
| m8-hex-nut | synthetic, 2 | 3/3 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.086 est. | 29 s |
| m8-washer | synthetic, 1 | 3/3 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.074 est. | 23 s |
| nema17-plate | synthetic, 1 | 5/5 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.077 est. | 28 s |
| shelf-pin | synthetic, 2 | 5/5 | 0.0% | 0.0% | 0.0% | yes | 1 (1) | $0.088 est. | 32 s |

Features found: 30/30. Mean of per-object mean errors: 0.5%. Printable: 8/8.
Cost per part: min $0.074, median $0.083, max $0.089. Time per part: min 23 s, median 31 s, max 44 s.

The miss on `6304-bearing` is the kind the set is built to catch: both photos
are face-on, so the width can't be seen and was taken from the ISO 15 size
(15 mm), but this bearing measures 17 mm.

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
python -m pytest -q            # 156 passed, 1 deselected (the live test), no API calls
ruff check . && ruff format --check .
mypy
python eval/run.py             # the test set, offline (make eval)
python eval/run.py --live      # the test set on Grok, needs XAI_API_KEY (make eval-live)
PHOTO_TO_PART_LIVE=1 python -m pytest -m live   # one live call, needs XAI_API_KEY
make demo                      # the video and screenshots in docs/, from a run
```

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
