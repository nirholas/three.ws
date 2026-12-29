# Hair shading

Anisotropic dual highlights and order-independent cutout transparency for card hair, on WebGL2 and WebGPU. It is the `hair` realism feature: on by default with the rest of the stack, off when `resolveRealismOptions(...).hair` is false (`realism="off"`, or a comma list that leaves out `hair`, such as `?realism=sss,eyes`). When off, no patch is added and materials are untouched. Low-power devices keep it (only `sss` drops there), with the transparency fallback described below.

## What it does

- **Feature descriptor:** id `hair-shading`, key `hair`, classes `['hair']`, backends `['webgl', 'webgpu']`, registered in [`features.js`](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/shared/realism/features.js). It patches `MeshPhysicalMaterial` and `MeshStandardMaterial` slots on meshes the registry classes as hair (hair, beard, fur). Eyebrows and eyelashes are skipped by name. Unlit materials (`KHR_materials_unlit`, which load as `MeshBasicMaterial`) receive no light, so a highlight has nothing to modulate and they are left alone. The dancing avatar's `Ch17_hair` is one of these.
- **Highlight:** Kajiya-Kay with two lobes. The primary lobe is white and shifted towards the root (-0.09); the secondary is tinted by the hair colour and shifted towards the tip (+0.22), with exponents 140 and 36. Every directional, point and spot light feeds both lobes, so the highlight is a band across the strands that slides along them as the light or the camera moves. Strand noise stretched along the fibre (180 cycles per metre across, 5 along) jitters the shift (±0.14) and masks the lobes strand by strand (floor 0.3), so the band breaks into fibres. Isotropic noise read as round silver blotches on low-poly caps, where one strand direction covers a whole facet.
- **Environment:** a sheen from the prefiltered radiance three has already sampled for the pixel (`iblRadiance` in `lights_fragment_maps`), weighted by a fibre Fresnel, the strand mask and the tint.
- **Cost-shaped details:** the strand noise is one fetch from a shared 64³ RG8 texture (`hairNoiseTexture()`, seeded xorshift, trilinear, repeat) instead of arithmetic value noise. The two lobe shifts and their normalisation (`inversesqrt(1 + shift²)`) are computed once per pixel, not once per light.
- **Strand direction:** [`hair-direction.js`](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/shared/realism/hair-direction.js) writes a per-vertex `strandTangent` attribute (carried through skinning). It votes on whether the U or V direction runs along the strand from the geometry (the axis closer to vertical on the area-weighted majority of triangles, signed root to tip). Near ties are broken with the streak variance of the alpha or colour texture. Meshes whose UVs give no clear answer fall back to gravity projected onto the surface: the volumetric Wolf3D hair caps shipped here, and meshes with no UVs. A mesh without normals keeps isotropic sheen and logs that at debug level. Results are cached per geometry.
- **Wardrobe tint:** the second lobe uses the live albedo divided by its brightest channel, with a knee at 0.5 linear, so a tint changes it with no recompile and no uniform of its own. Light hair (blonde, red, dyed colours) gets a full-strength tinted lobe. Darker hair keeps its albedo in proportion, because pigment absorbs light that crosses the fibre twice.

## Transparency per renderer and power mode

The viewer passes the live MSAA sample count as `ctx.msaa` (`Viewer._msaaSamples()`: the composer's `multisampling` on WebGL2, 4 or 1 on WebGPU). It re-applies realism when the cinematic pipeline is built after the avatar and when a lost WebGPU device moves a loaded avatar onto WebGL2, so the count is never stale.

| Path | Cutout hair (`map` or `alphaMap`, alpha test above 0) | Opaque hair |
| --- | --- | --- |
| WebGL2, 4 or more samples | Alpha to coverage with alpha resharpened around the cutoff. A blended material (glTF `BLEND`) moves to the opaque pass with depth writes on, so its cards occlude each other with no sorting. | Untouched |
| WebGL2, under 4 samples (low power: 2) | Alpha test 0.35 as before; the material's own blend and depth write stay | Untouched |
| WebGPU, 4 samples | Alpha to coverage on the node material, opaque pass, depth writes on; the original material keeps its blend for removal | Untouched |
| WebGPU, low power (1 sample) | Alpha test as before, blend kept | Untouched |

Removing the feature restores each material's original `alphaToCoverage`, `transparent` and `depthWrite`. No pipeline stage smooths dithered alpha (there is no TAA), so the low-power fallback is the alpha test.

Every hair material on the shipped avatars is either an opaque Wolf3D cap (default, default-idle, realistic-female, realistic-male, selfie-girl) or unlit (dancing-twerk), and the asset catalog has no lit card hair. The coverage path therefore serves uploads. The flags below come from the default avatar's hair converted to textured, blended card hair at runtime, with realism switched through on, hair off, on and off:

```
webgl  msaa=4  on:       a2c=true  transparent=false depthWrite=true  alphaTest=0.35
webgl  msaa=4  hair off: a2c=false transparent=true  depthWrite=false alphaTest=0.35
webgl  msaa=2  on (low power): a2c=false transparent=true depthWrite=false
webgpu msaa=4  on:       MeshPhysicalNodeMaterial a2c=true transparent=false depthWrite=true
webgpu msaa=1  on (low power): MeshPhysicalNodeMaterial a2c=false transparent=true depthWrite=false
```

## WebGPU

[`hair-shading-tsl.js`](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/shared/realism/hair-shading-tsl.js) swaps each slot for a `MeshPhysicalNodeMaterial` built from the original and restored on removal. It uses the node material's own `anisotropy` (rotation chosen from the detected axis) and a `sheenNode` for the tinted lobe. That needs an indexed mesh with normals and UVs, so gravity-axis meshes get the sheen lobe only. The root and tip shift and the strand noise exist on WebGL only, so the WebGL path is the reference look and the WebGPU look is a softer sheen along the strands (compare the two sheets below).
## Why a custom patch, and why no strands

Three's built-in anisotropy needs a tangent frame from UVs and gives a single lobe, which cannot produce the two shifted highlights. Strand generation (hair as geometry, or guide curves expanded on the GPU) is out of scope: every hair asset the platform ships or accepts is cards or caps, a strand system would need its own asset pipeline and authoring path, and its fill cost does not fit a 2% share on phones.

## Evidence

### Turntable (Tesla T4, WebGL2)

Five camera azimuths (-60, -30, 0, 30, 60 degrees) around the head under the viewer's default light, `realism=off` above and `hair` below, each pair rendered in one page from one frozen pose.

| Style | Off | Hair shading |
| --- | --- | --- |
| Long with bangs and ponytail (`default.glb`) | ![off](../images/hair-default-off.png) | ![on](../images/hair-default-on.png) |
| Shoulder-length bob (`selfie-girl.glb`) | ![off](../images/hair-selfie-girl-off.png) | ![on](../images/hair-selfie-girl-on.png) |
| Short (`realistic-male.glb`) | ![off](../images/hair-realistic-male-off.png) | ![on](../images/hair-realistic-male-on.png) |
| Wardrobe tint `#8b4a2b` on the bob | ![off](../images/hair-tint-off.png) | ![on](../images/hair-tint-on.png) |
| WebGPU, the bob | ![off](../images/hair-webgpu-off.png) | ![on](../images/hair-webgpu-on.png) |

What the turntable shows: with shading off the black caps read as smooth, plastic shells with one broad lobe. With it on, thin grey fibre streaks run along each lock, root to tip. They sit where the light grazes the crown and the side panels, and as the camera swings from -60 to +60 degrees they move from the near temple across the crown to the far side, staying aligned with the strands rather than with the view. Edges stay as soft as the off frames, and nothing pops or re-sorts between angles. On the tinted bob the secondary band takes the copper colour and brightens the locks without washing them out. The face, shirt and glasses do not change: the bottom quarter of each frame differs by 0.000 to 0.054 / 255 on the default avatar (0.005 to 0.135 on the longer styles, whose ends reach that band). Whole-frame mean differences are 0.6 to 1.1 / 255 (default), 0.7 to 1.5 (bob), 1.3 to 1.6 (short) and 1.4 to 2.3 (tinted). On low power (MSAA 2) the hair keeps the alpha test and its own blend, as the table above says.

### Frame time (Tesla T4)

One Tesla T4, the default avatar, `off` against `hair` alternated in one page (ABBA, paired per round).

| Backend | Frame (off) | Paired hair delta, separate runs | Paired in-page sessions (9 rounds a context) |
| --- | --- | --- | --- |
| WebGL2 | 1.0 to 1.1 ms | -4.9%, +1.1%, +1.9% (-50, +12.5, +21.2 µs) | +1.15% (36 pairs), +2.65% (45), +2.07% (54) |
| WebGPU | 0.8 to 0.9 ms | -5.2%, -5.4% | +1.95% (36 pairs), -1.57% (54) |

The feature costs about 20 µs per frame on WebGL2, which is around 2% of this near-empty one-avatar test frame and 0.1% of a 60 Hz frame. The per-context noise is about ±1.2 points, so on WebGPU the cost is below what the bench can resolve. WebGPU needs at least 16 rounds for the first-frame cost to settle.
