# src/splat-avatar

Animated, skinned Gaussian-splat avatars. A splat avatar is a `THREEWS_splat_avatar` GLB: a plain glTF proxy body (rig, skin, mesh) plus a splat payload bound to that rig. The viewer plays the normal clip library on the rig and Spark's `SplatSkinning` moves the splats with it on the GPU. The format spec, binding evidence, measurements and test commands are in [docs/splat-avatars.md](../../docs/splat-avatars.md).

Spark (`@sparkjsdev/spark`, MIT) is the only splat renderer used here.

## Runtime modules

| File | What it does |
| --- | --- |
| `detect.js` | Dependency-free checks the viewer runs on every load: `hasSplatAvatarExtension(json)`, `isGvrmUrl(url)`, `SPLAT_AVATAR_EXTENSION`. |
| `format.js` | The version 1 container. `writeSplatAvatarGlb()` writes it (plain glTF, canonical bone names via `glb-canonicalize.js`), `parseSplatAvatarGlb()` / `readSplatAvatarExtension()` validate and read it, `isSplatAvatarGlb()` peeks at the JSON chunk. Also `readGlb`, `writeGlb`, `payloadSplatCount`, `detectSplatMimeType`. |
| `binding.js` | Per-splat `bone4` weights from a skinned proxy (`computeSplatBindingFromMesh`, triangle-barycentric or nearest-vertex), `quantizeTop4`, the per-joint skin transform Spark is fed (`computeBoneSkinTransforms`), and CPU references for the shader math (`skinSplatDQ`, `splatCovariance`, `quatMul`). |
| `runtime.js` | `attachSplatAvatar(gltf, { renderer, stage, lowPower, maxSplats, onDirty })`: mounts the payload as a Spark `SplatMesh` with dual-quaternion skinning, ghosts the proxy, drives a jaw bone from mouth morphs when the rig has one. Returns `{ update, setMouthOpen, setRenderer, dispose, mesh, bones, count, sourceCount, capped, hasJaw, binding }`. `LOW_POWER_SPLAT_CAP` and `selectSplatsByImportance` implement the low-power splat budget. |
| `viewer-glue.js` | The viewer's side, so `src/viewer.js` needs only three hooks: `gvrmToGlbUrl(url)` before loading, `mountSplatAvatar(viewer, gltf)` after `setContent`, and its `dispose()` in `clear()`. Rebinds Spark after a context loss (`viewer-canvas-replaced`). |
| `gvrm.js` | Clean-room reader and converter for gaussian-vrm's `.gvrm` zip: `readGvrm`, `convertGvrmToSplatAvatar`, plus the PLY and glTF helpers it uses (`parsePlyHeader`, `readPlyCenters`, `filterPlyRows`, `readGltfAccessor`, `plainGltfFromVrm`, `poseFromBoneOperations`, `skinnedPositions`). No three-vrm, no GLTFLoader, so it runs in a worker and in Node. |
| `gvrm-worker.js` | Module worker that runs `convertGvrmToSplatAvatar` off the main thread for `viewer-glue.js`. |
| `surface-splats.js` | Splat avatars from skinned mesh avatars: `sampleSkinnedSurface` lays flat Gaussian discs over the posed surface, coloured from the base colour texture, each bound to its triangle's barycentric skin-weight blend (exact by construction); `writeGaussianPly` writes them as a 3DGS PLY. `scripts/build-splat-avatar-from-glb.mjs` (`npm run build:splat-avatar-stock`) uses it to make a splat avatar of the stock `default.glb` for docs, screenshots and tests, so none of those need a scan of a real person. |

## Scan-to-avatar creator modules

The `/splat-avatar` creator turns an uploaded full-body splat scan into a splat avatar in the browser and saves it through the normal avatar upload path. It writes the same version 1 format through `format.js` and `binding.js`. See [docs/splat-avatar-creator.md](../../docs/splat-avatar-creator.md).

- `creator-page.js`: the page (upload, orient, crop, rig, save).
- `draw-scheduler.js`: when the creator's scan preview draws (while it changes, a few trailing frames, then idle).
- `context-loss.js`: tells the creator when the browser reclaims the preview's WebGL context, and stays silent when the creator releases that context itself after rigging.
- `rig-from-scan.js`: `prepareScan`, `setOrientation`, `cropScan`, `rigScan`.
- `scan/`: the scan pipeline stages (cameras, pose detection, triangulation, skeleton and proxy fit).
- `consent.js`: the likeness consent text and version the creator shows and the avatars API checks.
- `profile-stage.js`: the stage a saved splat avatar gets on its avatar page and on the page of every agent wearing it (`isSplatAvatarRecord`, `splatStageMarkup`, `mountSplatStage`). It plays the scan in `<agent-3d body=...>` with idle, walk, wave and dance buttons, because `<model-viewer>` would draw only the grey proxy body.

## Using it

The viewer and `<agent-3d>` pick splat avatars up on their own:

```html
<agent-3d src="/avatars/me.splat-avatar.glb"></agent-3d>
<agent-3d src="/avatars/me.gvrm"></agent-3d>
```

Outside the viewer, with any three.js WebGL2 renderer and a GLTFLoader result:

```js
import { attachSplatAvatar } from './runtime.js';

const gltf = await loader.loadAsync(url);
scene.add(gltf.scene);
// stage: the object Spark's renderer joins, normally the scene itself.
const avatar = await attachSplatAvatar(gltf, { renderer, stage: scene });
renderer.setAnimationLoop(() => {
	mixer.update(clock.getDelta());
	avatar.update(); // reads the posed rig, hands Spark one transform per joint
	renderer.render(scene, camera);
});
```

## Tests

```
npx vitest run tests/splat-avatar-math.test.js tests/splat-avatar-format.test.js tests/splat-avatar-sample.test.js tests/splat-avatar-surface.test.js
E2E_PORT=4897 npx playwright test tests/e2e/splat-avatar.spec.js
```

The sample test and the browser check fetch the public gaussian-vrm sample avatars into the gitignored `.cache/splat-avatars/` (`npm run fetch:splat-avatars`). Nothing from that cache is ever committed.
