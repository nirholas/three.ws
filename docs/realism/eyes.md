# Eye shading

Avatar eyes get real depth: the iris sits under a refractive cornea, a limbal ring darkens its edge, the lids shade the eyeball and follow the blink, and a wet line catches light along the lower lid. Gated by `resolveRealismOptions(...).eyes` (the `eyes` key of the `realism` option; `realism="off"` and avatars without an eye mesh are untouched).

Code: [src/shared/realism/eye-shading.js](../../src/shared/realism/eye-shading.js) (descriptor `id: 'eye-shading'`, `key: 'eyes'`, classes `eye`, backends `webgl` and `webgpu`), [eye-iris.js](../../src/shared/realism/eye-iris.js) (iris detector and table), [eye-driver.js](../../src/shared/realism/eye-driver.js) (per-frame blink and head-up), [eye-shading-tsl.js](../../src/shared/realism/eye-shading-tsl.js) (WebGPU twin). Tests: `tests/realism-eye-iris.test.js`, `tests/realism-eye-shading.test.js`.

## Technique

- Iris parallax. The view ray is refracted at the cornea (ior 1.376) and followed 2.5 mm into the eye (iris depth over a 5.9 mm iris diameter), then converted to a UV shift with the surface Jacobian from `dFdx/dFdy` of view position and UV. The depth is scaled by the iris radius in UV, so it needs no model scale. The iris disc is composited over the sclera, sampled with `textureGrad` so the seam does not mip-bleed.
- Limbal ring: a smoothstep band at the iris edge, strength 0.5.
- Flat-sclera veins: noise ridges plus rim shading and 8% desaturation, only where the texture's white is unpainted (`flatSclera`).
- Lid occlusion: the eyeball normal against the head's up axis (head bone Y while it stays near the avatar's up, else the root's up), in view space. The upper lid edge moves with the avatar's `eyeBlinkLeft/Right` weight, so occlusion follows the blink.
- Wet line: a specular boost at the lower lid, only when the avatar has blink morphs (a lid region exists).
- WebGL2 uses `addMaterialPatch` (`onBeforeCompile`); shared glTF materials are cloned per eye mesh. WebGPU swaps in a `MeshPhysicalNodeMaterial` with the same shading as TSL nodes.

## Iris detection and fallback

`detectIris` reads the base-colour texture (128 px canvas read, cached per texture). The dark/light threshold is the midpoint of the 1st and 75th luma percentile. 96 rays march inward from the edge to the first dark pixel, which ignores a painted highlight. Radius is the median ray length, centre the median of opposite-ray midpoints. A result is rejected when the rays disagree (spread 0.12 or more), the radius is outside 0.03 to 0.33, or the centre is outside 0.25 to 0.75.

Fallback order: detected from the texture, then `IRIS_TABLE` by material name, then no iris effects for that avatar (lid occlusion only, one debug log line). The test suite fails if the detector drifts from the table.

| Template (eye material) | cx | cy | radius | flat sclera |
| --- | --- | --- | --- | --- |
| default (`Wolf3D_Eye`) | 0.50 | 0.49 | 0.195 | no |
| parametric (`Parametric_Eyes`) | 0.50 | 0.50 | 0.077 | yes |
| MHR (`MHR_Eye`) | 0.50 | 0.50 | 0.077 | yes |

## Screenshots

`scripts/realism-eyes-shots.mjs` renders the same eyes at three camera azimuths (-40, 0, 40 degrees), off then on. Default template, left to right -40, 0, 40:

- Off: ![eyes off](img/eyes-default-off.png)
- On: ![eyes on](img/eyes-default-on.png)

Mean absolute difference eyes vs off on the default template (WebGL2, headless SwiftShader): 0.797, 1.018 and 0.854 of 255 at -40, 0 and 40 degrees, 0 console errors.

## Verification status

- WebGL2: verified in a real browser as above.
- WebGPU: the TSL twin is written but was not rendered live. The SwiftShader WebGPU adapter on the build machine lost its device during readback ("A valid external Instance reference no longer exists") under a load average above 30. Proof: `node scripts/realism-eyes-shots.mjs --backend webgpu --variants off,eyes`.
- Cost: headless SwiftShader frame times are noise. On a hardware GPU run `node scripts/realism-bench.mjs --adapter hardware --variants off,eyes --frames 40` and record the delta here.
