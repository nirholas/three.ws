# Live bot run

`scripts/live-bot-run.mjs` tests the three bot templates against the deployed studio without Grok Bot. See [docs/BUILD-NOTES.md](../../docs/BUILD-NOTES.md), "Live run of the bot templates", for what it does, what it simulates and the results.

- `results/`: the latest run, one transcript per starter (`<bot>-<n>.json`) plus `summary.md` and `summary.json`. Upload signatures are redacted.
- `fixtures/lamp-sketch.png`: the desk-lamp sketch, drawn for this test (Apache-2.0, like the repo).

The other fixtures are fetched when the run starts and cached in `.cache/`, which git ignores:

| Attachment | Source | License |
|---|---|---|
| `mug-front.jpg` | Wikimedia Commons, "Coffee Mug (Unsplash).jpg" | CC0 |
| `sneaker-side.png`, `sneaker-top.png` | Wikimedia Commons, "Oca-low-washed-black-contrast-thread-canvas-sneaker" (side and top views) | CC BY-SA 4.0 |
| model links | KhronosGroup/glTF-Sample-Assets: WaterBottle, Lantern, BoomBox | CC0 |

Keys are read from the environment (`XAI_API_KEY`, `THREEWS_API_KEY`), loaded from files, never passed on the command line. The run stops starting model calls once it has spent `--budget` dollars (default 4.5). Each transcript lists every model call with the cost xAI reported.

Without a three.ws key, `--anonymous` runs the same starters against the studio's public tool list; every tool call then answers `sign_in_required`, so a pass means only that Grok picked the right first tool with valid arguments and said the app is not signed in. Write those runs somewhere else with `--out` so they don't replace `results/`.
