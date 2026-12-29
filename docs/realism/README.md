# Render realism

The render-realism stack makes avatars read as skin, eyes and hair instead of painted plastic. It is four viewer features. Every feature runs on WebGL2 and WebGPU, is on by default, and is switched by one option.

## Features

- **Skin subsurface scattering** (`sss`). Screen-space separable SSS on skin pixels after the scene pass, plus a translucency term on thin features so a backlit ear glows. WebGL2 and WebGPU.
- **Skin micro-detail** (`skin-detail`). Pore-scale detail normal, cavity and specular occlusion from one procedural 512 px map, calibrated in world metres so pores are the same size on any avatar. WebGL2 and WebGPU.
- **Eye shading** (`eyes`). Refracted iris parallax under the cornea, limbal ring, lid occlusion that follows the blink, and a wet line at the lower lid. The iris is found in the texture, with a per-template table as the fallback. WebGL2 and WebGPU. [eyes.md](eyes.md)
- **Hair shading** (`hair`). Two-lobe Kajiya-Kay highlights along the strand direction with strand-aligned noise, and alpha-to-coverage so card hair needs no sorting. WebGL2 and WebGPU. [hair.md](hair.md)

Splat avatars ([splat-avatar](../splat-avatars.md)) load in the same viewer. The realism passes skip them on purpose: a splat body has no materials to shade.

Every engine, model and dataset used here is in the licence register: [licences.md](licences.md).

## Turning it on and off

One option, four keys (`sss`, `skin-detail`, `eyes`, `hair`). Every surface takes the same forms: nothing or `on` for everything, `off` for the classic look, or a comma list for only the named features.

- Page query: `?realism=off`, `?realism=sss,eyes`.
- Web component: `<agent-3d realism="off">`. The attribute is live: changing it re-applies to the model on stage. See [web-component.md](../web-component.md).
- Viewer constructor: `Viewer.create(el, { realism: 'hair' })`. An object works too: `{ realism: { sss: false } }` turns off only scattering.
- At runtime: `viewer.setRealism('off')`.

Low-power devices (the viewer's coarse-pointer, few-cores check) drop `sss`, the only feature that costs a full-screen pass, unless the caller names it. The parser is `resolveRealismOptions` in [`options.js`](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/shared/realism/options.js).

## Cost

Eye shading alone has been measured on a Tesla T4 (2026-12-08, 100 interleaved ABBA rounds, median of paired differences): 0.0% on WebGL2 (95% interval -0.5% to +0.8%) and -0.6% on WebGPU (-2.9% to +0.1%), inside its 2% budget. Method and both runs: [eyes.md](eyes.md#frame-cost).

Hair shading alone has been measured on the same T4 (2026-12-08, `off` against `hair` paired per round): about 20 µs a frame on WebGL2, +1.1% to +2.7% across sessions on a 1.0 to 1.1 ms frame, and below the bench's resolution on WebGPU (-5.4% to +1.95%). Runs: [hair.md](hair.md#frame-time-tesla-t4).

## Gallery

Whole stack off (left) and on (right), one frozen pose, headless WebGL2.

| Avatar | Off | On |
| --- | --- | --- |
| Default (Wolf3D) | ![default off](../images/combined-default-webgl-off.png) | ![default on](../images/combined-default-webgl-on.png) |
| Parametric | ![parametric off](../images/combined-parametric-webgl-off.png) | ![parametric on](../images/combined-parametric-webgl-on.png) |
| MHR | ![MHR off](../images/combined-mhr-webgl-off.png) | ![MHR on](../images/combined-mhr-webgl-on.png) |

One feature at a time, off and on:

| Feature | Off | On |
| --- | --- | --- |
| Skin scattering, backlit | ![sss off](../images/skin-sss-backlit-off.png) | ![sss on](../images/skin-sss-backlit-sss.png) |
| Skin micro-detail, 0.3 m | ![detail off](../images/skin-detail-closeup-off.png) | ![detail on](../images/skin-detail-closeup-skinDetail.png) |
| Eyes | ![eyes off](../images/eyes-default-off.png) | ![eyes on](../images/eyes-default-on.png) |
| Hair | ![hair off](../images/hair-default-off.png) | ![hair on](../images/hair-default-on.png) |
