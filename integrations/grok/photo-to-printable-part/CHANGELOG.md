# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `part-print.stl`: the part turned the way the report says to print it, written
  by every run and every `rebuild`.
- `--printer`: the build volume of 29 common printers by name, instead of `--bed`.
- The report says when a bigger printer would allow a much better way up, and how
  big, or what a part that fits no way up would need.
- "Print it" in the README and the skill: slicer, three.ws/print, or a printer on
  your network.
- `fit.py`: once a round builds, the pipeline slides the model's edges onto the
  edges in the photos and corrects the camera angles and every size the photos
  settle, with no model call. The report shows what changed. A fit that doesn't
  match the photos well enough is refused.
- "Measure these before you print": sizes the photos don't settle are listed at
  the end of a run, in `report.html` and as `to_measure` in `report.json`.
- A run that stops part-way (`--max-usd`, an API error, a time-out) keeps the
  best part it had built and every answer, in `output/<name>/answers`, and prints
  the command that goes on without paying for them again.

### Fixed

- Sizes seen at a slant were judged by eye and came out too large: a shelf pin's
  8 mm length as 14.2 mm, a washer's 1.6 mm thickness as 3 mm. See `fit.py` above.
- A size no photo shows could be labelled `derived`, or carry 0.86 confidence. It
  is now always `assumed`, at 0.5 or less.
- A review could undo a correct size from one round to the next, or ask for a wall
  under the material's minimum. Both are now stopped in code, not only by the prompt.
- The copied Cursor skill was behind the source: it lacked `--record DIR --resume`
  and negative positions.
- `eval/run.py` scored a part that had stopped part-way as finished.
- `run.sh` in the copied skill kept running the old code after a newer copy was put
  over it. It now installs again when the code has changed.

Live results, 2026-12-21 (latest run of each part): mean size error 5.7%, from 7.9%;
8/8 printable. The shelf pin got worse (36.2%, from 21.1%); see the README.

- `eval/score.py` matched the wrong parameters on live runs: `outer_race_id`
  stood in for a bearing's outer diameter, `od_chamfer_w` for its width and
  `mounting_hole_spacing` for a NEMA 17 screw hole, so a live 608 with every
  size right scored 37% mean error and the plate 811.8%. Chamfer, fillet,
  clearance, gap and overlap parameters are now skipped, and the truth patterns
  try specific names first. Offline scores are unchanged.
- Replaying live recordings with `eval/run.py --fixtures` labelled the results
  "hand-authored fixtures (not Grok output)", reported replay time instead of
  Grok's, and overwrote `results-offline.md`. Replays now say where their
  answers came from, report the recorded time, and write `results-replay.md`;
  a replay that finds no recorded answers no longer touches the offline results.
- An API error that retrying won't fix (a wrong key, no credit, a refused
  request) escaped as a raw gRPC error: the CLI printed a traceback, and the
  eval runner would have stopped instead of failing that part. It is now a
  one-line `ApiError` with the status and the API's message, and is not retried.
- `--model grok-4.20-0309-reasoning` (and `-non-reasoning`, `-multi-agent-0309`)
  failed at the first call: these models refuse `reasoning_effort`. They are
  now called without it, and any other model that refuses it is asked again
  without it. They have prices in `PRICES`, and aliases such as
  `grok-4.7-latest` are priced by their base name.
- An answer that didn't fit the requested shape raised inside `chat.parse()`
  before its cost was read, so a billed call went uncounted. The call now
  uses `response_format` and `sample()`, charges the budget, then validates.
- `PartSpec.check()` refused a spec that listed one shared parameter (both
  flanges' `plate_t = 5`) under two features. Only a name with two different
  values is refused now.
- The fix step was told `part.py` line numbers (header included) while shown
  only the body, so it looked 14 lines off. Errors are renumbered to the body
  and the failing line is quoted.
- `eval/run.py`: an unexpected error in one part escaped the process pool and
  lost every part's spend from the ledger; it now fails only that part. The
  2020 extrusion's centre bore was scored against `center_boss_w` instead of
  `center_bore_d`.
- `tests/test_sandbox.py::test_runtime_blocks_reading_through_dotdot` failed in
  a deeply nested virtualenv (the sandbox was right; the test's path stopped
  short of `/`).

### Added

- `eval/run.py --spend-file`, `--project-cap` and `--recordings`, so a clone
  keeps its own spend ledger and recordings instead of the maintainers'
  `eval/spend.json` ($9.30 of its $10 used).
- The CLI prints what a failed live run spent, and flushes its progress lines.
- README: models checked live with cost and time per run, a live-testing
  path from one call to the whole test set, and limits (network isolation on
  Ubuntu 23.10+, runs that can't resume, scale misreads).

### Changed

- Every round's mesh goes through the printability checks. A failed check is
  sent back to the revise step as a high-severity mismatch, and a printable
  round is kept over one that matches better but can't be printed.
- The write prompt says to model what will be printed for the stated purpose,
  as one solid (a plain bushing, not a bearing with balls), and gives the
  material's minimum wall.
- The review prompt says a size the photos can't show is not a mismatch, and
  never to suggest a wall thinner than the material's minimum.
- The write prompt warns that build123d adds every shape constructed inside a
  `BuildPart` block to the part, the cause of a stray 20 mm pin on a live run.
- The review prompt gets the built model's measured size and Z range next to
  the spec's overall size, and treats a >10% difference or geometry below the
  bed as high severity.
- Replay cost estimates assume the reasoning-token medians measured on 33 live
  `grok-4.7` calls (high 20,000, low 2,000; medium 11,000, unmeasured) instead
  of 3,000 / 600 / 1,500. Offline estimates went from about $0.08 to $0.39 per
  part, in line with the $0.23 to $1.15 the API reported.
- The live test set is complete: all eight objects ran on `grok-4.7`
  (30/30 features, 11.0% mean dimensional error, 5/8 printable, $7.11 in all).
  The README and build notes report and explain the results.
- A live rerun of the four parts that went wrong (`eval/recordings/20261219-fixes/`,
  $2.18) made all four printable, against one before: the 2020 extrusion lost
  its stray pin, the 608 became a plain bushing and the DIN rail kept its depth.

## [0.1.0] - 2026-12-19

### Added

- `photo-to-part`: one to four photos plus one known measurement in; a
  parametric build123d `part.py`, STEP, STL, 3MF and a self-contained
  `report.html` out.
- Read, write, build, review and revise rounds with Grok through `xai-sdk`
  structured output; parameter-only fixes are applied without a model call.
- Four-layer sandbox for model-written code: AST allowlist, restricted child
  interpreter with an audit hook, OS limits with no network, allowlisted
  outputs.
- Printability checks: manifold, thinnest wall, overhangs, orientation, bed
  fit, filament and print time.
- `photo-to-part rebuild`: change a dimension and rebuild without the model.
- Recording and replay of model answers, an eight-object test set with a
  scorer, and a copyable Cursor skill.
- Discoverability and community files: `llms.txt`, `AGENTS.md`,
  `CITATION.cff`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`,
  issue forms and a pull request template; package keywords, classifiers and
  project URLs.

[Unreleased]: https://github.com/nirholas/photo-to-printable-part/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/nirholas/photo-to-printable-part/releases/tag/v0.1.0
