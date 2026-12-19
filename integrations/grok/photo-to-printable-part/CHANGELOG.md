# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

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

### Changed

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
