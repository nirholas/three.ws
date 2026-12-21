# Test set

Eight objects with published or exactly known dimensions, so a run can be scored
against the truth instead of judged by eye.

| Object | Photos | Known measurement given | Truth comes from |
| --- | --- | --- | --- |
| `608-bearing` | 1 real (Wikimedia, CC BY 4.0) | outer diameter = 22 mm | ISO 15 size for 608: 8 x 22 x 7 |
| `6304-bearing` | 2 real (Wikimedia, CC BY 4.0) | outer diameter = 52 mm | the photographer's caliper measurement, 18 x 52 x 17. ISO 15 says 20 x 52 x 15; this bearing doesn't match it, which makes it a test of reading the photo instead of assuming the standard |
| `din-rail` | 1 real (Wikimedia, public domain) | rail width = 35 mm | EN 60715 TS35 x 7.5: 35 wide, 7.5 deep, 1 mm sheet. Only the top is visible |
| `m8-hex-nut` | 2 synthetic | across flats = 13 mm | ISO 4032 M8 |
| `m8-washer` | 1 synthetic | outer diameter = 16 mm | ISO 7089 M8 |
| `2020-extrusion` | 2 synthetic | profile width = 20 mm | 20 x 20 slot-6 profile, 4.2 mm core bore |
| `nema17-plate` | 1 synthetic | hole spacing = 31 mm | NEMA ICS 16 frame 17 |
| `shelf-pin` | 2 synthetic | pin diameter = 5 mm | 32 mm cabinet system, 5 mm pin |

Freely licensed photos of a known-size nut, washer, extrusion, motor plate or
shelf pin could not be found on Wikimedia Commons, so those five are
**synthetic**: rendered by `make_photos.py` from the CAD in `synthetic/`, with
perspective, a soft shadow and a textured surface. They are marked
`"photo_source": "synthetic"` in each `objects/<id>/truth.json`. Real photo
credits are in `../NOTICE`.

## Scoring

`score.py` compares each finished run with `truth.json`:

- **Feature found and dimensional error.** For each truth feature, the first
  parameter in the final `part.py` whose name matches one of the feature's
  patterns, tried in order, is compared with the truth. Parameters that size a
  chamfer, fillet, clearance, gap or overlap are skipped: they are never the
  feature itself. A value inside the feature's `band_mm`
  counts as exact (an M3 hole at 3.0 mm nominal or 3.4 mm clearance are both
  right). No matching parameter means the feature was not found.
- **Bounding box error.** The final mesh's extents, sorted, against the truth's.
  This catches a wrong scale whatever the parameters are called. Clearances move
  it by a few tenths of a millimetre.
- **Printable**: every printability check passes or only warns.

## Running it

```bash
python eval/run.py                    # offline: replays eval/fixtures, no key, no spend
python eval/run.py --live --jobs 4    # calls Grok, 4 parts at a time; records answers in eval/recordings/
python eval/run.py --live --only 608-bearing --max-usd 1
python eval/run.py --live --resume <timestamp> --only din-rail --max-usd 1
python eval/run.py --fixtures eval/recordings/<timestamp>   # score a live run again, free
```

In a fresh clone, keep your own ledger and recordings out of the tree:

```bash
python eval/run.py --live --jobs 8 --max-usd 6 \
    --spend-file ~/ptp-spend.json --project-cap 10 --recordings /tmp/ptp-recordings
```

`--spend-file` is the ledger a live run checks against `--project-cap` (default
$10) and adds its cost to; it defaults to `eval/spend.json`, which is the
maintainers' ledger and already holds $9.30, so without it a clone could spend
only the $0.70 left. `--recordings` is where answers are recorded (default
`eval/recordings/`). Live runs still write `results-live.md` and `.json` in
`eval/`, over the committed ones; restore them with `git checkout eval/results-live.*`
unless you mean to publish your run with its recordings.

Offline runs write `results-offline.md`, live runs `results-live.md`, and
replays of live recordings `results-replay.md`, each with a `.json` twin. A
replayed live run reports the time Grok took when it was recorded.

Live runs add their cost to the ledger (`spend.json`, or `--spend-file`) and
refuse to start once its total reaches `--project-cap` ($10 by default). A run's
`--max-usd` is split evenly between its parts, and each part stops before a call
once its share is spent.

Live calls are slow: at high reasoning effort Grok often thinks for 5-20 minutes
per step, so a part takes tens of minutes and `--jobs` runs several at once. A
call gets 30 minutes. If a high-effort call runs out of time, it is tried once
more at medium effort. A call cut off by the deadline may still be billed, so it
is counted at an upper bound (30 minutes of output at 50 tokens/s). `--resume`
goes on with an earlier live run: steps it already recorded are replayed, at no
new cost, and only the missing ones call Grok.

## About the offline fixtures

The answers in `fixtures/` are **not Grok output**. They were written by hand
before an xAI API key was available, standing in for the model: a spec read from each photo and the given measurement, a build123d
body, and a review written after comparing the round-1 renders with the photos.
Each file says `"origin": "authored"`.

The same person also built the synthetic objects and knows the standards, so the
offline numbers in `results-offline.md` say little about how well Grok reads
photos. What they do show is that the whole pipeline runs end to end on every
object: photos, spec, sandboxed build, renders, review, printability, report and
scoring. The one informative miss is `6304-bearing`, where a width that cannot
be seen was taken from the standard and is 2 mm off.

The numbers that matter come from `python eval/run.py --live`:

| Recording | What it is | Scores |
| --- | --- | --- |
| `recordings/20261221-060854/` | all eight, every answer fresh | `results-live.md`; replayed through the final code in `results-replay.md` |
| `recordings/20261221-071421/` | shelf pin and extrusion again, after the fixes that run led to | `results-live-rerun.md` |
| `recordings/20261219-092948/` | the first live run of all eight | `docs/BUILD-NOTES.md` |
| `recordings/20261219-fixes/` | four of those again, with reused reads | `docs/BUILD-NOTES.md` |

A live or replayed run overwrites `results-live.*` or `results-replay.*`.

A recording replays only under the pipeline that made it. Since commit 6a3f3c5
each round's printability failures go back to Grok as mismatches, so three
parts of `20261219-092948` (2020-extrusion, 608-bearing, shelf-pin) now ask for
a `revise` step that was never recorded, and a replay at `main` fails them with
"no recorded answer for step 'revise-1'". To reproduce the published table,
replay from the commit the recording was scored at:

```bash
git worktree add /tmp/ptp-b4a8732 b4a8732
cd /tmp/ptp-b4a8732
PYTHONPATH=src python eval/run.py --fixtures eval/recordings/20261219-092948 --jobs 4
```

Costs in the offline table are estimates: image tokens from xAI's last
published rule (448 px tiles, 256 tokens each), text at about 4 characters per
token, and an assumed number of reasoning tokens per step
(`ASSUMED_REASONING_TOKENS` in `grok.py`). Live runs use the cost the API
reports.
