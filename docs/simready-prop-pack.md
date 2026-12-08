# Open simulation-ready prop pack

A free pack of everyday 3D props generated from text by three.ws Forge and exported as OpenUSD that a rigid-body
simulator loads unedited: real-world scale, convex collision, mass and inertia, a physics material, semantic class
labels, and the validator report for every asset. Released under **CC0 1.0**.

- Browse it: [three.ws/simready/props](https://three.ws/simready/props) (search, class filter, 3D preview, downloads).
- Machine-readable: the public index at
  `https://storage.googleapis.com/three-ws-avatar-reconstructions/simready-props/index.json` (included assets and the
  run's numbers) and the full build manifest beside it (`manifest.json`, every attempt with its outcome).
- Source: [scripts/simready-props/](../scripts/simready-props/) (builder, assembler, account provisioner),
  [data/simready-props/objects.json](../data/simready-props/objects.json) (the object list),
  [tests/simready-props.test.js](../tests/simready-props.test.js) (every rule the builder applies, the dataset card, the
  page wiring), [pages/simready/props.html](../pages/simready/props.html) and
  [src/simready-props-page.js](../src/simready-props-page.js) (the page).

This is the reverse of [simready-assets.md](simready-assets.md), which brings NVIDIA's open SimReady library into
three.ws. This pack goes the other way: assets three.ws makes, published for the same robotics and synthetic-data users.

## How an asset is made

```
data/simready-props/objects.json   319 objects: prompt, class, real longest dimension with its source
        |
scripts/simready-props/build.mjs   one object at a time, under the pack's own account
        |-- yield     GET /api/forge?line=1: start only while nobody waits on the image rung
        |-- generate  POST /api/forge, backend trellis_selfhost, per-attempt seed
        |-- license   keep only the open-release chain (licenseVerdict)
        |-- export    workers/usd-export as it is: real scale, CoACD hulls, UsdPhysics, UsdSemantics
        |-- validate  usdchecker + NVIDIA Asset Validator on USD and USDZ: zero errors, plausible mass
        |-- preview   POST /api/render/glb, 768 px
        |-- judge     Forge quality judge on the preview + brand, logo and text check
        |-- store     gs://three-ws-avatar-reconstructions/simready-props/<id>/
        \-- publish   manifest.json + index.json beside the assets
                |
                |-- /simready/props reads index.json live
                \-- scripts/simready-props/assemble.mjs -> the dataset layout -> one upload command (owner)
```

1. **Object list.** 319 generic everyday objects in 38 classes the exporter knows (furniture, containers,
   kitchenware, tools, devices, toys, sports balls, food, plants and more). No brand or product names. Each object has
   a Forge prompt, a class label and a real-world longest dimension. Where a published standard fixes the size (sports
   balls, masonry units and similar) the entry cites it (`size_basis: "standard"` with `size_source`); otherwise it
   states a typical range (`size_range_m`) and says so (`size_basis: "typical_range"`). The schema test in
   `tests/simready-props.test.js` holds every entry to that.
2. **Generation.** `POST /api/forge` under the pack's own account, pinned to the self-hosted TRELLIS lane, with a seed
   derived from the object id and the attempt number, and `force_regenerate: true` so Forge's result cache is never
   read: a cached result can be another account's public generation of the same prompt, and the pack holds only
   generations it ran itself (`forgeSubmitBody` in `lib.mjs`). When Forge still serves a job on a lane outside the
   open-release chain, the license gate drops the output and the attempt does not count against the object. This
   happens when the shared image rung is busy: the production log shows the reference-image step answering "Image
   generation is briefly busy upstream", and Forge then degrades the text prompt to hosted NVIDIA NIM text-to-3D,
   which answers at once with `backend: "nvidia"` and no preview image. It is one request meeting a busy rung, not
   the lane down (the keyboard was rerouted four times, then built on the self-host lane at the fifth attempt), so
   the builder sets that object aside for the rest of the run and moves to the next one; a second reroute in a row waits 5 minutes for the lane, and three in a row stop the run
   (`rerouteDecision` in `lib.mjs`). The next run offers set-aside objects again. The reference image comes from the
   keyless image rung
   ([api/_mcp3d/text-to-image.js](../api/_mcp3d/text-to-image.js)).
   Things people wear or carry (the bag, shoe, hat, helmet, glasses, jewelry, garment and headphones classes) are
   sent with ", shown alone as a standalone object" appended (`generationPrompt` in `lib.mjs`): asked for plainly, the
   reference image drew a wearer and TRELLIS rebuilt the wearer, which is how the first backpack and headphones were
   lost. The judge still scores against the plain prompt, and the text sent is published as `generation_prompt`.
3. **Export.** [workers/usd-export](../workers/usd-export/README.md), called exactly as Forge calls it: the mesh is
   scaled so its longest side equals the object's real size, decomposed into convex hulls with CoACD, given a
   UsdPhysics rigid body, collision, mass (class density times mesh volume), inertia and a physics material, and
   labeled with the `UsdSemantics` labels schema. Stage units are meters, Z up.
4. **Validation.** OpenUSD 0.26.8 `UsdValidation` (the engine behind `usdchecker`, 28 validators) and the NVIDIA Asset
   Validator 1.18.0 (40 rules) run on both the USD package and the USDZ. An asset is kept only with zero errors on
   both. The validators are never loosened; warnings stay in `report.json`.
5. **Mass.** The exporter's mass must be consistent with the size and class: collision volume 2 to 100% of the
   bounding box, implied bulk density 5 to 9000 kg/m3 (`massVerdict`).
6. **Judging.** A 768 px render of the GLB is scored by the Forge quality judge
   ([api/_lib/forge-quality-gate.js](../api/_lib/forge-quality-gate.js)) against the prompt, and a second vision
   question rejects any preview that shows a brand, a logo or readable text. A judge that cannot run is not a pass:
   the asset is held and judged again on a later run.
7. **Retry.** A failed asset is generated once more with a different seed. A second failure excludes it, and the
   reason is recorded in the manifest and counted in the index.

### Being polite to visitors

The image rung serves the whole site at about one image every 45 seconds, and a visitor always goes first. Before
every submission the builder reads `GET /api/forge?line=1` and starts only when nobody is waiting on the rung and no
provider is saturated (`lineDecision`). A place the line hands it anyway is given up the moment someone else joins
(`queuedDecision`). Both are unit-tested. The builder starts at most 150 generations per UTC day (`--daily-cap`).

### Stopping and resuming

Every stage is checkpointed into `data/simready-props/manifest.json` and the bucket copy. A stop (Ctrl-C, SIGTERM, a
reboot) resumes the in-flight Forge job on the next run instead of paying for it again, and finished items are never
regenerated. Proven twice on 2026-12-08 with the real build: a run stopped mid-generation printed
`armchair: resuming attempt 1` on restart, and a hard stop during storage-cube's final attempt printed
`storage-cube: resuming attempt 2` and finished that same job (that second case found a bug, fixed test-first:
`nextWork` used to skip an in-flight final attempt).

### Running it

```bash
node scripts/simready-props/provision.mjs              # once: creates the account, writes SIMREADY_PACK_* to .env
node scripts/simready-props/build.mjs                  # run until the list is done or the day's cap is reached
node scripts/simready-props/build.mjs --included 30    # stop once 30 assets are included
node scripts/simready-props/build.mjs --status         # print the numbers, change nothing
node scripts/simready-props/assemble.mjs               # build the dataset layout in .cache/simready-props-dataset
```

The builder needs `gcloud` signed in with read access to the `three-ws-api` service env (the exporter and judge keys
are read into memory, never written) and write access to the bucket.

## The account

Every asset is generated by the platform account **`threews-simready-props`**, created through the real `/register`
flow by `scripts/simready-props/provision.mjs`. Only this account's generations go into the pack. A visitor's creation
never does: under our [terms](https://three.ws/legal/tos) section 5, users retain ownership of what they upload and
license it to three.ws "solely to operate the Service", so republishing a visitor's model in an open pack is not
something the terms allow, and the builder never reads any other account's work.

## License decision

The pack is released under **CC0 1.0 Universal**, the most permissive choice, because no component whose output ends
up in an asset claims rights in that output. Each component, with the clause relied on:

| Component | Output in the asset | License | Clause |
|---|---|---|---|
| Reference image: Pollinations Classic API (`image.pollinations.ai`), which serves Lykon DreamShaper 8 LCM | the image TRELLIS reconstructs from (not shipped, but the geometry and texture derive from it) | CreativeML OpenRAIL-M (Hugging Face card for `Lykon/dreamshaper-8-lcm`: `license: creativeml-openrail-m`) | Section 6: "Except as set forth herein, Licensor claims no rights in the Output You generate using the Model. You are accountable for the Output you generate and its subsequent uses. No use of the output can contravene any provision as stated in the License." |
| 3D reconstruction: Microsoft TRELLIS, `TRELLIS-image-large` weights and the TRELLIS code | the mesh and the baked texture | MIT (model card `license: mit`; repository `LICENSE`) | "Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software". The license covers the software and weights; it says nothing that reaches outputs. |
| Image conditioner inside TRELLIS: DINOv2 ViT-L/14 with registers | none directly (an encoder) | Apache-2.0 (code and weights) | Section 2: "each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works". |
| Texture bake rasterizers inside the TRELLIS worker: nvdiffrast and diff-gaussian-rasterization | the baked texture is rendered with them | NVIDIA Source Code License (1-Way Commercial); Gaussian-Splatting License (Inria / MPII) | nvdiffrast section 3.3: "The Work and any derivative works thereof only may be used or intended for use non-commercially. [...] "non-commercially" means for research or evaluation purposes only and not for any direct or indirect monetary gain." Inria section 3: "The Software may be used "non-commercially", i.e., for research and/or evaluation purposes only." Both license the software and claim no rights in what it renders (quoted in `workers/model-trellis/THIRD_PARTY_NOTICES.md`). |
| OpenUSD export: three.ws exporter, CoACD 1.0.14, OpenUSD (`usd-core` 26.8) | the USD files, hulls and physics attributes | three.ws code; CoACD MIT; OpenUSD Tomorrow Open Source Technology License 1.0 | CoACD: the MIT grant above. OpenUSD's license is a modified Apache-2.0 covering the library; files it writes are ours. |
| Validators: OpenUSD `UsdValidation`, NVIDIA Asset Validator (`omniverse-asset-validator` 1.18.0) | `report.json` findings (they read the asset, they write nothing into it) | TOST-1.0; Apache-2.0 | The Apache-2.0 section 2 grant above. |
| Preview render and judge: `/api/render/glb` (our headless renderer), Forge quality judge | `preview.png` is our render; the judge's score is a metadata column | three.ws | No third-party output terms apply to the shipped files. |

**Reading the two non-commercial software licenses.** nvdiffrast and the Inria rasterizer restrict how their
*software* may be used, and neither claims ownership of, or places terms on, the images it computes. The texture an
asset carries is TRELLIS output computed with them, not a copy or derivative of their source code, so the pack's
license is not limited by them. Releasing the pack free of charge is also not "monetary gain". The commercial-use
question these licenses raise for the TRELLIS worker as a whole is an existing, documented platform matter
(`workers/model-trellis/THIRD_PARTY_NOTICES.md`), not something this pack changes. This is our reading, not legal advice.

**OpenRAIL-M section 6.** The license's use restrictions (its Attachment A: no unlawful, harmful or deceptive uses)
travel with use of the output. Releasing generic household props as CC0 does not contravene any of them, and CC0's own
legal code leaves trademark and personality rights untouched, which the brand, logo and text check already guards.

**The reference model, measured.** Our rung requests `https://image.pollinations.ai/prompt/...?model=flux` and Forge
records the image as `pollinations/flux`, but the Classic endpoint does not serve FLUX. Pollinations' own source
(`image.pollinations.ai/cloudflare-cache/src/params.ts` maps `flux`, `turbo` and `zimage` to `sana`;
`shared/registry/image.ts` lists `lykon/dreamshaper-8-lcm` with aliases `sana` and `dreamshaper` and the note
"Classic API (image.pollinations.ai) only: it calls this model as 'sana'"), and the live
`https://image.pollinations.ai/models` answers `["sana"]` (checked 2026-12-08). The license above is therefore the
DreamShaper 8 LCM one. The mislabel lives in the protected image rung, so it is reported to the owner and not changed
here (see the owner actions at the end).

**Routes excluded from the pack.** `licenseVerdict` refuses any asset made through these, so a fallback in the ladder
can never put one in:

| Route | Why |
|---|---|
| Hosted NVIDIA NIM TRELLIS (`build.nvidia.com`) | NVIDIA API Trial Terms of Service, section 1.2: access is "for limited trial purposes only and without use of the API Service or Generated Content in production"; section 1.4: credits are "for trial purposes only"; section 4.2: "you may not copy, sell, rent, sublicense, transfer or distribute or make available to others any portion of the API Service or Generated Content." |
| Hosted NIM FLUX reference images | the same trial terms. |
| Vertex AI Gemini reference images and turnaround views (any job that fused more than one view) | the Google Cloud Service Specific Terms for generative AI bar using output to build competing models and require the customer to keep its end users from doing so, which a public-domain dedication cannot promise. |
| Hugging Face routed FLUX.1 schnell (fal, WaveSpeed providers) | the providers' output terms were not reviewed; excluded rather than assumed. |

## Quality gate

An asset is in the pack only when all of these hold, and the index publishes the exclusion reasons as counts
(`stats.exclusion_reasons` for excluded assets, `stats.failed_attempts` for every failed attempt):

- zero errors from both validators on the USD package and on the USDZ;
- a plausible mass for its class and size;
- a pass from the Forge quality judge on the rendered preview;
- no brand, logo or readable text in the preview (the object list itself uses no brand or product names).

## Build numbers

Measured on 2026-12-08 from `node scripts/simready-props/build.mjs --status`, which computes them from the manifest
alone (`packStats`). The public index (`stats`) carries the same figures, updated at every checkpoint.

**Where the run stands.** 21 assets are included, validated and stored in
`gs://three-ws-avatar-reconstructions/simready-props/` (listed in the public `index.json`). That is below the 25 this
phase targets. The run stopped at 10:52 UTC because the machine's `gcloud` credentials expired ("Reauthentication
failed. cannot prompt during non-interactive execution"). Without them the builder can neither store a finished asset
nor publish the manifest, and it reads its two worker keys through `gcloud` at start-up. Once someone runs
`gcloud auth login` on the machine, `node scripts/simready-props/build.mjs --included 30` resumes from the manifest;
the basketball attempt it was on is finished first.

| Figure | Value |
|---|---|
| Objects in the list | 319 in 38 classes |
| Included | 21 |
| Excluded | 6 |
| Pass rate (included over decided) | 77.8% (21 of 27) |
| Attempts on decided objects | 45 (1.67 per object) |
| Objects still open with attempts made | 6 (sneaker, sunglasses, wristwatch, acoustic guitar, hardcover book, basketball), 9 attempts |
| Median generation time per attempt | 146 s of L4 time (submit to finished GLB) |
| Median end-to-end time per attempt | 302 s (generation, OpenUSD export, both validators, preview, judge, storage) |
| Median GPU cost per attempt | $0.0576 |
| GPU cost, decided objects | $3.00 in total, $0.143 per included asset |
| GPU cost, every attempt so far | $3.42, plus $0.23 of CPU time in the OpenUSD exporter |
| Wall clock for the 21 | 06:02 to 10:52 UTC, one generation at a time, including the stops for the fixes below |
| Finish date at the daily cap | 2026-12-12 (292 objects left x 1.67 attempts / 150 attempts a day) |

**How the GPU cost is counted.** Cloud Run instance-based prices for us-central1 (Tier 1), read from
https://cloud.google.com/run/pricing on 2026-12-08: L4 $0.0001867/s, vCPU $0.000018/s, memory $0.000002 per GiB-second.
The TRELLIS worker runs one L4 with 8 vCPU and 32 GiB, so $0.0003947 per second, multiplied by each attempt's generation
seconds. The exporter runs 8 vCPU and 16 GiB ($0.000176/s) and is counted separately per attempt as `export_usd`. These
are list prices; the project's Google Cloud credits cover them. Rejected attempts cost GPU time too, which is why the
per-included-asset figure is higher than the per-attempt one.

**Pass rate by class** (every class with an attempted object; the other 11 classes have not been reached yet):

| Class | Included | Excluded | Pass rate |
|---|---|---|---|
| chair | 1 | 0 | 100% |
| sofa | 1 | 0 | 100% |
| table | 1 | 0 | 100% |
| cabinet | 1 | 0 | 100% |
| lamp | 1 | 0 | 100% |
| vase | 1 | 0 | 100% |
| cup | 1 | 0 | 100% |
| bottle | 1 | 0 | 100% |
| bowl | 1 | 0 | 100% |
| pot | 1 | 0 | 100% |
| barrel | 1 | 0 | 100% |
| phone | 1 | 0 | 100% |
| laptop | 1 | 0 | 100% |
| monitor | 1 | 0 | 100% |
| keyboard | 1 | 0 | 100% |
| camera | 1 | 0 | 100% |
| speaker | 1 | 0 | 100% |
| game controller | 1 | 0 | 100% |
| helmet | 1 | 0 | 100% |
| garment | 1 | 0 | 100% |
| tool | 1 | 0 | 100% |
| box | 0 | 1 | 0% |
| bag | 0 | 1 | 0% |
| headphones | 0 | 1 | 0% |
| device | 0 | 1 | 0% |
| hat | 0 | 1 | 0% |
| hammer | 0 | 1 | 0% |

**Why assets were excluded** (`stats.exclusion_reasons`): all 6 by the quality judge (`judge_failed`), each after
two attempts with different seeds. Two were wearables drawn on a person (backpack, over-ear headphones, before the
standalone-object wording landed), one was a person again with that wording (baseball cap), two came back as blobs
(microwave oven, claw hammer), and one was recognizable but too low in detail (fabric storage cube). No included or
excluded asset failed validation or the mass check: every asset that reached the exporter passed both validators
with zero errors.

**Every failed attempt** (`stats.failed_attempts`, decided objects): 17 `judge_failed` and 7 `license_excluded`. Over
all 54 attempts, 13 were `license_excluded`: Forge served them outside the open-release chain (hosted NIM text-to-3D
when the shared image rung was busy, or a hosted NIM FLUX reference image), the license gate dropped them, and they
did not count against the object. One attempt failed with `generation_failed` when the `gcloud` credentials expired.

The included assets score 65 to 88 with the judge (median 75): dining chair, armchair, coffee table, nightstand,
desk lamp, flower vase, coffee mug, water bottle, cereal bowl, cooking pot, wine barrel, smartphone, laptop computer,
computer monitor, computer keyboard, digital camera, bluetooth speaker, gamepad, bicycle helmet, t-shirt and
screwdriver.

## The dataset package

`node scripts/simready-props/assemble.mjs` reads the public index and downloads every included asset into
`.cache/simready-props-dataset` (gitignored). A rerun fetches only files whose size changed and removes folders for
assets that left the pack. Nothing is uploaded.

```
README.md                   dataset card with Hugging Face front matter (license: cc0-1.0)
LICENSE                     CC0 1.0 Universal legal code
metadata.jsonl              one row per asset: prompt, class, size, mass, density, material, triangles,
                            collision hulls, seed, judge score, validator versions, file paths, license
assets/<id>/asset.zip       OpenUSD package: asset.usda, asset.usd (binary crate), textures/
assets/<id>/asset.usdz      the same stage as one USDZ
assets/<id>/model.glb       the generated mesh (glTF binary)
assets/<id>/preview.png     768 px render
assets/<id>/report.json     exporter report: scale, physics, semantics, every validator finding
SHA256SUMS                  checksum of every file
```

One folder per asset, as in NVIDIA's open SimReady dataset, so the same users find their way around; no file of
theirs is copied. The card (`datasetCard` in `scripts/simready-props/lib.mjs`) says how the assets were made, by which
models, on what hardware, their limits (generated geometry, approximate mass, convex collision, one material, not
articulated) and the license. Its wording is held to technical language by a test, and its only NVIDIA statement is
"three.ws is a member of the NVIDIA Inception program."

## Publishing (the owner's step)

Not run, and the remote repository was not created. After `node scripts/simready-props/assemble.mjs`, with a
Hugging Face token for the `three-ws` organization (`hf auth login`), this one command creates the dataset repository
if needed and uploads the whole pack:

```bash
hf upload three-ws/simready-props .cache/simready-props-dataset . --repo-type dataset --commit-message "three.ws Simulation-Ready Props: CC0 OpenUSD props with collision, mass, labels and validator reports"
```

Paste-ready description for the repository's "About" field:

> Everyday 3D props generated from text by three.ws Forge and exported as simulation-ready OpenUSD: real-world scale,
> CoACD convex collision, UsdPhysics mass and inertia, UsdSemantics class labels, and a usdchecker plus NVIDIA Asset
> Validator report per asset (zero errors on every included asset). USD package, USDZ, GLB and preview per asset.
> CC0 1.0. Browse with a 3D preview at https://three.ws/simready/props.
