---
name: photo-to-printable-part
description: Turn one to four photos of a broken or missing part, plus one known measurement, into a parametric build123d model, STEP, STL and 3MF files, and a printability report, using Grok through the xAI API. Use when the user wants a 3D-printable replacement part, a CAD model or STL from photos, or to tweak and rebuild a part.py made by this skill.
disable-model-invocation: true
---

# Photo to Printable Part

Grok reads the photos into a part spec, writes the part as build123d code with every dimension a named parameter, and checks renders of the model against the photos until no serious mismatch is left. The code runs in a sandbox (AST allowlist, restricted interpreter, resource limits, no network). The result is `part.py`, `part.step`, `part.stl`, `part.3mf`, `part-print.stl` (turned the way to print it), `report.html` and `report.json` in `output/<name>/`.

This skill can run as a project skill (`.cursor/skills/photo-to-printable-part`) or a personal skill (`~/.cursor/skills/photo-to-printable-part`). The entry point is `scripts/run.sh` inside the skill directory; set `PHOTO_TO_PART_DIR` to override the detected `scripts` directory.

## When to use

- "Make a printable replacement for this part", "turn this photo into an STL", "model this bracket so I can print it".
- "Change the hole to 8.4 mm and rebuild" for a `part.py` this skill made.

Skip when the user wants organic shapes (figures, faces), threads that must print functional, or a part whose important features are hidden inside it: say why and stop.

## Step 1: Gather the inputs

You need:

1. **1 to 4 photos of the same part**, as files in the workspace. JPEG, PNG or WebP. Several angles help; a ruler or a coin in the frame helps more.
2. **At least one known measurement**, like `hole diameter = 8 mm`. A photo has no scale, so without one true size every dimension is a guess. If the user did not give one, ask for it, and suggest the easiest thing to measure: a hole, the overall width, or the thickness.
3. Optional: the material (`PLA`, `PETG`, `ABS`, `ASA`, `TPU`, `NYLON`, `RESIN`; default `PLA`), what the part is for, and the printer (`--printer bambu-a1`; `--help` lists them) or its bed size (`--bed 256x256x256`).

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

The first run creates a virtual environment in `scripts/.venv` and installs build123d, which takes a few minutes and about 900 MB. A run makes 3 to 10 API calls and, on the default `grok-4.7`, takes 10 to 50 minutes and costs $0.20 to $1.20, almost all of it reasoning; run it in the background, with its output going to a file, and tell the user. Progress lines appear as each step finishes; a quiet run is still thinking, so don't stop it. `--model grok-4.3` costs about a quarter as much and runs about three times faster (measured on one part), but is much less tested.

`--max-usd` (default 1.00) stops the run before the next call once it has spent that much, so a run can end up to one call over it. A call that gets no answer within 30 minutes counts as $0.54, since it may still be billed, so one of those can use up the default cap; `--max-usd 2` leaves room for a part with many features. A stopped run says what it spent, keeps the best part it had built, and keeps every answer in `output/<name>/answers`. To go on without paying again for the finished steps, run the same command with `--record output/<name>/answers --resume` added and a higher `--max-usd`; it writes a new folder, `output/<name>-2`.

## Step 3: Report back

Read `output/<name>/report.json` and tell the user, briefly:

- whether it is printable, and any check that failed or warned (thin walls, overhangs, bed fit);
- the suggested print orientation and why (`printability.orientation_reason`), and `printability.bigger_bed` if it is not empty;
- grams and minutes (`printability.estimate`), and the run's cost (`usage.total.cost_usd`);
- **the sizes to measure before printing** (`to_measure`): the photos don't show them, show them poorly, or didn't confirm them, so they may be well off. List each with its value and ask the user to check it with calipers;
- Grok's open questions (`spec.questions`);
- if `stopped` is not empty, that the run ended early, why, and how to go on (Step 2);
- a link to `output/<name>/report.html` and the path of `part-print.stl`, the file to print.

## Step 4: Tweak without the model

Every dimension is a parameter at the top of `part.py`. `--list` prints their names; use those, since each part has its own. To change one and rebuild all the files and the report, without an API call or a key (in a new shell, set `RUNNER_DIR` again as in Step 2):

```bash
"$RUNNER_DIR/run.sh" rebuild output/<name>/part.py --list
"$RUNNER_DIR/run.sh" rebuild output/<name>/part.py --set hole_d=8.4 --set plate_t=5
```

Prefer this over a new run when the user's correction is a size. The clearances (`HOLE_CLEARANCE` and friends) are parameters too.

## Step 5: Print it, if the user wants to

`part-print.stl` is already turned the way the report suggests. Offer what fits the user:

- **Their slicer**: open `part-print.stl` and keep it the way it stands.
- **https://three.ws/print**: they upload `part-print.stl` (free account), choose their printer, and under "Change it first" set "Side that goes down" to "Keep it upright", or the page turns the part by support alone. It opens the plate in their slicer app, makes G-code for many printers in PLA or PETG, or shows prices to have the part shipped. It cuts a part that comes within 5 mm of the bed's edge into pieces to glue, so for a load-bearing part that is nearly as long as the bed, suggest their own slicer instead. The user does the upload; don't upload their part yourself.
- **A printer on their network**, when the `@three-ws/printer-mcp` tools are available: `check_print_file`, then `send_print_file`, with a G-code file made for that exact printer. Never start a print without asking first whether the bed is empty.

Remind them of any size still in `to_measure` before they print.

## Auth

The runner reads `XAI_API_KEY` from the environment. Create a key at https://console.x.ai. Never print it or write it into a file you commit.

## Caveats

- Photos are re-encoded before anything else sees them, which removes EXIF data including GPS location. Only the re-encoded copies are sent to the API and saved in `output/<name>/photos/`.
- Sizes are estimates from photos and one measurement. Check the critical ones with calipers and rebuild before printing anything that must fit.
- Threads are modelled as plain holes or pins at the nominal size.
- The sandbox needs `unshare` (Linux) or `sandbox-exec` (macOS) to cut off the network; without either, it still runs with the other layers and says so in the report.
