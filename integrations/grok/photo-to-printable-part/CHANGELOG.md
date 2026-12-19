# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- `eval/score.py` matched the wrong parameters on live runs: `outer_race_id`
  stood in for a bearing's outer diameter and `od_chamfer_w` for its width, so
  a live 608 with every size right scored 37% mean error. Chamfer, fillet,
  clearance, gap and overlap parameters are now skipped, and the truth patterns
  try specific names first. Offline scores are unchanged.
- Replaying live recordings with `eval/run.py --fixtures` labelled the results
  "hand-authored fixtures (not Grok output)", reported replay time instead of
  Grok's, and overwrote `results-offline.md`. Replays now say where their
  answers came from, report the recorded time, and write `results-replay.md`.

### Changed

- The write prompt warns that build123d adds every shape constructed inside a
  `BuildPart` block to the part, the cause of a stray 20 mm pin on a live run.
- The review prompt gets the built model's measured size and Z range next to
  the spec's overall size, and treats a >10% difference or geometry below the
  bed as high severity.
- Replay cost estimates assume the reasoning-token counts measured on live
  `grok-4.7` calls (high 23,000, low 900, medium 12,000 unmeasured) instead of
  3,000 / 600 / 1,500. Offline estimates went from about $0.08 to $0.44 per
  part, in line with the $0.37 to $0.71 the API reported.
- The README and build notes report the live test-set results so far.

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
