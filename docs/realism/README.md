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

Measured with `scripts/viewer-renderer-bench.mjs` (median of 20 frames, `/avatars/default.glb`, stack off and then on, each run twice).

COST_TABLE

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

LIKENESS

## Checks

- `npx vitest run tests/realism*.test.js`: every feature's unit tests, the option parser and the combination walk.
- `node scripts/realism-combined-check.mjs`: the whole stack on each avatar and renderer in a real browser. Exits 1 on a console error or a material whose features do not match its switches.
- `node scripts/realism-bench.mjs --adapter hardware --variants off,sss,skinDetail,eyes,hair --frames 40`: per-feature GPU cost on a real adapter.
