# Skin micro-detail (order 890)

Pore-scale detail normal, cavity and specular occlusion on avatar skin, on WebGL2 and WebGPU. It is the `skinDetail` realism feature: on by default with the rest of the stack, off when `resolveRealismOptions(...).skinDetail` is false (`realism="off"`, or a comma list that leaves out `skin-detail`, such as `?realism=sss,eyes`). When off, no patch is added and materials are untouched.

## What it does

- Feature descriptor: id `skin-detail`, key `skinDetail`, classes `['skin']`, backends `['webgl', 'webgpu']`. It is registered in `src/shared/realism/features.js` and patches only materials the skin mask marks as skin. `MeshPhysicalMaterial` and `MeshStandardMaterial` are supported.
- Map: `src/shared/realism/assets/skin-micro-detail.webp`, 512 px, seamless. R and G are the tangent-space normal XY, B is the cavity. It is procedural (see `scripts/generate-skin-detail-map.mjs`, deterministic, no external licence) and loaded once, shared by every skin material. Detail strength stays 0 until the image has loaded.
- WebGL: a chained `addMaterialPatch` (id `skin-detail`). The vertex stage passes position, normal and UV. The fragment stage perturbs the normal after `normal_fragment_maps` in a screen-derivative tangent frame (no tangents needed, so it works on any glTF) and multiplies direct and indirect specular by `cavity^2`, with a mild darkening of indirect diffuse, after `aomap_fragment`.
- WebGPU: `skin-detail-tsl.js` builds the same graph as TSL nodes. A plain `MeshPhysicalMaterial` loses custom nodes when the renderer converts it, so the skin slot is swapped for a `MeshPhysicalNodeMaterial` copied from the original (`normalNode`, `aoNode`). The original is kept on the mesh and restored when the feature is switched off.

## Scale tuning

The tile is calibrated in world metres (`TILE_METERS = 0.064`), so pores are the same size on any avatar. `measureUvDensity` samples up to 60,000 triangles and reads UV units per metre, the p90/p10 density spread and the share of collapsed UVs. Skinned rigs with quantised geometry are measured through `getVertexPosition` and the world matrix. UV mode is used when UVs are usable. Triplanar mode (three samples weighted by `pow(abs(n), 4)`) is used when there are no UVs, more than 25% are collapsed, or the density spread is above 8. Detail fades out with the screen-space texel footprint (`1 - smoothstep(4, 10, footprint)`), so it never aliases at distance.

## Regenerating the map

```
node scripts/generate-skin-detail-map.mjs          # write
node scripts/generate-skin-detail-map.mjs --check  # exit 1 if the committed file differs
```

## Evidence

Screenshots come from `node scripts/skin-detail-shots.mjs --variants off,skinDetail --dist 0.3` (headless SwiftShader, WebGL2). The script loads the avatar once, freezes the clip at time 0, and switches `setRealism` in place so both frames share one pose: `docs/realism/img/skin-detail-closeup-off.png` and `skin-detail-closeup-skinDetail.png` (camera 0.3 m from the eyes, 900x900).

Measured on that pair: 227,674 of 810,000 pixels differ (28.1%, max channel-sum delta 126), and 0 of them are on the transparent background, so the change stays on the skin. At 3.2 m (full body) the detail has faded out and the frames are identical (0 pixels differ), which is the intended distance behaviour: a pore cell is about 1 mm, so it needs a camera within roughly 0.5 m at 900 px to resolve.

Console errors during the run: 0.

Headless frame times are noise: the machine has no GPU and a load average above 20, and a 10 frame pair measured 3182 ms (off) against 2916 ms (skinDetail). Treat that as no measurement. The off path is unchanged by construction (no patch, original hooks kept, pinned in `tests/realism-skin-detail.test.js`).

Remaining step, needs a GPU: `node scripts/realism-bench.mjs --adapter hardware --variants off,skinDetail --frames 40`. WebGPU rendering of the node graph is verified at graph-construction time in node tests only.
