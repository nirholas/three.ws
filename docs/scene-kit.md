# Scene kit: a matched set of 3D objects from one idea

Type one scene ("a medieval blacksmith workshop") and get 4 to 12 objects that
belong in it, in one shared style and at real sizes. You edit the list before
anything is generated, watch each object arrive, and take the set away as GLBs,
a zip, one OpenUSD stage and a Blender script that lays them out.

Page: [/forge/kit](https://three.ws/forge/kit), linked from the
[Forge](./forge.md) header ("Scene kit from one idea"). Status: built and
verified on the dev server, not yet deployed.

## How it works

```
"a medieval blacksmith workshop"
    |
POST /api/scene-kit?action=propose
    |  NemoGuard moderates the idea (the chat guardrail path)
    |  Nemotron on NVIDIA NIM brainstorms, strict JSON, validated
    |  one retry with the validation error in the prompt
    v
4 to 12 proposals: name, prompt, size in meters, one shared style line
    |
you edit, remove or add objects, then start
    |
POST /api/forge-batch  { items, kit }        a batch of kind "kit"
    |  one object at a time, each an ordinary Forge job
    |  yields the reference-image rung to every waiting visitor
    v
GET /api/scene-kit?batch=<id>&deliver=zip | blender | usd
```

1. **Brainstorm.** [api/scene-kit.js](../api/scene-kit.js) moderates the idea
   with the same NemoGuard classifier chat uses, then asks
   `nvidia/nemotron-3.5-lightning-30b-a3b` on NVIDIA NIM (through
   [api/_lib/llm.js](../api/_lib/llm.js) with `preferNvidia`) for strict JSON.
   The prompt asks for standalone physical objects only (no rooms, floors,
   skies or effects). [api/_lib/scene-kit.js](../api/_lib/scene-kit.js)
   validates every field against a strict schema (lengths, sizes from 0.02 m to
   30 m), drops any object whose name or prompt repeats an earlier one (ignoring
   case and punctuation), refuses the reply when fewer than 4 distinct objects
   survive, and trims it to the count asked for. A rung whose reply fails
   validation is skipped like an unreachable one; when every rung fails, the
   chain is asked once more with the validation error in the prompt. If NIM
   is down or refuses, the platform's normal LLM fallback chain answers and the
   page says which model did. It never invents objects: after two failed rounds
   the visitor gets an error that asks them to try again or reword the idea.
2. **Edit.** The page shows each proposal as an editable card: name, prompt,
   size and the shared style line. Remove any, add your own (up to 12), and see
   an honest time estimate update as the list changes.
3. **Build.** Starting the kit creates a batch of kind `kit` on
   [/api/forge-batch](../api/forge-batch.js). Each object's Forge prompt is its
   own description plus the shared style (`kitPrompt` in
   [src/scene-kit/kit-rules.js](../src/scene-kit/kit-rules.js), shared by the page
   and the server). Every object is an ordinary text-to-3D job on
   [/api/forge](../api/forge.js), so every lane rule, quality gate, cache and
   charge applies unchanged. The kit adds a caller, not a lane.
4. **Deliver.** Downloads open as soon as the first object is ready.

## The fairness gate

The reference-image rung of the free text-to-3D lane serves about one image per
45 seconds for the whole site. A kit must never make someone waiting for a
single model wait longer. Two checks enforce that on the server:

- **Before each object** the batch runner reads the reference line
  (`lineSnapshot` in [api/_lib/forge-line.js](../api/_lib/forge-line.js)). If
  anyone is in line, or a provider's stated wait has not passed, the object
  stays in `waiting` and the page shows "Yielding to visitors". A yield is not
  a refusal and never counts against the kit.
- **At submit** the object goes to `/api/forge` with
  `x-forge-background: kit`. That header marks the job as background work: it
  never takes a place in the line, it yields the rung to anyone who arrives
  first, and when the rung is throttled it records the wait so the next
  interactive visitor is told the truth. The header can only make its sender
  wait longer, so it needs no token.
  Each object's submit also carries its own `Idempotency-Key`, kept across a
  timed-out or refused submit, so an object resent after a lost response
  collects the job it already started instead of starting a second. Retrying
  an object whose job ran and failed drops the key and starts a fresh job.

`tests/scene-kit-fairness.test.js` proves the order: an interactive request
that arrives mid-kit is served before the kit's next object, and the kit's
object goes through only once the line is empty.

**Caps.** 12 objects per kit and one running kit per account (a second start
answers `409 batch_in_progress` and the page opens the running kit). Objects run
one at a time (`MAX_ACTIVE = 1`).

**Resume and cancel.** Kit state lives on the server, keyed to the account
(`GET /api/forge-batch?latest=1&kind=kit`), so a reload or a second device
picks the kit up where it is. Cancel stops every object that has not started;
cancel on one tile stops that object alone. A failed object can be retried.

**The time estimate.** `GET /api/scene-kit?estimate=<n>` answers
`n x max(median Forge job, image spacing) + the wait already ahead`. The median
job is read from the last day of finished text-to-3D jobs in `forge_creations`;
the image spacing is the line's measured rate when it has one, otherwise the
published 45 seconds. The page states the basis of both numbers, and while the
kit runs it shows the time left at the current pace.

## Delivery

| Download | What it holds |
|---|---|
| Each GLB | The object's own model, linked from its tile, plus "Open in Forge" for the full viewer |
| Zip of GLBs | `models/<slug>.glb` for every finished object, `manifest.json` (idea, style, names, prompts, sizes, layout positions, and every object that failed with its reason), `import_kit.py` and a README |
| Blender script | `import_kit.py` alone. Run it from Blender's Scripting tab: it imports each GLB from `models/` next to it, or downloads it from its URL when the file is missing, scales it to its size hint and places it on the same layout as the stage |
| OpenUSD stage | One OpenUSD export per object on [workers/usd-export](../workers/usd-export/README.md), started exactly as `/api/forge/export-usd` starts it (no change to the worker). When all are done, one zip holds `scene.usda` (Z up, meters) that references every `objects/<slug>/asset.usd` on a ground plane at its size hint, each object's package, and each object's validator report |

Objects that failed are named in the page, in `manifest.json`, in the zip's
README and as comments in the stage and the script. Nothing goes silently
missing.

## API

| Call | Answer |
|---|---|
| `POST /api/scene-kit?action=propose` `{ idea, count }` | `{ idea, style, objects: [{ name, prompt, size_m, forge_prompt }], dropped, provider, model, nvidia, moderation, limits, estimate }` |
| `GET /api/scene-kit?estimate=<n>` | `{ seconds, per_object_seconds, wait_ahead_seconds, image_interval_seconds, job_seconds, people_waiting, basis }` |
| `POST /api/forge-batch` `{ items: [{ prompt }], kit: { idea, style, objects: [{ name, size_m }] } }` | The batch view, kind `kit` |
| `GET /api/forge-batch?batch=<id>` | The batch view. A poll also advances the queue |
| `GET /api/forge-batch?latest=1&kind=kit` | The account's latest kit, or `{ batch_id: null }` |
| `POST /api/forge-batch?batch=<id>&action=cancel[&item=<i>]` | Cancels the kit or one object |
| `POST /api/forge-batch?batch=<id>&action=retry&item=<i>` | Retries a failed object |
| `GET /api/scene-kit?batch=<id>&deliver=zip` | The zip |
| `GET /api/scene-kit?batch=<id>&deliver=blender` | `import_kit.py` |
| `GET /api/scene-kit?batch=<id>&deliver=usd` | Starts or reads the per-object exports: `{ status, ready, objects: [{ name, slug, status, stage, progress, error }] }` |
| `GET /api/scene-kit?batch=<id>&deliver=usd&download=1` | The OpenUSD stage zip, once every export has finished |

Proposing needs no account. Starting a kit needs a signed-in account, since the
kit is stored against it (`401` otherwise, and the page shows a sign-in link
that returns to the kit).

## Compared with NVIDIA's 3D Object Generation Blueprint

NVIDIA's [3D Object Generation Blueprint](https://build.nvidia.com/nvidia/object-generation-3d)
([source](https://github.com/NVIDIA-AI-Blueprints/3d-object-generation),
published 2025-09-03) follows the same shape: an LLM brainstorms objects from
one scene idea, an image model draws previews, Microsoft TRELLIS turns each
into 3D, and the set goes to Blender. It runs locally: it needs an RTX GPU with
16 GB or more of VRAM, 48 GB of RAM, WSL, TensorRT and ComfyUI, and in return
everything stays on your own machine and runs as fast as your GPU allows. The
scene kit is hosted: it runs in a browser tab on a phone or a laptop with no
GPU, the models are made on our own NVIDIA GPUs, and the output adds an OpenUSD
stage. The trade-off is time: a hosted free lane is shared, so objects queue
behind other visitors and a 4-object kit takes minutes, not seconds. The
blueprint brainstorms up to 20 objects; a kit is capped at 12. three.ws is not
affiliated with or endorsed by NVIDIA for this feature.

## Measured on the dev server (2026-12-08)

One real 4-object kit, "A medieval blacksmith workshop", through `/forge/kit`
on the dev server against the production APIs:

| Step | Measured |
|---|---|
| Proposal | 4,259 ms from `nvidia/nemotron-3.5-lightning-30b-a3b` on NVIDIA NIM: an anvil block (0.8 m), tongs (0.5 m), bellows (1.1 m) and a horseshoe rack (0.6 m) |
| Estimate shown before start | About 11 min (643 s: 161 s per object from the last 31 finished jobs, 45 s image spacing) |
| Objects | 180 s, 157 s, 416 s and at most 433 s; 1 attempt each, 0 yields, 0 failures |
| Whole kit | At most 1,186 s (19.8 min), about 1.8 times the estimate, because two objects ran far over the day's median job |
| Resume | A reload mid-kit, and a second browser signed in fresh, both reopened the running kit |
| Zip | 4 GLBs (5.6 to 10.4 MB), `manifest.json` with nothing missing, `import_kit.py`, README |
| Blender 4.2 (headless) | `import_kit.py` imported 4 of 4 objects, from the zip and by URL; each object's longest side equals its size hint, it stands on the ground and sits at its manifest position |
| OpenUSD stage | `scene.usda` opens (Z up, meters, default prim `/Kit`), 0 unresolved layers; OpenUSD's validators (30) report 0 errors; each object's own report: `usdchecker` 0 errors, 0 warnings, NVIDIA Asset Validator 0 errors with 1 to 2 warnings; the 4 exports took 26 to 131 s |
| Phone (375 px) | No horizontal overflow |

The estimate is a median, so a slow object makes it read low. While the kit
runs, the time-left line counts each running object down from when it started
(`remainingSeconds` in [src/scene-kit/kit-rules.js](../src/scene-kit/kit-rules.js))
instead of holding still until the next object finishes.

## Tests

- `tests/scene-kit.test.js`: proposal validation (strict schema, sizes,
  duplicates, banned kinds), the one retry, moderation refusal, the NIM to
  fallback chain, the estimate, the layout, slugs, the stage and the Blender
  script.
- `tests/scene-kit-fairness.test.js`: the fairness gate (an interactive request
  mid-kit is served first), the 12-object cap, one running kit per account,
  resume, cancel, retry and the line pace.

## Files

| File | Role |
|---|---|
| [pages/scene-kit.html](../pages/scene-kit.html) | The page shell, `/forge/kit` |
| [src/scene-kit/main.js](../src/scene-kit/main.js), [scene-kit.css](../src/scene-kit/scene-kit.css) | The page |
| [src/scene-kit/kit-rules.js](../src/scene-kit/kit-rules.js) | Limits and the Forge prompt rule, shared by the page and the server |
| [api/scene-kit.js](../api/scene-kit.js) | Propose, estimate and delivery |
| [api/_lib/scene-kit.js](../api/_lib/scene-kit.js) | Validation, the brainstorm loop, the estimate, the layout, the stage and the Blender script |
| [api/forge-batch.js](../api/forge-batch.js) | The kit runner (kind `kit`) |
| [api/_lib/forge-line.js](../api/_lib/forge-line.js) | The reference line the gate reads |
