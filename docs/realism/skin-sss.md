# Skin subsurface scattering (WebGL2 and WebGPU)

Avatar skin gets screen-space subsurface scattering (SSS) on the default WebGL2 cinematic chain. Light that enters skin travels sideways under the surface before it leaves, which softens shadow edges and gives the red-shifted glow at terminators. A flat PBR surface cannot do that, so the avatar looks like plastic. This pass adds it.

- Code: `src/shared/realism/skin-sss.js` (pass, kernel, translucency patch), `skin-mask.js` (which meshes are skin), `options.js` (the `realism` option), `material-hooks.js` and `registry.js` (shared plumbing for later realism features).
- Chain position: `RenderPass` then N8AO (when the look has AO) then the SSS pass, then depth of field, bloom and the grade pass. AO therefore darkens the unblurred image first, and scattering never smears an AO contact shadow.
- Backend: both. WebGL2 runs `skin-sss.js` in the postprocessing composer. The WebGPU TSL chain runs the same technique through `skin-sss-tsl.js` (see the WebGPU section below).

## Technique

Separable SSS after Jimenez, Whelan, Sundstedt and Gutierrez, "Separable Subsurface Scattering" (2015), using the six-Gaussian skin profile of d'Eon and Luebke (GPU Gems 3, chapter 14), fitted to a 7 tap kernel. Red spreads furthest, blue least.

1. A mask pass draws only the skin meshes (three.js layer 10) with a flat override material into a target that owns a depth texture. Skinning and morph targets deform the mask because the real meshes draw it.
2. A horizontal then a vertical blur of the lit colour. The tap spacing comes from the projection and the linear depth, so the scatter width stays constant in world space as the camera moves. Width is 0.3% of the model's size.
3. A pixel is skin only where the mask depth matches the scene depth, so a strand of hair in front of a cheek is not skin. A tap that is not skin, or that sits across a depth step, falls back to the centre colour. That is what keeps the blur from haloing at silhouettes.
4. Specular stays sharp. The blur sees colour clamped at 0.85, and the part above that is added back unblurred in the second pass.

Thin features (ears, nostrils, fingertips) are a separate material patch, `skinTranslucencyFeature`, inserted after `lights_fragment_end`: a view dependent grazing term tinted red-orange at strength 0.35 so a backlit ear glows. It uses the shared patch hook, so it chains with any other `onBeforeCompile` on the material.

### Material side

The pre-existing skin sheen stand-in (`sheen = 0.35` in `avatar-material-realism.js`) faked the soft edge glow. With real SSS on, the viewer drops it to 0.08 so the two do not stack. The viewer does this only when `_cinematic.sssEnabled` is true (true on both backends once the avatar has skin), so low-power devices keep 0.35 and look exactly as before.

## Options

```html
<agent-3d src="..." realism="off"></agent-3d>
<agent-3d src="..." realism="sss,eyes"></agent-3d>
```

- Viewer: `Viewer.create(el, { realism })`, `viewer.setRealism(value)`, or `?realism=` on `/app`.
- Element: the `realism` attribute, live (changing it calls `setRealism`).
- Values: unset, `on`, `true` or empty means everything on. `off`, `false`, `none` or `0` means everything off and renders exactly the classic look. A comma list (`sss,skin-detail,eyes,hair`) turns on only those. An unrecognised list keeps the default.
- Low-power devices skip `sss` by default. Naming it in a list (`realism="sss"`) opts a low-power device back in.
- Resolution lives in `resolveRealismOptions(input, { lowPower })`, which returns `{ sss, skinDetail, eyes, hair }` booleans.

## Adding the next realism feature

A feature module exports a descriptor `{ id, key, classes, backends, apply(material, ctx), remove(material) }` and is registered with one line in `src/shared/realism/features.js`. `applyRealismFeatures(root, options, { backend })` classifies each material (skin, eyes, hair and so on) with the shared classifier and runs `apply` for the enabled features. Material shaders are patched through `addMaterialPatch(material, { id, key, apply })` from `material-hooks.js`. Patches chain on one material: each contributes to the program cache key, so two patches both compile in, and `removeMaterialPatch` takes exactly one back out. `tests/realism-material-hooks.test.js` proves two chained patches both apply and produce distinct cache keys.

## Measuring

```
npm run dev -- --port 4888
node scripts/realism-bench.mjs --base http://localhost:4888 --variants off,sss --frames 40
node scripts/realism-bench.mjs --base http://localhost:4888 --size 1440x960 --crop 0.36,0.32,0.28,0.37 --shots docs/realism/img --name skin-sss
node scripts/realism-bench.mjs ... --light back --name skin-sss-backlit   # backlit ear and thin-feature check
node scripts/realism-bench.mjs ... --adapter hardware                     # real GPU numbers
```

The bench loads `/app?bench&realism=<variant>`, reads `window.__viewerBench`, and prints the adapter line, the mean ms per cinematic frame, `renderer.info.memory` and any console error.

### Numbers (headless, not GPU hardware)

Measured 2026-12-05 on a shared devbox at load average 28 to 36, with Chromium on SwiftShader (ANGLE, Vulkan 1.3.0 SwiftShader). That renders on the CPU, so it exercises the code paths and proves the shaders compile and the pass runs, but it does not predict GPU frame time. Back to back runs of the same variants swung from +45% to -39% on identical code, so no single figure here is a measurement of the cost.

- Shader compile and run: no console errors, `sssPass=true` for `sss`, `false` for `off`.
- Geometries: 14 in both variants. Textures: 54 off, 57 on (the mask target, its depth texture and one scratch blur target).
- Five avatar swaps (`viewer.load` of the same GLB, `renderer.info.memory`): geometries 14 to 14 and programs 37 to 37 with SSS on. Textures rose by 50 (67 to 117) with SSS on and by the same 50 (64 to 114) with `realism=off`, so that growth is the viewer's existing texture handling on reload and the SSS pass adds none. Worth its own follow-up.
- Pixel diff, `off` against `sss`, face crop, key light: 53k of 143k pixels change, mean 1.1 of 255, concentrated on skin and strongest at the eyelid edges. The silhouette against the background shows no ring.
- Frame time: the budget is 8% or less on a real GPU. That number has not been measured. Run `--adapter hardware` on a machine with a GPU and record it here. Owner: whoever next has GPU access.

Cost model, for reasoning until then: the mask is one extra draw of the skin meshes (a fraction of the scene), and the blur is two full screen passes of 7 taps. Work scales with resolution, which is why low-power devices skip it.

## Known limits

- The mask is binary, so there is no per-material scatter width. Ears and the face scatter alike.
- Specular is protected by the 0.85 knee, not a true diffuse and specular split. A very bright diffuse area above the knee is added back unblurred.
- The mask is rendered at full resolution.
- On WebGPU the scatter blur runs on the whole lit frame, so it is a post pass like WebGL2, but the translucency term is a material node (`MeshSSSNodeMaterial`), not a patch of the standard shader.

## Screenshots

`docs/realism/img/skin-sss-off.png` against `skin-sss-sss.png` (key light), and `skin-sss-backlit-off.png` against `skin-sss-backlit-sss.png` (back light). With the studio's image-based light the backlit ear term is subtle in this crop. Same camera and frame, `realism=off` against default. Captured on SwiftShader.

## WebGPU (TSL)

Code: `src/shared/realism/skin-sss-tsl.js`, wired in `src/viewer/cinematic-tsl.js` (`CinematicPipelineTSL`). Same option, same switches, same constants as WebGL2: `resolveRealismOptions(...).sss`, `realism="off"` and low-power devices skip it.

- Material path. The feature descriptor is `skin-sss-tsl`, key `sss`, class `skin`, backend `webgpu` only, so the WebGL patch and this one never both run. `apply` swaps each skin material slot for a `MeshSSSNodeMaterial` that carries every map and parameter of the original (`copyMaterialFields`, including accessor-backed fields such as sheen) and keeps the original so `remove` can put it back with the tuning made meanwhile. Skinning and morph targets are untouched, since the mesh and geometry are the same. Eyes, hair, teeth and clothes are never swapped.
- Translucency. The thickness colour is the diffuse colour times the same red-orange `(1, 0.32, 0.18)` used on WebGL2, weighted by the same grazing term, at strength 0.35 and power 3 with no distortion and no ambient. A baked thickness map (`KHR_materials_volume`) replaces the grazing guess when the GLB has one.
- Blur. After AO and before tone mapping, a mask pass draws only the skin meshes (layer 10, flat override material) with a depth texture. A horizontal then vertical 7 tap pass uses the kernel from `skin-sss.js` (`buildSkinKernel`), width 0.3% of the content size scaled by projection and linear depth, the 0.85 knee with the excess added back unblurred, and a depth tolerance of 0.4% of the content size. Taps that are not skin, are background, or sit across a depth step fall back to the centre colour.
- Rebuild. The graph key gains an `s` only when SSS is wanted and the content has skin, so an avatar without skin, or `realism=off`, builds exactly the graph it built before.
- Loading. `skin-sss-tsl.js` imports `three/webgpu`, so `cinematic-tsl.js` registers the feature when it loads, which only happens on the WebGPU path. The WebGL bundle never pulls it in.

Tests: `tests/realism-skin-sss-tsl.test.js` (material carry-over, registry wiring, idempotence, restore, interop with the skin-detail node material, `realism off`).

### WebGPU verification and what is still owed

Measured 2026-12-05 on the shared devbox (load average 30 to 39, disk 99% full) with headless Chromium on SwiftShader WebGPU.

- Live path proven in an earlier clean run: with `realism=sss` the viewer reported graph key `0010s`, `sssEnabled` true, the skin slots (`Wolf3D_Head`, `Wolf3D_Body`) as `MeshSSSNodeMaterial`, and the graph compiled and rendered with no console error. With `realism=off` no material is swapped and the key has no `s`.
- Targeted tests: 15 in `tests/realism-skin-sss-tsl.test.js`, and the 24 in `tests/realism-integration.test.js`, whose WebGPU walk now registers this feature and asserts that the skin swap tracks the `sss` key through every switch combination, with skin-detail stacked on it and a clean `console.warn`.
- Not measured: a WebGPU pixel comparison of `off` against `sss`, and frame time. Headless SwiftShader WebGPU on this machine loses the device on most launches (`createBuffer ... too large for the implementation`, `mapAsync ... Instance reference no longer exists`), including with `realism=off`, so frame readback of the full chain could not be completed. Frame time on SwiftShader is noise regardless. The 8% budget is therefore unproven.
- Owed, owner is whoever next has a GPU: `node scripts/realism-bench.mjs --adapter hardware --variants off,sss --frames 40` for WebGL2, plus `scripts/viewer-renderer-bench.mjs` on a hardware WebGPU adapter for the TSL chain, and a side by side screenshot of the two backends under `docs/realism/img/`.

