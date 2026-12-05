# Hair shading (order 892)

Anisotropic dual highlights and order-independent cutout transparency for card hair, on WebGL2 and WebGPU. It is the `hair` realism feature: off unless `resolveRealismOptions(...).hair` is true (`<agent-3d realism="hair">` or `?realism=hair`). When off, no patch is added and materials are untouched.

## What it does

- Feature descriptor: id `hair-shading`, key `hair`, classes `['hair']`, backends `['webgl', 'webgpu']`, registered in `src/shared/realism/features.js`. It patches `MeshPhysicalMaterial` and `MeshStandardMaterial` slots on meshes the registry classes as hair (hair, beard, fur). Eyebrows and eyelashes are skipped by name.
- Highlight: Kajiya-Kay with two lobes. The primary lobe is white and shifted towards the root, the secondary is tinted by the hair colour and shifted towards the tip. A small per-card jitter on the shift breaks up the sheet-like look. Direct lights (directional, point, spot, sun) and the environment map both feed the lobes. For the environment the normal is taken on the fibre ring, bent towards the viewer and shifted along the strand per lobe before `getIBLRadiance`.
- Strand direction: `src/shared/realism/hair-direction.js` writes a per-vertex `strandTangent` attribute (carried through skinning). It votes on whether the U or V direction runs along the strand from the geometry, breaks near ties with the streak variance of the alpha or colour texture, and falls back to gravity for meshes whose UVs give no clear answer (the volumetric hair meshes shipped here) or that have none. A mesh without normals keeps isotropic sheen.
- Transparency: with 4 or more MSAA samples the material uses alpha-to-coverage with resharpened alpha, so overlapping cards need no sorting. Without MSAA (low-power mode, no antialias) the existing alpha test stays. The viewer passes `ctx.msaa`; removing the feature restores the original `alphaToCoverage` value.
- Wardrobe tint: the second lobe uses the live `material.color` normalised to its brightest channel, so a tint changes it with no recompile.

## WebGPU

`hair-shading-tsl.js` swaps each slot for a `MeshPhysicalNodeMaterial` built from the original and restored on removal. It uses the node material's own `anisotropy` (rotation chosen from the detected axis) and a `sheenNode` for the tinted lobe. That needs an indexed mesh with normals and UVs, so gravity-axis meshes get the sheen lobe only. The root/tip shift and the jitter exist on WebGL only; the WebGL path is the reference look. This path is covered by unit tests and has not been run on a real WebGPU adapter.

## Why a custom patch, and why no strands

Three's built-in anisotropy needs a tangent frame from UVs and gives a single lobe, which cannot produce the two shifted highlights. Strand generation (hair as geometry) is out of scope: the platform ships hair cards.

## Evidence

`node scripts/realism-hair-shots.mjs --name hair-t2 --angles 0` (headless SwiftShader, WebGL2): `docs/realism/img/hair-default-off.png` and `hair-default-on.png`. Whole-frame mean absolute difference 3.8 / 255, bottom quarter of the frame 0.135 (the body is untouched), no console errors.

Headless frame times are noise at this load. The remaining measurement needs a GPU: `node scripts/realism-bench.mjs --adapter hardware --variants off,hair --frames 40` (budget: at most 2%).
