# Design: an open pack of simulation-ready props made by Forge

**Status:** built and running on 2026-12-08: 21 validated assets in the pack, the build paused at 21 of the 25 this phase targets when the machine's `gcloud` credentials expired; the push, the deploy and the Hugging Face upload are owner-gated. Commits 95845f6acd (object list, rules, provisioner), fd257bb9c3 (builder), 03512c3b87 (public index), 6f6ee19d97 (resume, CC0 license, assemble), ff4a7316d8 (`/simready/props`), 4a6c55f1a1 (changelog, STRUCTURE.md), de7b32a8e1, df8e37d854, 4b233773ec and afe4f85f25 (fixes found while building), 3e01510fd2 (feature doc with the numbers). Feature doc: [docs/simready-prop-pack.md](../../simready-prop-pack.md). Work order: [879](../../../prompts/awaiting-owner/879-nvidia-29-open-simready-prop-dataset.md). Written 2026-11-26 as a plan; part of the [NVIDIA build plan](README.md).

## Where it stands, and what the design got wrong (2026-12-08)

- **Phases 1 to 6 are done; phase 7 is the builder running on.** The license decision, the 319-object list, the resumable builder, the quality gate, the `/simready/props` page and the assemble script are committed and tested (`tests/simready-props.test.js`, 52 tests). Measured on 2026-12-08: 21 included and 6 excluded (77.8% pass), 45 attempts on decided objects, a median 146 s of L4 time and 302 s end to end per attempt, $0.143 of GPU time per included asset ($3.00 in all), every included asset at zero validator errors, judge scores 65 to 88; at the 150-attempt daily cap the remaining 292 objects finish on 2026-12-12. Feature doc with every number: [docs/simready-prop-pack.md](../../simready-prop-pack.md#build-numbers).
- **The working image rung is not FLUX.** Forge labels the keyless rung `pollinations/flux`, but Pollinations Classic serves DreamShaper 8 LCM there. The license section quotes that model's OpenRAIL-M terms, which allow open release of outputs. The mislabel sits in a protected rung, so it is reported to the owner and not changed.
- **Things people wear came back as people.** Asked plainly for a backpack or headphones, the reference image drew a wearer and TRELLIS rebuilt the wearer. Eight classes now get ", shown alone as a standalone object" appended, and the text sent is published per asset as `generation_prompt`. With it the t-shirt and the helmet were built on their own at the first charged attempt; the baseball cap still came back as a face twice and was excluded.
- **Pinning the lane is not enough.** When the shared image rung answers "briefly busy upstream", an explicit `trellis_selfhost` text request is degraded to hosted NIM text-to-3D and answers at once with `backend: "nvidia"`. The license gate drops those outputs, they no longer count against the object, and the builder sets the object aside for the run instead of stalling on it (the keyboard was rerouted four times and built at the fifth; 13 of 54 attempts were dropped by the license gate, two of them for a hosted NIM FLUX reference image). Forge's result cache is skipped with `force_regenerate`, so the pack never takes another account's cached generation.
- **The quality judge is Forge's own.** The design named no model; the builder reuses Forge's quality gate and vision brand check, which answered with `nvidia/nemotron-3.5-bolt-e4b` during the build.
- **A stop could strand the final attempt.** An attempt interrupted at the cap was left pending forever; the resume rule now finishes it. Found and fixed test-first during the first runs.
- **The machine's credentials are part of the pipeline.** The builder stores each asset and reads its two worker keys through `gcloud`; when the login expired at 10:52 UTC the run could only stop. After `gcloud auth login`, `node scripts/simready-props/build.mjs --included 30` resumes from the manifest.

## What it is

A free, clearly licensed collection of a few hundred everyday 3D objects made by
Forge, each one ready to drop into a simulator: OpenUSD with collision shapes,
mass, labels and a validation report. It is browsable on our site and packaged
so the owner can publish it on Hugging Face with one command.

## Why build it

- Robotics and synthetic-data teams need many varied everyday objects with
  physics and labels, and there are never enough.
- NVIDIA publishes its own SimReady library as an open dataset (2,575 props, CC
  BY 4.0), which we already ingest ([simready-assets.md](../../simready-assets.md)).
  The startups it named beside its 2026 Omniverse releases make assets like
  these ([research, physical AI](../../nvidia-showcase-research.md#physical-ai-and-simulation-ready-assets)).
- A published pack is something those developers can use and link to, and it
  shows the pipeline working at scale and not on one cherry-picked model.

## What exists today

| Piece | Where | What it does |
|---|---|---|
| Generation | [api/forge.js](../../../api/forge.js), [api/forge-batch.js](../../../api/forge-batch.js) | Text to a 3D model, one job or a group |
| OpenUSD export | [workers/usd-export/](../../../workers/usd-export/README.md) | Collision, mass, labels, validators and `report.json` |
| NVIDIA's library, ingested | [scripts/ingest-simready.py](../../../scripts/ingest-simready.py) | The reverse direction: their USD assets into our catalog. Its layout is the one robotics users already know. |
| The pack recipe | [docs/cookbook/parallel-asset-pack.md](../../cookbook/parallel-asset-pack.md) | How a developer builds a pack by hand |

## Design

```
object list (300 or more: name, prompt, real size in meters, class)
    |
builder script  -- platform's own account, one job at a time, only while no visitor is waiting
    |              resumable, daily cap, retry once with a new seed
    |-- Forge -> GLB
    |-- export worker (called as it is today) -> USD package + report
    |-- quality gate: validators clean, plausible mass, quality judge on the preview
    |
bucket + manifest
    |
    |-- /simready/props on our site: grid, search, class filter, 3D preview, downloads
    \-- assemble script -> dataset layout + dataset card -> ONE upload command (owner runs it)
```

- **Licensing is decided first, in writing.** The pack's license is the most
  permissive one that every component whose output ends up in an asset allows
  (the reference image source, the 3D model, the texture step). Each clause is
  quoted. A component that forbids open release of its outputs is routed around.
- **Only our own generations.** Every asset is made by the platform's own
  account for this purpose. A visitor's creation is never included.
- **Sizes are sourced.** Each object's real-world size comes from a cited public
  source or a stated typical range, because mass and collision depend on it.
- **The builder is polite.** The working reference-image rung serves the whole
  site at about 1 image per 45 seconds. The builder submits only while no
  interactive job is waiting, enforced by a tested check, and stops at a daily
  cap. A visitor always goes first.
- **The dataset card is honest** about how the assets were made, on what
  hardware, and their limits: generated geometry, approximate mass, convex
  collision.
- **Better with build [875](875-physics-checked-simready.md).** If the physics
  check exists when the builder runs, each asset also carries a drop-test
  result. The pack does not wait for it.

## Phases

| Phase | Exit condition |
|---|---|
| 1. License | Clauses quoted for every component; the pack's license follows from them |
| 2. Object list | 300 or more entries with sourced sizes; a schema test |
| 3. Builder | Runs for real; survives a stop and restart; the yield-to-visitors check has a passing test |
| 4. First assets | 25 or more validated assets in the bucket with reports |
| 5. Site page | `/simready/props` shows the real pack with designed loading, empty and error states |
| 6. Dataset package | The assemble script produces the layout and the card locally; the upload command is documented and not run |
| 7. The rest | The builder finishes the list over the following days, unattended |

## The numbers it leaves behind

Validated assets in the pack, pass rate by object class, exclusion reasons as
counts, and time and GPU cost per asset.

## Cost

No new service. Each asset costs one Forge job and one CPU export. The builder
takes only spare capacity, so the price is elapsed days, not money.

## Risks and fallbacks

| Risk | What we do |
|---|---|
| A component's license forbids open release of outputs | Exclude assets made with it and switch the builder to a route without it |
| Generation is slow because visitors are active | Expected. The builder is resumable and reports the date the list would finish. |
| Some classes fail validation often | They are excluded with the reason counted. Validators are never loosened. |
| A generated object resembles a real product | The object list uses generic everyday objects with no brands, and the quality gate rejects text or logos on the preview |

## Owner steps

Push and deploy for the site page. Create the Hugging Face dataset and run the
one upload command when you are happy with the pack. Publishing is always the
owner's step.

## What we can say, and when

Once published: "a free pack of validated simulation-ready props, each with its
report, generated from text on our own NVIDIA GPUs". Wording stays technical,
with no claim beyond membership of the NVIDIA Inception program.
