---
name: photo-to-printable-part
description: Turn one to four photos of a broken or missing part, plus one known measurement, into a parametric build123d model, STEP, STL and 3MF files, and a printability report, using Grok through the xAI API. Use when the user wants a 3D-printable replacement part, a CAD model or STL from photos, or to tweak and rebuild a part.py made by this skill.
disable-model-invocation: true
---

# Photo to Printable Part

Grok reads the photos into a part spec, writes the part as build123d code with every dimension a named parameter, and checks renders of the model against the photos until no serious mismatch is left. The code runs in a sandbox (AST allowlist, restricted interpreter, resource limits, no network). The result is `part.py`, `part.step`, `part.stl`, `part.3mf`, `report.html` and `report.json` in `output/<name>/`.

This skill can run as a project skill (`.cursor/skills/photo-to-printable-part`) or a personal skill (`~/.cursor/skills/photo-to-printable-part`). The entry point is `scripts/run.sh` inside the skill directory; set `PHOTO_TO_PART_DIR` to override the detected `scripts` directory.

## When to use

- "Make a printable replacement for this part", "turn this photo into an STL", "model this bracket so I can print it".
- "Change the hole to 8.4 mm and rebuild" for a `part.py` this skill made.

Skip when the user wants organic shapes (figures, faces), threads that must print functional, or a part whose important features are hidden inside it: say why and stop.

## Step 1: Gather the inputs

You need:

1. **1 to 4 photos of the same part**, as files in the workspace. JPEG, PNG or WebP. Several angles help; a ruler or a coin in the frame helps more.
2. **At least one known measurement**, like `hole diameter = 8 mm`. A photo has no scale, so without one true size every dimension is a guess. If the user did not give one, ask for it, and suggest the easiest thing to measure: a hole, the overall width, or the thickness.
3. Optional: the material (`PLA`, `PETG`, `ABS`, `ASA`, `TPU`, `NYLON`, `RESIN`; default `PLA`), what the part is for, and the printer's bed size (`--bed 256x256x256`).

## Step 2: Run the pipeline

```bash
resolve_runner_dir() {
  if [ -n "${PHOTO_TO_PART_DIR:-}" ] && [ -x "$PHOTO_TO_PART_DIR/run.sh" ]; then
    printf '%s\n' "$PHOTO_TO_PART_DIR"; return 0
  fi
  git_root="$(git rev-parse --show-toplevel 2>/dev/null || true)"
  for dir in \
    "$PWD/.cursor/skills/photo-to-printable-part/scripts" \
    "${git_root:+$git_root/.cursor/skills/photo-to-printable-part/scripts}" \
    "$HOME/.cursor/skills/photo-to-printable-part/scripts"
  do
    if [ -n "$dir" ] && [ -x "$dir/run.sh" ]; then printf '%s\n' "$dir"; return 0; fi
  done
  echo "Could not find photo-to-printable-part/scripts. Copy .cursor/skills/photo-to-printable-part into this project or ~/.cursor/skills, or set PHOTO_TO_PART_DIR." >&2
  return 1
}

RUNNER_DIR="$(resolve_runner_dir)"
[ -n "${XAI_API_KEY:-}" ] || { [ -f .env ] && set -a && . ./.env && set +a; }

"$RUNNER_DIR/run.sh" path/to/photo-1.jpg path/to/photo-2.jpg \
  --known "hole diameter = 8 mm" \
  --material PETG \
  --purpose "bracket that holds a shelf to the wall" \
  --out output
```

The first run creates a virtual environment in `scripts/.venv` and installs build123d, which takes a few minutes and about 900 MB. A run makes 3 to 10 API calls and, on the default `grok-4.7`, takes 10 to 50 minutes and costs $0.20 to $1.20, almost all of it reasoning; run it in the background and tell the user. `--model grok-4.3` is about ten times cheaper and faster. `--max-usd` (default 1.00) stops it before a call once it has spent that much.

## Step 3: Report back

Read `output/<name>/report.json` and tell the user, briefly:

- whether it is printable, and any check that failed or warned (thin walls, overhangs, bed fit);
- the suggested print orientation and why (`printability.orientation_reason`);
- grams and minutes (`printability.estimate`), and the run's cost (`usage.total.cost_usd`);
- Grok's open questions (`spec.questions`), and any dimension with `source: "assumed"` and low confidence: these are the numbers to check with calipers;
- a link to `output/<name>/report.html` and the path of `part.stl` or `part.3mf` to slice.

## Step 4: Tweak without the model

Every dimension is a parameter at the top of `part.py`. To change one and rebuild all the files and the report, without an API call:

```bash
"$RUNNER_DIR/run.sh" rebuild output/<name>/part.py --list
"$RUNNER_DIR/run.sh" rebuild output/<name>/part.py --set hole_d=8.4 --set plate_t=5
```

Prefer this over a new run when the user's correction is a size. The clearances (`HOLE_CLEARANCE` and friends) are parameters too.

## Auth

The runner reads `XAI_API_KEY` from the environment. Create a key at https://console.x.ai. Never print it or write it into a file you commit.

## Caveats

- Photos are re-encoded before anything else sees them, which removes EXIF data including GPS location. Only the re-encoded copies are sent to the API and saved in `output/<name>/photos/`.
- Sizes are estimates from photos and one measurement. Check the critical ones with calipers and rebuild before printing anything that must fit.
- Threads are modelled as plain holes or pins at the nominal size.
- The sandbox needs `unshare` (Linux) or `sandbox-exec` (macOS) to cut off the network; without either, it still runs with the other layers and says so in the report.
