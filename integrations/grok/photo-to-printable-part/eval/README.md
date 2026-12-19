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
  patterns is compared with the truth. A value inside the feature's `band_mm`
  counts as exact (an M3 hole at 3.0 mm nominal or 3.4 mm clearance are both
  right). No matching parameter means the feature was not found.
- **Bounding box error.** The final mesh's extents, sorted, against the truth's.
  This catches a wrong scale whatever the parameters are called. Clearances move
  it by a few tenths of a millimetre.
- **Printable**: every printability check passes or only warns.

## Running it

```bash
python eval/run.py                    # offline: replays eval/fixtures, no key, no spend
python eval/run.py --live             # calls Grok; records answers in eval/recordings/
python eval/run.py --live --only 608-bearing --max-usd 1
```

Live runs add their cost to `spend.json` and refuse to start once the project's
$10 total is used.

## About the offline fixtures

There was no xAI API key when this example was built, so the answers in
`fixtures/` are **not Grok output**. They were written by hand, standing in for
the model: a spec read from each photo and the given measurement, a build123d
body, and a review written after comparing the round-1 renders with the photos.
Each file says `"origin": "authored"`.

The same person also built the synthetic objects and knows the standards, so the
offline numbers in `results-offline.md` say little about how well Grok reads
photos. What they do show is that the whole pipeline runs end to end on every
object: photos, spec, sandboxed build, renders, review, printability, report and
scoring. The one informative miss is `6304-bearing`, where a width that cannot
be seen was taken from the standard and is 2 mm off.

The numbers that matter come from `python eval/run.py --live`, which writes
`results-live.md`. Its recordings can be replayed later with
`python eval/run.py --fixtures eval/recordings/<timestamp>`.

Costs in the offline table are estimates: image tokens from xAI's last
published rule (448 px tiles, 256 tokens each), text at about 4 characters per
token, and an assumed number of reasoning tokens per step
(`ASSUMED_REASONING_TOKENS` in `grok.py`). Live runs use the cost the API
reports.
