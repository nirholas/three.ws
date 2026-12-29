# Eye shading

Avatar eyes get real depth: the iris sits under a refractive cornea, a limbal ring darkens its edge, the lids shade the eyeball and follow the blink, and a wet line catches light along the lower lid. Gated by `resolveRealismOptions(...).eyes` (the `eyes` key of the `realism` option; `realism="off"` and avatars without an eye mesh are untouched).

Code: [eye-shading.js](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/shared/realism/eye-shading.js) (descriptor `id: 'eye-shading'`, `key: 'eyes'`, classes `eye`, backends `webgl` and `webgpu`), [eye-iris.js](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/shared/realism/eye-iris.js) (iris detector and table), [eye-driver.js](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/shared/realism/eye-driver.js) (per-frame blink and head-up), [eye-shading-tsl.js](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/shared/realism/eye-shading-tsl.js) (WebGPU twin).

## Technique

- Iris parallax. The view ray is refracted at the cornea (ior 1.376) and followed 2.5 mm into the eye (iris depth over a 5.9 mm iris diameter), then converted to a UV shift with the surface Jacobian from `dFdx/dFdy` of view position and UV. The depth is scaled by the iris radius in UV, so it needs no model scale. The iris disc is composited over the sclera, sampled with `textureGrad` so the seam does not mip-bleed.
- Limbal ring: a smoothstep band at the iris edge, strength 0.5.
- Flat-sclera veins: noise ridges plus rim shading and 8% desaturation, only where the texture's white is unpainted (`flatSclera`).
- Lid occlusion: the eyeball normal against the head's up axis (head bone Y while it stays near the avatar's up, else the root's up), in view space. The upper lid edge moves with the avatar's `eyeBlinkLeft/Right` weight, so occlusion follows the blink.
- Wet line: a specular boost at the lower lid, only when the avatar has blink morphs (a lid region exists).
- Uncovered sclera: where the iris slides off its painted disc, the sclera there is read radially from a ring just outside the iris, 1.08 iris radii plus two pixel footprints (`SCLERA_FILL_FOOTPRINTS`). At grazing angles the texture is read several mip levels down; a ring at a fixed 1.08 radii still blended in the dark iris edge and smeared it into a grey band beside the iris.
- WebGL2 uses `addMaterialPatch` (`onBeforeCompile`); shared glTF materials are cloned per eye mesh. WebGPU swaps in a `MeshPhysicalNodeMaterial` with the same shading as TSL nodes.

## Iris detection and fallback

`detectIris` reads the base-colour texture (128 px canvas read, cached per texture). The dark/light threshold is the midpoint of the 1st and 75th luma percentile. 96 rays march inward from the edge to the first dark pixel, which ignores a painted highlight. Radius is the median ray length, centre the median of opposite-ray midpoints. A result is rejected when the rays disagree (spread 0.12 or more), the radius is outside 0.03 to 0.33, or the centre is outside 0.25 to 0.75.

Fallback order: detected from the texture, then `IRIS_TABLE` by material name, then no iris effects for that avatar (lid occlusion only, one debug log line).

| Template (eye material) | cx | cy | radius | flat sclera |
| --- | --- | --- | --- | --- |
| default (`Wolf3D_Eye`) | 0.50 | 0.49 | 0.195 | no |
| parametric (`Parametric_Eyes`) | 0.50 | 0.50 | 0.077 | yes |
| MHR (`MHR_Eye`) | 0.50 | 0.50 | 0.077 | yes |

## Screenshots

Rendered on a Tesla T4 in Chromium with the hardware adapter, at three camera azimuths, off then on, from one frozen pose with every morph weight reset to neutral, so the only difference between the two rows is the eye shading. Left to right: -40, 0 and 40 degrees.

| Template | Off | On |
| --- | --- | --- |
| Default (Wolf3D), WebGL2 | ![default off](../images/eyes-default-off.png) | ![default on](../images/eyes-default-on.png) |
| Default, WebGPU | | ![default on, WebGPU](../images/eyes-default-webgpu-on.png) |
| Default, half blink (0.55), WebGL2 | | ![default half blink on](../images/eyes-default-blink-on.png) |
| Parametric, WebGL2 | ![parametric off](../images/eyes-parametric-off.png) | ![parametric on](../images/eyes-parametric-on.png) |
| Parametric, WebGPU | | ![parametric on, WebGPU](../images/eyes-parametric-webgpu-on.png) |
| MHR, WebGL2 | ![MHR off](../images/eyes-mhr-off.png) | ![MHR on](../images/eyes-mhr-on.png) |

The parametric eye at three times the size, off (top) and on (bottom), at -40, 0 and 40 degrees. At the side angles the iris slides towards the camera and rounds out under the cornea, the limbal ring darkens its edge, and the sclera it uncovers stays clean:

![parametric close-up](../images/eyes-parametric-zoom.png)

Mean absolute difference, eyes against off, of 255, at -40 / 0 / 40 degrees.

| Template | WebGL2 | WebGPU |
| --- | --- | --- |
| Default | 1.583 / 1.963 / 1.610 | 1.232 / 1.479 / 1.158 |
| Default, half blink | 1.158 / 1.512 / 1.280 | 1.309 / 1.697 / 1.440 |
| Parametric | 0.562 / 0.761 / 0.250 | 0.564 / 0.788 / 0.278 |
| MHR | 0.914 / 1.561 / 0.854 | 0.823 / 1.216 / 0.708 |
| `parametric-base` (no eye texture) | 0.086 / 0.205 / 0.087 | 0.112 / 0.263 / 0.109 |

`/avatars/parametric-base.glb` is the untextured base mesh: its eye material has no base-colour map, so there is no iris to find and only lid occlusion applies (the fallback this page describes).

## Frame cost

Measured on the same T4 in interleaved rounds: one page, one frozen pose, `setRealism` alternating off and eyes in ABBA order, each sample 400 back-to-back frames drained by a pixel readback, default avatar at 960x640. The number to quote is the median of the per-round paired differences; the bootstrap 95% interval is over 10,000 resamples of those pairs.

| Backend | Rounds | Off, median ms/frame | Eyes, paired median | 95% interval |
| --- | --- | --- | --- | --- |
| WebGL2 | 40 | 1.313 | +5.8 us (+0.4%) | -0.9% to +1.9% |
| WebGL2 | 100 | 2.077 | +0.0 us (0.0%) | -0.5% to +0.8% |
| WebGPU | 40 | 0.669 | +6.7 us (+1.0%) | -0.6% to +3.7% |
| WebGPU | 100 | 0.674 | -4.3 us (-0.6%) | -2.9% to +0.1% |

The budget is 2% and both backends sit inside it. The two WebGL2 runs differ in their `off` level because frame time varied during the second run; the pairing cancels that, which is why it is the figure to read.

Where the time goes, from an interleaved probe on the T4: the eye draws themselves cost about 116 us per frame with realism off, because the default avatar's eyes carry 67 morph targets. The driver's per-frame uniform update allocates nothing; the shading adds a handful of texture reads to two small meshes.

## Verification

- Blink: the occlusion follows each side's `eyeBlink` weight (the half-blink row above). Look-at turns the eyeballs with their bones and `eyeLook*` morphs, which the eye shading neither reads nor writes; the parallax is worked out in the eye surface's own frame, so it moves with the eye.
- Avatars without an eye mesh and `realism="off"` are untouched: the patch only attaches to meshes the skin mask classifies as `eye`.
- Cost: inside the 2% budget on both backends (Frame cost above).
