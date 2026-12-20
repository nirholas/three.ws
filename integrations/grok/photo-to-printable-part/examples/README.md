# Examples: three live runs on real photos

Three parts run live with `grok-4.7` on 2026-12-20, each from real photos of a
real part (CC0, from Wikimedia Commons; see [NOTICE](../NOTICE)) and one size the
photographer published. The parts aren't broken, and none of them has been printed
yet. Each folder has the photo, every answer Grok gave (`recording/`), and the
final `part.py`, `part.stl` and `part.3mf`. Replay any of them with no key and
no cost; you get the same part, and `report.html` with every round:

```bash
photo-to-part examples/knob/photo-1.jpg --known "outer diameter of the dial skirt = 23 mm" \
  --material PLA --name knob --replay examples/knob/recording

photo-to-part examples/white-bracket/photo-1.jpg --known "length of each arm = 130 mm" \
  --material PETG --name white-bracket --replay examples/white-bracket/recording

photo-to-part examples/gray-bracket/photo-1.jpg examples/gray-bracket/photo-2.jpg \
  --known "width of the steel strip = 20 mm" --material PETG --name gray-bracket \
  --replay examples/gray-bracket/recording
```

| Part | Known size | Rounds (kept) | What the reviews caught | Printable | Cost | Grok time |
| --- | --- | --- | --- | --- | --- | --- |
| [knob](knob) | skirt 23 mm | 3 (3) | Round 1: dial numbers ran the wrong way round the skirt, knurl and ticks too coarse, and the part failed two print checks (one open edge, walls of 0.28 mm). Round 2: matched the photo better but still failed both print checks. Round 3: printable, with a flat-rim top and 0.9 mm ribs. | yes | $1.39 | 68 min |
| [white-bracket](white-bracket) | arms 130 mm | 2 (2) | Round 1: each arm has four screw holes, not three, and the arms are about 20 mm wide, not 15. Round 2: no mismatches. | yes | $0.61 | 26 min |
| [gray-bracket](gray-bracket) | strip 20 mm | 1 (1) | Nothing; round 1 matched both photos. | yes | $0.77 | 30 min |

Cost is what the API reported. Grok time is the sum of its calls; the runs went
in parallel.

What isn't right yet:

- The knob's dial numerals are blocky seven-segment stand-ins, not real digits;
  its last review says so, as a medium mismatch that would need new glyph code.
- Sizes the photos can't show are assumed and marked as such in `part.py`: the
  knob's shaft bore (6 mm) and its depth, and the brackets' hole and countersink
  sizes. Measure those before printing something that has to fit, then
  `photo-to-part rebuild part.py --set NAME=MM`.
- The gray bracket's first read was refused by the pipeline because it rejected
  negative coordinates (`brace_shelf_y = -20`). That check is fixed, and the run
  went on with `--record DIR --resume`, reusing the paid read; the $0.77 counts
  the read once.
