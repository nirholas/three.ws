# Hair shading (order 892)

Anisotropic dual highlights and order-independent cutout transparency for card hair, on WebGL2 and WebGPU. It is the `hair` realism feature: on by default with the rest of the stack, off when `resolveRealismOptions(...).hair` is false (`realism="off"`, or a comma list that leaves out `hair`, such as `?realism=sss,eyes`). When off, no patch is added and materials are untouched.

## What it does

- Feature descriptor: id `hair-shading`, key `hair`, classes `['hair']`, backends `['webgl', 'webgpu']`, registered in `src/shared/realism/features.js`. It patches `MeshPhysicalMaterial` and `MeshStandardMaterial` slots on meshes the registry classes as hair (hair, beard, fur). Eyebrows and eyelashes are skipped by name.
- Highlight: Kajiya-Kay with two lobes. The primary lobe is white and shifted towards the root, the secondary is tinted by the hair colour and shifted towards the tip. Strand noise stretched along the fibre (180 cycles per metre across, 5 along) jitters the shift and masks the lobes strand by strand, so the highlight reads as fibres. Isotropic noise read as round silver blotches on low-poly caps, where one strand direction covers a whole facet. Direct lights (directional, point, spot, sun) and the environment map both feed the lobes. For the environment the normal is taken on the fibre ring, bent towards the viewer and shifted along the strand per lobe before `getIBLRadiance`.
- Strand direction: `src/shared/realism/hair-direction.js` writes a per-vertex `strandTangent` attribute (carried through skinning). It votes on whether the U or V direction runs along the strand from the geometry, breaks near ties with the streak variance of the alpha or colour texture, and falls back to gravity for meshes whose UVs give no clear answer (the volumetric hair meshes shipped here) or that have none. A mesh without normals keeps isotropic sheen.
- Transparency: with 4 or more MSAA samples the material uses alpha-to-coverage with resharpened alpha, so overlapping cards need no sorting. Without MSAA (low-power mode, no antialias) the existing alpha test stays. The viewer passes `ctx.msaa`; removing the feature restores the original `alphaToCoverage` value.
- Wardrobe tint: the second lobe uses the live albedo divided by its brightest channel, with a knee at 0.5 linear, so a tint changes it with no recompile. Light hair (blonde, red, dyed colours) gets a full-strength tinted lobe. Darker hair keeps its albedo in proportion, because pigment absorbs light that crosses the fibre twice. Before the knee, dark grey hair got a secondary lobe as bright as blonde hair's and turned silver.

## WebGPU

`hair-shading-tsl.js` swaps each slot for a `MeshPhysicalNodeMaterial` built from the original and restored on removal. It uses the node material's own `anisotropy` (rotation chosen from the detected axis) and a `sheenNode` for the tinted lobe. That needs an indexed mesh with normals and UVs, so gravity-axis meshes get the sheen lobe only. The root/tip shift and the jitter exist on WebGL only; the WebGL path is the reference look. This path is covered by unit tests and has not been run on a real WebGPU adapter.

## Why a custom patch, and why no strands

Three's built-in anisotropy needs a tangent frame from UVs and gives a single lobe, which cannot produce the two shifted highlights. Strand generation (hair as geometry) is out of scope: the platform ships hair cards.

## Evidence

`node scripts/realism-hair-shots.mjs --name hair-default --angles 0` (headless SwiftShader, WebGL2), saved as `docs/realism/img/hair-default-off.png` and `hair-default-on.png`: whole-frame mean absolute difference 0.71 / 255, bottom quarter of the frame 0.054 (the body is untouched), no console errors. The first tuning measured 3.8 / 255 and turned the default avatar's black hair silver. The strand noise, the tint knee and lobe strengths lowered to 0.05 / 0.03 (direct) and 0.012 / 0.016 (environment) keep it black with a fibre sheen (2026-12-05, order 899).

Headless frame times are noise at this load. The remaining measurement needs a GPU: `node scripts/realism-bench.mjs --adapter hardware --variants off,hair --frames 40` (budget: at most 2%).
