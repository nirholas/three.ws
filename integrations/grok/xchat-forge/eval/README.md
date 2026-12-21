# Style eval

`eval/run_eval.py` runs licensed subjects through the real pipeline and writes a report with
thumbnails (`eval/out/<run>/report.md`, plus stills, strips, a contact sheet and `results.json`).

## Subjects

14 Wikimedia Commons files (`subjects.json`): 4 pets, 3 cars, 5 objects, 2 kids' drawings. Each
is CC0 or public domain, re-checked through the Commons API when `fetch_subjects.py` downloads
it (`subjects/MANIFEST.json` records the license and source page). There are no photos of
people; people are tested only with synthetic stand-ins in the test suite.

```
python eval/fetch_subjects.py
```

## Modes

| Mode | Needs | What it grades |
|---|---|---|
| `local` | an image-to-3D backend (the TripoSR worker) | photo -> 3D -> turntable -> STL, with automatic checks; no styles, because Grok Imagine applies them |
| `live` | `XAI_API_KEY` (spend capped by `--budget`, default $15) | every subject x every style: Imagine reference -> 3D -> render, graded by Grok vision for identity and style (1-5) plus the automatic checks |

```
LOCAL3D_TOKEN=... python eval/run_eval.py --mode local --backend-url http://127.0.0.1:8090
XAI_API_KEY=... python eval/run_eval.py --mode live --budget 15 --backend-url http://127.0.0.1:8090
python eval/run_eval.py --rescore <run>   # re-run the automatic checks from a run's saved files
```

To test a change that comes after the Imagine step (the worker, the renderer, the checks), add
`--references <earlier run>`: rows start from that run's saved reference images, so a row costs only its
grade (about $0.005 instead of $0.075). Don't use it for a change to `forge_bot/styles.py`, which changes
the reference images themselves.

A row passes when all of these hold:

- `mesh_ok`: at least 2,000 faces, and the largest part holds at least 80% of them;
- `loop_ok`: the jump from the last frame back to the first is no bigger than 1.5x the mean of
  the 3 frame-to-frame steps on each side of it (a seamless loop). The whole-spin median is not
  used: the spin starts on the model's front, which changes more per frame than its sides;
- `print_ok`: the STL is one watertight solid;
- `framing_ok`: the model fills 5-80% of the still;
- live mode only: identity >= 3 and style >= 3.

Look at the pictures too, not just the grades. The grader sees the photo and one still, and it is
generous about style: on 2026-12-21 it gave a brown, furry dog on a marble plinth 5/5 as a statue.

The spec's bar is a pass rate of at least 80% for every style. Results are in `docs/BUILD-NOTES.md`.
