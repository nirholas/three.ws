# Render realism

The render-realism stack makes avatars read as skin, eyes and hair instead of painted plastic. It is four viewer features plus a new body template, built in orders 887 to 899. Every feature runs on WebGL2 and WebGPU, is on by default, and is switched by one option.

## Features

- **Skin subsurface scattering** (`sss`). Screen-space separable SSS on skin pixels after the scene pass, plus a translucency term on thin features so a backlit ear glows. WebGL2 and WebGPU. [skin-sss.md](skin-sss.md)
- **Skin micro-detail** (`skin-detail`). Pore-scale detail normal, cavity and specular occlusion from one procedural 512 px map, calibrated in world metres so pores are the same size on any avatar. WebGL2 and WebGPU. [skin-detail.md](skin-detail.md)
- **Eye shading** (`eyes`). Refracted iris parallax under the cornea, limbal ring, lid occlusion that follows the blink, and a wet line at the lower lid. The iris is found in the texture, with a per-template table as the fallback. WebGL2 and WebGPU. [eyes.md](eyes.md)
- **Hair shading** (`hair`). Two-lobe Kajiya-Kay highlights along the strand direction with strand-aligned noise, and alpha-to-coverage so card hair needs no sorting. WebGL2 and WebGPU. [hair.md](hair.md)
- **MHR avatar template.** A rigged template built from Meta's Momentum Human Rig (Apache-2.0): canonical skeleton, 52 ARKit shapes and 15 visemes, and a 45-direction identity sidecar. It is wired into the selfie reconstruction worker as `RECON_TEMPLATE=mhr`; production still runs the `wolf3d` default. [mhr-template.md](mhr-template.md)

Splat avatars ([src/splat-avatar/](../../src/splat-avatar/README.md)) load in the same viewer. The realism passes skip them on purpose: a splat body has no materials to shade.

Every engine, model and dataset used here is in the licence register: [licences.md](licences.md).

## Turning it on and off

One option, four keys (`sss`, `skin-detail`, `eyes`, `hair`). Every surface takes the same forms: nothing or `on` for everything, `off` for the classic look, or a comma list for only the named features.

- Page query: `?realism=off`, `?realism=sss,eyes`.
- Web component: `<agent-3d realism="off">`. The attribute is live: changing it re-applies to the model on stage. See [web-component.md](../web-component.md).
- Viewer constructor: `Viewer.create(el, { realism: 'hair' })`. An object works too: `{ realism: { sss: false } }` turns off only scattering.
- At runtime: `viewer.setRealism('off')`.

Low-power devices (the viewer's coarse-pointer, few-cores check) drop `sss`, the only feature that costs a full-screen pass, unless the caller names it. The parser is `src/shared/realism/options.js` (`resolveRealismOptions`, the only one in the codebase), and `tests/realism-integration.test.js` walks all 16 on/off combinations of the four keys on four avatars, on both backends.

## Cost

The budget is 15% of frame time on WebGL2 for the whole stack. It has to be judged on a real GPU, and that measurement is still owed. The only numbers so far come from SwiftShader (CPU raster) on a shared 8 vCPU devbox, load average 11 to 17, 2026-12-05. They are recorded so the method is reproducible. They cannot settle the budget.

Interleaved A/B, one page and one frozen pose, the stack switched with `setRealism` between samples, 5 rounds of 8 post-chain frames, `/avatars/default.glb`:

```
node scripts/realism-bench.mjs --variants off,on,sss,skinDetail,eyes,hair --interleave 5 --frames 8
```

| Variant | Median ms/frame | Samples (ms) | vs off |
| --- | --- | --- | --- |
| off | 1074.9 | 612.8, 1675.0, 1151.5, 735.2, 1074.9 | |
| on (all four) | 1435.1 | 1054.8, 1995.4, 1297.1, 1901.5, 1435.1 | +33.5% |
| sss | 1175.1 | 1228.0, 1142.0, 1172.8, 1175.1, 1946.6 | +9.3% |
| skin-detail | 1133.4 | 670.2, 1082.5, 1715.8, 1133.4, 1688.1 | +5.4% |
| eyes | 1907.2 | 641.2, 1907.2, 2001.1, 1691.2, 1947.6 | +77.4% |
| hair | 1099.8 | 744.4, 1543.5, 722.7, 1099.8, 1558.4 | +2.3% |

The `off` samples alone span 613 to 1675 ms, which is wider than every delta in the table, so none of these differences is significant. `eyes` shows it most clearly: its fastest sample (641 ms) is as fast as the fastest `off` sample. Two whole-page runs of `scripts/viewer-renderer-bench.mjs` (median of 20 frames) agree only in being noisy: off 2403.6 and 628.9 ms post, all on 1671.5 and 992.2 ms.

WebGPU could not be measured here. SwiftShader's WebGPU device loses its instance (`mapAsync` and `createBuffer mappedAtCreation` failures) before the first frame, with realism off as well as on, so this is the CPU adapter, not the stack.

Eye shading alone has been measured on a Tesla T4 (2026-12-08, 100 interleaved ABBA rounds, median of paired differences): 0.0% on WebGL2 (95% interval -0.5% to +0.8%) and -0.6% on WebGPU (-2.9% to +0.1%), inside its 2% budget. Method and both runs: [eyes.md](eyes.md#frame-cost).

Hair shading alone has been measured on the same T4 (2026-12-08, `off` against `hair` paired per round): about 20 µs a frame on WebGL2, +1.1% to +2.7% across sessions on a 1.0 to 1.1 ms frame, and below the bench's resolution on WebGPU (-5.4% to +1.95%). Runs and the optimisations that took it down from +3.3% to +4.0%: [hair.md](hair.md#frame-time-tesla-t4-2026-12-08).

The owed measurement, on any machine with a GPU, for both renderers:

```
node scripts/realism-bench.mjs --adapter hardware --variants off,on,sss,skinDetail,eyes,hair --interleave 5 --frames 40
node scripts/realism-bench.mjs --adapter hardware --backend webgpu --variants off,on,sss,skinDetail,eyes,hair --interleave 5 --frames 40
node scripts/viewer-renderer-bench.mjs --adapter hardware --realism off
node scripts/viewer-renderer-bench.mjs --adapter hardware --realism on
```

## Gallery

Whole stack off (left) and on (right), one frozen pose, headless WebGL2. Produced by `node scripts/realism-combined-check.mjs --shots docs/realism/img`, which also checks that every classified material carries exactly the features its switches ask for.

| Avatar | Off | On |
| --- | --- | --- |
| Default (Wolf3D) | ![default off](img/combined-default-webgl-off.png) | ![default on](img/combined-default-webgl-on.png) |
| Parametric | ![parametric off](img/combined-parametric-webgl-off.png) | ![parametric on](img/combined-parametric-webgl-on.png) |
| MHR | ![MHR off](img/combined-mhr-webgl-off.png) | ![MHR on](img/combined-mhr-webgl-on.png) |

One feature at a time, off and on:

| Feature | Off | On |
| --- | --- | --- |
| Skin scattering, backlit | ![sss off](img/skin-sss-backlit-off.png) | ![sss on](img/skin-sss-backlit-sss.png) |
| Skin micro-detail, 0.3 m | ![detail off](img/skin-detail-closeup-off.png) | ![detail on](img/skin-detail-closeup-skinDetail.png) |
| Eyes | ![eyes off](img/eyes-default-off.png) | ![eyes on](img/eyes-default-on.png) |
| Hair | ![hair off](img/hair-default-off.png) | ![hair on](img/hair-default-on.png) |

The MHR template in motion and with the reconstruction pipeline's output: [mhr-template.md](mhr-template.md).

## Likeness

Identity score error (ISE, lower is better) on six benchmark faces, scored against the unwired staging service `avatar-reconstruction-staging` (one image, built from commit aea509cc45 by `workers/avatar-reconstruction/cloudbuild.staging.yaml`, build 28805d8f; the template switched between runs with a config-only `--update-env-vars RECON_TEMPLATE=...`), 2026-12-05:

```
python -m eval.run_eval --photos eval/refs --url https://avatar-reconstruction-staging-360846920264.us-east1.run.app --out eval/reports/staging-<template>.json
```

That service went down with project three-ws on 2026-12-07. The next staging service is built and deployed in `aerial-vehicle-466722-p5` (us-central1, beside production) with the commands in the header of `workers/avatar-reconstruction/cloudbuild.staging.yaml`; the staged outputs scored below are still in `gs://three-ws-avatar-reconstructions/avatars/`.

| Template | Mean | Median | Worst | Template floor | Failed |
| --- | --- | --- | --- | --- | --- |
| wolf3d (production today) | 0.1573 | 0.1576 | 0.1596 | 0.3981 | 0 of 6 |
| parametric | 0.1539 | 0.1546 | 0.1564 | 0.4232 | 0 of 6 |
| mhr | 0.1440 | 0.1447 | 0.1464 | 0.4147 | 0 of 6 |
| mhr with identity shape fit (order 896) | not measured | | | | |

The staging numbers match the local CPU run of order 894 to four decimals, so the deployed image behaves like the code under test. The shape-fit row needs the SAM 3D Body worker live (SAM License accept and an image build, item 4 of the owner batch); the commands to fill it are in [mhr-template.md](mhr-template.md#identity-shape-fit-order-896).

**Production stays on `wolf3d`.** MHR is ahead by 0.013 mean ISE, small next to the 0.40 template floor, so it reads as "no worse", not "better". It also has two visible defects on the benchmark photo: the body renders paler than the face, and single-view depth pulls the nose tip back about 50 mm. Flip `RECON_TEMPLATE=mhr` on `avatar-reconstruction` only after the pale body is fixed and the shape-fit row is measured; the switch is a config-only `--update-env-vars`, never `--set-env-vars`.

## Checks

- `npx vitest run tests/realism*.test.js`: every feature's unit tests, the option parser and the combination walk.
- `node scripts/realism-combined-check.mjs`: the whole stack on each avatar and renderer in a real browser. Exits 1 on a console error or a material whose features do not match its switches.
- `node scripts/realism-bench.mjs --adapter hardware --variants off,sss,skinDetail,eyes,hair --frames 40`: per-feature GPU cost on a real adapter. Add `--backend webgpu` for the TSL pipeline, and `--interleave N` for paired ABBA rounds on a noisy machine.
