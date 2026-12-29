# @three-ws/splat-scan

Two tools for Gaussian splat avatars:

- **Scan to avatar.** Takes a Gaussian splat scan of one standing person and produces a rigged avatar: a GLB with a skeleton, a plain body mesh and the original splats, each bound to the bones. Runs in the browser.
- **Mesh to splats.** Covers the surface of a skinned mesh (up to 256 joints) with splats that keep its bone weights. Runs in the browser and in Node.

Both write the same file format, and `attachSplatAvatar` plays it in a three.js scene.

There is no server part. The scan stays in the browser.

## Install

```bash
npm install @three-ws/splat-scan three @sparkjsdev/spark @mediapipe/tasks-vision
```

[Spark](https://sparkjs.dev) (2.5 or a later 2.x) decodes and draws the splats. MediaPipe is needed only for scans, to find the pose.

The package is plain ES modules. In a browser, use a bundler that understands `new Worker(new URL('./file.js', import.meta.url))`. Vite 8 works without any settings.

## Scan to avatar

You need three things:

1. **A scan** as `.ply`, `.spz`, `.splat` or `.sog`, showing one whole person, standing with straight legs, in an A-pose (arms about 45 degrees out) or T-pose. A floor in the scan is fine.
2. **A pose model.** Google hosts MediaPipe's Pose Landmarker (about 30 MB for the heavy version used below).
3. **A template body**, which is not part of this package. See [The template body](#the-template-body).

```js
import * as vision from '@mediapipe/tasks-vision';
import { createPoseDetector, describeScanError, disposeScan, prepareScan, rigScan } from '@three-ws/splat-scan';

export async function avatarFromScan(file) {
	let detector, scan;
	try {
		detector = await createPoseDetector({
			vision,
			wasmUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm',
			modelUrl: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task',
		});
		scan = await prepareScan(file); // a File from an <input type="file">
		const { glb } = await rigScan(scan, { detector, templateUrl: '/template-body.glb' });
		return new Blob([glb], { type: 'model/gltf-binary' });
	} catch (err) {
		const { title, detail, fix } = describeScanError(err);
		throw new Error(`${title}. ${detail} ${fix}`, { cause: err });
	} finally {
		if (scan) disposeScan(scan);
		detector?.close();
	}
}
```

Between the two calls you can correct the guesses, for example from a preview:

```js
setOrientation(scan, { turnDeg: 90, flipped: false });
cropScan(scan, { min: [-0.6, 0, -0.4], max: [0.6, 1.9, 0.4] }, { removeFloor: true });
```

The box is in metres with the floor at y = 0 and the person at the origin. A person who measures under 1.0 or over 2.4 units is taken to be in other units and scaled to 1.7 m. This also happens to a small child in a scan that is in metres.

### How it works

1. Find the floor and the person, and stand the scan upright.
2. Crop to a box, drop the floor, faint splats, and everything not connected to the person.
3. Render 12 views around the person and find the pose in each one.
4. Combine the views into 3D joints, ignoring views that disagree. If fewer than 3 views show a person, try again upside down.
5. Check that the pose can be rigged.
6. Fit the template's skeleton and surface to the scan, then give every splat the bone weights of the nearest point on that surface. This runs in a worker when one is available.

A scan that fails a check is refused with a `ScanError` instead of giving a bad avatar.

### The template body

A skinned GLB whose skin the avatar inherits. It must:

- stand in an A-pose, facing +Z, feet on y = 0
- use Mixamo bone names (`mixamorig:Hips`, `mixamorig:LeftArm` and so on), with at least hips, neck, head, and on each side shoulder, arm, forearm, hand, upper leg, leg and foot
- have the hips as the only joint without a parent joint (no `Root` joint above them)
- have joints that are moved only: no rotation, scale or matrix on a joint or on anything above it
- have one mesh called `Body`, or else its first skinned mesh is used; only its first primitive is read
- be uncompressed (no Draco or meshopt)

`parseTemplate(bytes)` throws and says which rule a file breaks. The licence of your avatars includes the licence of the template you choose.

`test/helpers/body.js` in the repository builds a crude one from tubes. It is good enough to try the code, not to look at.

## Mesh to splats

This Node script turns a skinned GLB into a splat avatar. Save it as `mesh-to-splats.mjs` and run `node mesh-to-splats.mjs character.glb avatar.glb`:

```js
import { readFile, writeFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { bakeSkinnedSurface, sampleSkinnedSurface, writeGaussianPly, writeSplatAvatarGlb } from '@three-ws/splat-scan';

const glb = new Uint8Array(await readFile(process.argv[2]));
const { scene } = await new GLTFLoader().parseAsync(glb.buffer, '');
scene.updateMatrixWorld(true);

const meshes = [];
scene.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
const { bones } = meshes[0].skeleton;
const parts = meshes.map((mesh) => {
	const { positions, skinJoints, skinWeights, index } = bakeSkinnedSurface([mesh], bones);
	const { r, g, b } = mesh.material.color.clone().convertLinearToSRGB();
	return { positions, index, joints: skinJoints, weights: skinWeights, color: [r, g, b, 1] };
});

const splats = sampleSkinnedSurface({ parts, count: 100_000 });
await writeFile(process.argv[3], new Uint8Array(writeSplatAvatarGlb({
	glb,
	splatBytes: writeGaussianPly(splats),
	joints: splats.joints,
	weights: splats.weights,
	restMatrices: Float32Array.from(bones.flatMap((bone) => bone.matrixWorld.elements)),
})));
```

It suits a GLB with one skin. `restMatrices` records the pose the splats were made in. Colours come from the material. For textures, give each part `uvs` and a `sampleTexel(u, v)` function that returns sRGB red, green, blue and alpha from 0 to 1. In Node, three.js cannot load a GLB with embedded textures, so do that in a browser.

`writeGaussianPly(splats)` alone gives an ordinary 3DGS PLY.

## Play an avatar

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { attachSplatAvatar } from '@three-ws/splat-scan';

const gltf = await new GLTFLoader().loadAsync('avatar.glb');
scene.add(gltf.scene);
const avatar = await attachSplatAvatar(gltf, { renderer, stage: scene });

renderer.setAnimationLoop(() => {
	// Move the bones here, with an AnimationMixer or by hand.
	avatar.update();
	renderer.render(scene, camera);
});
```

It needs a `WebGLRenderer`. The avatar opens in the template's rest pose, not the pose of the scan. Bones have the canonical names of [`@three-ws/retarget`](https://www.npmjs.com/package/@three-ws/retarget) (`Hips`, `LeftArm`), which can put animation clips on them. Other glTF viewers open the same file and show the plain body mesh.

## API

### Scan to avatar (browser)

| Function | |
| --- | --- |
| `prepareScan(input, { onStep })` | Decodes and orients a `File`, `Blob` or `{ name, bytes }`, and proposes a crop. Returns the scan state. |
| `setOrientation(scan, { turnDeg, flipped })` | Turns or flips the scan, and resets the crop. |
| `cropScan(scan, { min, max }, { removeFloor })` | Sets the crop box. Returns `{ keep, kept, removed, bounds }`. |
| `rigScan(scan, { detector, templateUrl, source, onStep })` | Makes the avatar. `source` is an optional `{ name, licence, url }` stored in the file. |
| `disposeScan(scan)` | Frees the decoded splats. |
| `createPoseDetector({ vision, wasmUrl, modelUrl, timeoutMs })` | Loads MediaPipe, on the GPU if possible. Close it when done. |
| `describeScanError(err)` | `{ code, title, detail, fix }` for any error. |
| `canonicalMatrix(scan)`, `filterPackedSplats(SPARK, packed, keep)` | For drawing a preview: the matrix that stands the scan upright, and the cropped splats (`scan.SPARK`, `scan.scan.packed`, `scan.crop.keep`). |

`rigScan` returns `glb` (ArrayBuffer), `thumbnail` (PNG data URL), `views` (four JPEG data URLs), `quality` (per stage an object with a `score` from 0 to 1, and `overall`, the lowest of them), `splatCount`, `pose` (`'A'` or `'T'`), `height`, `landmarks`, `matrix` and `detections`.

`onStep(step, info)` reports the steps in `PREPARE_STEPS` and `RIG_STEPS`. For `render` and `detect`, `info` is `{ done, total }`.

You can bring your own pose detector: an object whose `detect(canvas)` returns `{ people, landmarks }`, where `landmarks` is `null` or 33 points `{ x, y, visibility, presence }` in the order of `POSE_LANDMARKS`, with x and y from 0 to 1 from the top left.

Limits, exported as constants:

| | |
| --- | --- |
| `MAX_SCAN_BYTES` | 600 MB file |
| `MAX_SCAN_SPLATS` | 12,000,000 splats in the file. Checked before decoding, except for `.sog`, where the count is known only afterwards. |
| `MIN_SUBJECT_SPLATS` | 20,000 splats on the person |
| `MAX_SUBJECT_SPLATS` | 1,500,000 splats on the person |

### Mesh to splats

| Function | |
| --- | --- |
| `bakeSkinnedSurface(meshes, bones)` | Vertices, bone weights and index of three.js skinned meshes in their current pose. |
| `sampleSkinnedSurface({ parts, count, seed, discScale, thickness, opacity })` | Spreads `count` flat splats evenly over the parts. The same seed gives the same splats. |
| `writeGaussianPly(splats)` | Those splats as a 3DGS PLY. |
| `computeSplatBindingFromMesh(centers, skinnedMesh)` | Bone weights for splats you already have, from the nearest point on a skinned mesh. |

### File and player

| Function | |
| --- | --- |
| `writeSplatAvatarGlb({ glb, splatBytes, joints, weights, restMatrices, splatMatrix, skin, source })` | Adds splats (SPZ or PLY) and their bone weights to a skinned GLB. |
| `parseSplatAvatarGlb(bytes)`, `isSplatAvatarGlb(bytes)`, `hasSplatAvatarExtension(json)` | Read and check such a file. |
| `attachSplatAvatar(gltf, { renderer, stage, lowPower, maxSplats, onDirty })` | Plays one. Returns `{ update, dispose, setRenderer, setMouthOpen, bones, mesh, count, capped, ... }`. `lowPower` keeps the 150,000 most visible splats, `maxSplats` as many as you say. |

The file is a GLB with one extra extension, `THREEWS_splat_avatar`. Its fields are described at the top of `src/format.js`.

### Single stages

These run in Node too: `readPlyCenters`, `estimateOrientation`, `refineOrientationFromLandmarks`, `turnFrame`, `flipFrame`, `defaultCropBox`, `computeKeepMask`, `keptCanonicalCenters`, `ringCameras`, `makeCamera`, `project`, `triangulateLandmarks`, `checkPose`, `parseTemplate`, `loadTemplate`, `fitSkeleton`, `fitBody`. Each is documented in its source file, and `test/pipeline.test.js` runs them in order.

## People

A body scan is personal data. Get the person's consent before you make or share an avatar of them.

## Tests

```bash
npm install
npm test

npx playwright-core install chromium
npm run test:browser
```

The browser test decodes, rigs, writes and plays a made-up person in headless Chromium. It takes several minutes without a GPU. Its pose detector is a stand-in, so MediaPipe's accuracy on real scans is not tested here.

## Licences

This package is Apache-2.0. See [LICENSE](./LICENSE).

| Used with it | Licence |
| --- | --- |
| three, three-mesh-bvh, fflate, @sparkjsdev/spark | MIT |
| @three-ws/retarget, @mediapipe/tasks-vision | Apache-2.0 |
| MediaPipe Pose Landmarker model (downloaded by your page) | Apache-2.0. Its [model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20BlazePose%20GHUM%203D.pdf) rules out surveillance and identity recognition. |
