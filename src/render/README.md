# src/render: shared rendering kit for standalone three.js pages

`src/viewer.js` (behind `<agent-3d>`) has a full image pipeline. Pages that build their own `WebGLRenderer` did not: no image-based light (metal renders black, PBR reads as clay), no tone curve, loops that run forever in background tabs, and a blank canvas after a GPU reset. This kit gives every such page the same baseline the best viewers ship (model-viewer, drei `<Stage>`, Sketchfab, the Babylon sandbox) in two calls.

```js
import { createRenderer } from '../webgl-support.js';
import { applyStudioLook, createRenderLoop } from '../render/index.js';

const renderer = createRenderer({ canvas, antialias: true }, { fallback: canvas });
const undoLook = applyStudioLook(renderer, scene, { environmentIntensity: 0.8 });

const loop = createRenderLoop({
	renderer,
	frame: (dt) => {
		mixer?.update(dt);
		renderer.render(scene, camera);
	},
	onPixelRatioChange: () => composer?.setSize(width, height),
});
loop.start();

// teardown
loop.dispose();
undoLook();
```

## `applyStudioLook(renderer, scene?, opts?)`

| Option                 | Default | Meaning |
| ---------------------- | ------- | ------- |
| `toneMapping`          | keep the page's curve, else `'neutral'` | `'neutral'` (Khronos PBR Neutral), `'agx'`, `'aces'`, `'none'`, or a three.js constant |
| `exposure`             | unchanged | `renderer.toneMappingExposure` |
| `environment`          | `true`  | `true` = shared studio room (PMREM `RoomEnvironment`), a `Texture` = your own, `false` = none |
| `environmentIntensity` | `1`     | `scene.environmentIntensity`; lower it (0.4 to 0.8) when the page keeps strong direct lights |
| `maxPixelRatio`        | `2`     | caps `setPixelRatio`; `false` leaves it alone |

Returns an undo function that clears the scene's environment and releases the shared texture. The studio environment is generated once per renderer and reference counted, so several scenes drawn by one renderer share one GPU texture. After a lost-and-restored WebGL context it is rebuilt and reassigned automatically.

Stylised scenes made only of `MeshBasicMaterial`, points or lines gain nothing from the environment; pass `environment: false`, or `toneMapping: 'none'` if a tone curve would shift a hand-picked palette.

## `createRenderLoop(opts)`

A `requestAnimationFrame` loop that:

- pauses while the tab is hidden or the canvas (or `opts.observe`) is offscreen;
- starts at full resolution and adapts the pixel ratio to the frame rate the GPU actually sustains (`createFrameGovernor`; `adaptive: false` to opt out), calling `onPixelRatioChange(ratio)` so composers and render targets can follow;
- on `webglcontextlost` pauses, shows a short status notice over the canvas, and on `webglcontextrestored` calls `onContextRestored()` and resumes;
- passes `frame(dt, now)` a delta clamped to 1/15 s so a pause never teleports an animation.

Returns `{ start, stop, dispose, running, pixelRatio }`.

## `handleContextLoss(canvas, opts?)`

The context-loss half of the loop, for pages that keep their own scheduling (render-on-demand, `setAnimationLoop`, a video-clocked recorder). Claims the lost context with `preventDefault()` so the browser will restore it, shows the same status notice, and calls `onLost()` / `onRestored()`. Rebuild anything that was rendered into a GPU target (PMREM environments, baked render targets) in `onRestored`; three.js re-uploads geometry and textures itself. Drop the dead objects rather than disposing them: their memory went with the old context, and `dispose()` on them only makes the browser warn. Returns `{ lost, detach }`.

`src/viewer.js` (every `<agent-3d>` embed) uses this plus `createFrameGovernor`: it rebuilds its neutral and HDRI environments on restore, and while a model animates it governs the pixel ratio between 1 (0.75 on low-power devices) and its DPR cap. Pass `adaptiveResolution: false` or `contextNotice: false` in the viewer options to opt out.

## `createFrameGovernor(opts)`

The pure, DOM-free controller behind the adaptive pixel ratio. Averages frame times over a window, steps the ratio down below `lowFps` (45) and up at `highFps` (57) with a cooldown, ignores gaps longer than 250 ms (background tabs, GC pauses), and settles on the lower ratio after `maxFlips` reversals so it never oscillates. Tested in `tests/render-kit.test.js`.

## The vocabulary: `standards.js`

The named values every 3D surface on the site shares, re-exported from `index.js`. The written standard, with the reasoning behind each rung, is [docs/3d-standards.md](../../docs/3d-standards.md).

| Export | What it is |
| ------ | ---------- |
| `STAGE` | Backdrop colours `black`, `deep`, `base`, `lift`, `glow`: the hex mirror of `--stage-*` in `public/tokens.css` |
| `EXPOSURE` | `neutral` 1.0, `stage` 1.1, `world` 1.15 |
| `LENS` | Field of view: `tele` 28, `portrait` 35, `standard` 45, `wide` 55, `immersive` 75 |
| `PIXEL_RATIO` | Caps `high` 2, `medium` 1.5, `low` 1 |
| `ORBIT` | `dampingFactor` 0.08, `autoRotateSpeed` 0.5 |
| `cappedPixelRatio(cap?, dpr?)` | Device pixel ratio clamped to a cap, never below 1 |
| `prefersReducedMotion(win?)` / `idleMotionAllowed(win?)` | Whether decorative, unrequested movement may run |
| `bindAutoRotate(controls, { enabled?, speed?, win? })` | Keeps an OrbitControls turntable off under reduced motion, follows the preference if it changes, returns a detach function |

```js
import { bindAutoRotate, LENS, ORBIT, STAGE } from '../render/index.js';

renderer.setClearColor(STAGE.base, 1);
const camera = new PerspectiveCamera(LENS.portrait, aspect, 0.1, 100);
controls.dampingFactor = ORBIT.dampingFactor;
const unbind = bindAutoRotate(controls, { speed: ORBIT.autoRotateSpeed });
```

`standards.js` imports neither three.js nor the DOM, so a worker, a Node test and a page that has not loaded three yet can read it. `npm run audit:3d` counts the literals that are left across the site. Tested in `tests/render-standards.test.js`.

WebGL only: `three/webgpu` renderers have their own PMREM path.
