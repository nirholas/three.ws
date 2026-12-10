# 3D standards

The design tokens in [DESIGN-TOKENS.md](../DESIGN-TOKENS.md) name every value the flat UI uses. This page is the same thing for the 3D half of three.ws: what a model renders against, how bright the image is, which lens frames it, how sharp it renders, how the camera feels in the hand, what moves on its own, and what a visitor sees when the 3D view cannot run.

It exists because the site had the tools and no standard. A sweep of every renderer (2026-12-10) found 123 of them answering the same questions separately: 10 exposures, 19 fields of view, about 30 hand-typed near-black backdrops, 6 damping factors, renderers that never set a pixel ratio, turntables that ignored reduced motion, and 110 places where a device without WebGL got a blank page. Nobody notices one viewport. What they notice is that the site does not feel like one product.

Three pieces hold the standard:

| Piece | Where | What it is |
| ----- | ----- | ---------- |
| Vocabulary | [src/render/standards.js](../src/render/standards.js) | The named values: `STAGE`, `EXPOSURE`, `LENS`, `PIXEL_RATIO`, `ORBIT`, plus `cappedPixelRatio()`, `idleMotionAllowed()` and `bindAutoRotate()`. No three.js and no DOM at import time, so a worker, a test and a page that has not loaded three yet can all read it. Also exported from [src/render/index.js](../src/render/index.js). |
| Guarded factory | [src/webgl-support.js](../src/webgl-support.js) | `createRenderer()`: the only sanctioned way to construct a `WebGLRenderer`. |
| Ratchet | `npm run audit:3d` ([scripts/audit-3d-drift.mjs](../scripts/audit-3d-drift.mjs)) | Counts what still departs from the standard, per rule. Each count may only go down. Part of `npm run gate`. |

## Quick start: a new viewport

```js
import { PerspectiveCamera, Scene } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createRenderer } from './webgl-support.js';
import { applyStudioLook, createRenderLoop, bindAutoRotate, STAGE, EXPOSURE, LENS, ORBIT } from './render/index.js';

const canvas = document.querySelector('#stage');
const renderer = createRenderer({ canvas, antialias: true }, { fallback: canvas });
renderer.setClearColor(STAGE.base, 1);

const scene = new Scene();
const camera = new PerspectiveCamera(LENS.portrait, canvas.clientWidth / canvas.clientHeight, 0.1, 100);
const undoLook = applyStudioLook(renderer, scene, { exposure: EXPOSURE.neutral });

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = ORBIT.dampingFactor;
const unbindTurntable = bindAutoRotate(controls, { speed: ORBIT.autoRotateSpeed });

const loop = createRenderLoop({
	renderer,
	frame: () => {
		controls.update();
		renderer.render(scene, camera);
	},
});
loop.start();
```

That viewport shows a designed panel where WebGL is unavailable, renders at a capped pixel ratio, pauses when it is offscreen or the tab is hidden, recovers from a GPU reset with a notice, and keeps its turntable still for a visitor who asked for less motion. Every line of that is a rule below.

## The two looks

A renderer picks one of two image pipelines. Do not assemble a third by hand.

| Look | Call | What it sets | Use it for |
| ---- | ---- | ------------ | ---------- |
| Studio | `applyStudioLook(renderer, scene, opts)` from [src/render/](../src/render) | Khronos PBR Neutral tone curve, a shared studio room as image-based light, pixel ratio capped at `PIXEL_RATIO.high` | One model on the stage: viewers, previews, pickers, thumbnails, product shots. Colour stays true to the asset. |
| Cinematic | `applyCinematicDefaults(renderer, opts)` and `loadEnvironment()` from [src/shared/cinematic-render.js](../src/shared/cinematic-render.js) | ACES filmic curve, HDRI sky, soft shadows, a quality tier (`high`, `medium`, `mobile`) that picks the pixel-ratio cap and shadow budget, exposure `EXPOSURE.world` by default | Worlds: the campus, the city, arenas, anything with a sky, a ground and many subjects. |

`src/viewer.js` (every `<agent-3d>` embed) carries its own full pipeline and is the reference for the Studio look. A stylised scene made only of unlit materials, points or lines passes `environment: false` to the Studio look, and still takes its stage, lens and pixel ratio from the vocabulary.

## Stage

What a model renders against. `STAGE` is the hex mirror of the `--stage-*` tokens in [public/tokens.css](../public/tokens.css); [tests/render-standards.test.js](../tests/render-standards.test.js) fails if the two drift apart.

| Name | Value | CSS token | Use |
| ---- | ----- | --------- | --- |
| `STAGE.black` | `0x000000` | `--stage-black` | Letterboxing, XR and video passthrough |
| `STAGE.deep` | `0x050505` | `--stage-deep` | Full-bleed worlds and theaters |
| `STAGE.base` | `0x0a0a0a` | `--stage` | The default: any viewport inside a page |
| `STAGE.lift` | `0x0d0d0d` | `--stage-lift` | A stage sitting on top of `--bg-0`, one step raised |
| `STAGE.glow` | `0x242424` | `--stage-glow` | The bright stop of a vignette or radial backdrop |

The stage is neutral (no colour cast) and does not flip with the theme. A rendered model reads against a dark studio ground in either theme, and a white stage would blow out every light-coloured avatar. Use it for `setClearColor`, `scene.background` and fog. A transparent canvas (`alpha: true`, clear alpha 0) sits on a CSS background that uses the `--stage-*` token instead.

A tinted backdrop is allowed when the tint is the point: a night sky that is blue, a club that is purple, a world with its own art direction. That is a grade, and it carries a `3d-ok:` note (see below).

## Exposure

`renderer.toneMappingExposure`. Three rungs, each tied to what is on screen.

| Name | Value | Use |
| ---- | ----- | --- |
| `EXPOSURE.neutral` | 1.0 | True colour: inspection, diff, material work, product shots |
| `EXPOSURE.stage` | 1.1 | One subject on the dark stage under a filmic curve |
| `EXPOSURE.world` | 1.15 | An environment-lit world |

## Lens

Vertical field of view for a `PerspectiveCamera`, named for the shot the way a photographer picks a lens.

| Name | Degrees | Use |
| ---- | ------- | --- |
| `LENS.tele` | 28 | Head and shoulders, a product close-up, thumbnails |
| `LENS.portrait` | 35 | A full-body avatar or a single model. The default. |
| `LENS.standard` | 45 | A desk, a room corner, a small group |
| `LENS.wide` | 55 | Third-person worlds, arenas, anything you walk through |
| `LENS.immersive` | 75 | First person and XR previews |

A narrow lens flatters a figure and a wide one distorts it, so a character is never framed wider than `LENS.standard`. Changing a lens changes the framing, so move the camera when you move to a rung: distance scales with `tan(oldFov / 2) / tan(newFov / 2)` to keep the subject the same size.

## Pixel ratio

| Name | Cap | Use |
| ---- | --- | --- |
| `PIXEL_RATIO.high` | 2 | Desktop and capable devices |
| `PIXEL_RATIO.medium` | 1.5 | Coarse pointer or limited memory |
| `PIXEL_RATIO.low` | 1 | Weak phones, software rasterisers, fixed-size captures |

Every renderer sets a pixel ratio and caps it: `renderer.setPixelRatio(cappedPixelRatio())`, or let `applyStudioLook` / `applyCinematicDefaults` / `createRenderLoop` do it. Rendering above 2x costs four times the fragments of 1x for detail nobody can resolve on a phone. Never setting one renders a retina screen at half resolution, which is the single most common reason a viewport looks soft. `createRenderLoop` goes further and adapts the ratio to the frame rate the GPU sustains.

## Orbit

One feel for every viewer a visitor can drag.

- `controls.enableDamping = true` and `controls.dampingFactor = ORBIT.dampingFactor` (0.08). Every viewer coasts to rest the same way.
- A display turntable runs at `ORBIT.autoRotateSpeed` (0.5 in OrbitControls units, one turn every two minutes). Faster reads as the model spinning away from the visitor.
- A turntable stops when the visitor takes the camera, and does not resume by itself while they are still looking.

## Idle motion

Idle motion is decorative movement nobody asked for: a turntable, a camera drift, a floating bob, an attract loop. It is the 3D reading of the reduced-motion floor in `tokens.css`, which zeroes CSS transitions but cannot reach a render loop.

- Gate it on `idleMotionAllowed()`.
- For an OrbitControls turntable use `bindAutoRotate(controls, { speed })`. It also follows the preference when it changes while the page is open, and returns a detach function for teardown.
- Movement the visitor caused (dragging the orbit, a walk input) and movement that is the content (a playing animation clip, a simulation, a game) is not idle motion and does not ask.

## Viewport states

A viewport has the same states as any other surface, plus two of its own.

| State | Rule |
| ----- | ---- |
| Loading | A skeleton or progress readout over the stage, driven by the real load. The canvas stays on its stage colour, never white. |
| Empty | Say what to do next (drop a file, pick an avatar). An empty stage with a grid is not an empty state. |
| WebGL unavailable | `createRenderer(options, { fallback, dismiss })` puts the designed panel where the viewport would have been, takes the stage's loader down, and throws `WebGLUnavailableError`. The error reporter treats it as a device limit, not a bug. |
| Context lost | `createRenderLoop` or `handleContextLoss(canvas)` claims the context so the browser restores it, shows a short notice over the canvas, and resumes on restore. |
| Error | A failed model load is the page's error state: what went wrong and how to recover. It is not the WebGL panel. |

Rules for the WebGL-unavailable state:

- **Pass a `fallback` when the canvas is the main thing on screen.** Pass the canvas itself, or its container.
- **Name the loader in `dismiss`.** A stage that puts a spinner or a boot bar over itself while the renderer starts passes that element (or a list of them): `createRenderer(options, { fallback: canvas, dismiss: loadingEl })`. The renderer is not coming, so the factory hides the loader. Without it the panel sits under a spinner that never ends, which is what `/city`, `/xr`, `/theater` and nine other pages did before this rule. A loading poster or skeleton counts, and so does an overlay with `pointer-events: none`: it does not block clicks, but it still paints over the panel.
- **One surface, one answer.** Do not pass a `fallback` when the surface already draws its own no-WebGL view, falls back to a data-only mode, or treats the 3D layer as optional (`/haunted`, `/galaxy`, `/agora`, the demo economy, the club entrance). Call `createRenderer(options)` inside your own `try` and read `err.webglUnavailable`. Two fallbacks stacked are worse than one.
- **Decoration says nothing.** Two kinds of target are hidden with no panel, because a "3D preview unavailable" card would be louder than the thing it replaces: a target smaller than 200 by 120 pixels (a guide avatar, a thumbnail, an axes gizmo), and a canvas the page made untouchable with `pointer-events: none` (a backdrop behind real content). The factory applies both rules itself. A backdrop that does take pointer input, such as a parallax hero stage, is the page's call: leave the `fallback` out.
- **Never call `new WebGLRenderer()` directly.** The constructor throws when the browser cannot grant a context (no GPU, a blocklisted driver, the per-tab context budget already spent on mobile Safari), and for a page that builds its renderer at module top level that blanks the page.

Where the panel goes is the factory's job, so no page positions it:

| The viewport was | The panel |
| ---------------- | --------- |
| A canvas laid out of flow (`position: fixed` or `absolute`, the usual full-bleed stage) | Takes the canvas's box, position and `z-index`, with no border or rounded corners. Full-bleed stays full-bleed, and the page's HUD stays on top. |
| A canvas or container in a stage whose other children are all overlays or hidden | Fills the stage (`min-height: max(180px, 100%)`). |
| A canvas or container beside in-flow content | A card at least 180 pixels tall, leaving that content its room. |

In every case the panel is inserted directly after the canvas, so it keeps the canvas's place in the stacking order under the overlays written after it.

Both the panel and the context-lost notice are painted from the stage, scrim and on-scrim tokens with literal fallbacks, because `<agent-3d>` runs on third-party pages that never loaded `tokens.css`.

### Lazy-loading three

A page that loads three on demand keeps it out of its entry chunk by importing the factory the same way:

```js
const { createRenderer } = await import('./webgl-support.js');
const renderer = createRenderer({ canvas, antialias: true }, { fallback: canvas });
```

## Chrome over the canvas

Controls, labels and badges that sit on top of a viewport use the scrim family, not the page's surface tokens: `--scrim` / `--scrim-strong` for the plate, `--on-scrim-bright` / `--on-scrim` / `--on-scrim-dim` for ink and `--on-scrim-stroke` for hairlines. The stage does not flip with the theme, so ink that flips would go dark on dark. Type, radius, spacing and motion come from the ordinary tokens.

A canvas that is content carries `role="img"` and an `aria-label` that names what it shows. A canvas that is decoration carries `aria-hidden="true"`. Every control a pointer can reach on a viewport has a keyboard path.

## Deliberate exceptions: the `3d-ok:` note

A value off a ladder is fine when it is a choice. Say what it is, where it is written, on the line or on a comment line directly above:

```js
renderer.toneMappingExposure = 0.92; // 3d-ok: daylit campus, the sun is the key light
```

The note needs a reason. An empty `3d-ok:` does not count. Use it for a grade, a tinted world backdrop, a lens chosen for one composition, or a renderer that cannot use the factory (three loaded from a CDN, an offscreen capture with an injected three).

## Static pages under `public/`

A static page is not in the Vite graph and cannot import the vocabulary. It is held to the values instead of the names: `1.1` passes there, `1.05` does not. The factory rule does not apply to it. It still caps its pixel ratio and gates idle motion with `matchMedia('(prefers-reduced-motion: reduce)')`.

## The ratchet

```
npm run audit:3d                                   # exit 1 if any rule got worse
node scripts/audit-3d-drift.mjs --list             # every finding, file:line
node scripts/audit-3d-drift.mjs --list --rule lens # one rule
node scripts/audit-3d-drift.mjs --update           # lock in an improvement
```

It reads every script under `src/`, the inline scripts of `pages/` and the static scripts under `public/`. Each rule is ratcheted on its own, so an improvement in one cannot pay for a regression in another.

| Rule | Finds | Fix | 2026-12-10 sweep | Baseline |
| ---- | ----- | --- | ---------------- | -------- |
| `unguarded-renderer` | `new WebGLRenderer()` outside the factory | `createRenderer()` | 110 | 0 |
| `pixel-ratio` | An uncapped `setPixelRatio`, or a renderer that never sets one | `cappedPixelRatio()` or a pipeline | 3 | 0 |
| `exposure` | A literal `toneMappingExposure` | `EXPOSURE.*` | 52 | 6 |
| `lens` | A literal `PerspectiveCamera` field of view | `LENS.*` | 104 | 68 |
| `stage` | A hand-typed near-black clear colour or background | `STAGE.*` | 46 | 27 |
| `damping` | A literal `dampingFactor` | `ORBIT.dampingFactor` | 40 | 0 |
| `idle-motion` | `.autoRotate = true` in a file that never consults reduced motion | `bindAutoRotate()` | 17 | 0 |

What is left in the baseline is the part that needs an eye, not a codemod: 68 cameras whose field of view sits between rungs (42, 40, 58 and 50 are the common ones), where moving to a rung means reframing the shot; 27 backdrops that carry a tint; and 6 exposures that are grades. Take one when you are in the file: move it to a rung and check the framing in a browser, or keep it and write the `3d-ok:` note. Then run `--update`.

When migrating a literal, move to the nearest rung rather than adding one:

| Literal | Rung |
| ------- | ---- |
| Exposure 0.95 to 1.04 | `EXPOSURE.neutral` |
| Exposure 1.05 to 1.12 | `EXPOSURE.stage` |
| Exposure 1.13 to 1.19 | `EXPOSURE.world` |
| Any other exposure | A grade: keep it with a note |
| Any damping factor | `ORBIT.dampingFactor` |
| A neutral near-black within 3 per channel of a rung | That `STAGE` rung |
| A field of view on a rung | That `LENS` rung |
| A field of view between rungs | Reframe to a rung, or keep it with a note |

## Tests

- [tests/render-standards.test.js](../tests/render-standards.test.js): the ladders, parity between `STAGE` and the CSS tokens, the pixel-ratio cap, reduced-motion behaviour, and that both pipelines read the vocabulary.
- [tests/webgl-support.test.js](../tests/webgl-support.test.js): the probe (including inside a worker), the factory's failure paths, loader dismissal, the two decoration rules, and where the fallback panel lands for each kind of stage.
- [tests/audit-3d-drift.test.js](../tests/audit-3d-drift.test.js): every audit rule, the `3d-ok:` note, the `public/` policy and the baseline comparison.
- [tests/render-kit.test.js](../tests/render-kit.test.js): the Studio look, the render loop, context loss and the frame governor.

All four run in `npm run test:gate-3d`.
