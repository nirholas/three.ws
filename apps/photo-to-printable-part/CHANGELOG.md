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
- `eval/run.py`: `--spend-file`, `--project-cap` and `--recordings`.
- The CLI prints what a failed live run spent.

### Changed

- Every round goes through the printability checks, and a printable round is kept
  over one that matches better but can't be printed.
- The write and review prompts state the material's minimum wall and ask for one
  solid part.
- Offline cost estimates use the reasoning-token counts measured on live runs.

### Fixed

- Sizes seen at a slant are corrected from the photos instead of judged by eye.
- A size no photo shows is always labelled `assumed`, at 0.5 confidence or less.
- A review can no longer undo a correct size or ask for a wall under the minimum.
- `check_source` accepts only the Python syntax a CAD program needs. This applies to
  an edited `part.py` on `rebuild` too.
- API errors that retrying won't fix are reported in one line and not retried.
- Models that refuse `reasoning_effort` are called without it.
- An answer that doesn't fit the requested shape still counts toward the budget.
- `PartSpec.check()` accepts one parameter shared by two features.
- Build errors quote the failing line with the right line number.
- `eval/run.py`: one part failing no longer stops the others, a part that stopped
  part-way is not scored as finished, and replays are labelled as replays.
- `eval/score.py` matches parameters by their specific names.
- The copied Cursor skill matches the source, and `run.sh` installs again when the
  code has changed.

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
