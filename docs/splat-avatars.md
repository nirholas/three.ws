# Splat avatars: animated Gaussian-splat bodies

A splat avatar is a photoreal Gaussian-splat body that the three.ws viewer animates with the same clips as any GLB avatar: idle, walk, wave and the talk state. It loads anywhere a GLB avatar loads, including `<agent-3d src="...">`, and it renders through [Spark](https://github.com/sparkjsdev/spark) (MIT), the only splat renderer in this codebase.

```html
<script type="module" src="https://three.ws/agent-3d.js"></script>
<agent-3d src="https://example.com/me.splat-avatar.glb"></agent-3d>
<agent-3d src="https://example.com/me.gvrm"></agent-3d>
```

Two inputs are accepted:

- **`.glb` with the `THREEWS_splat_avatar` extension**, the canonical format below. The `/splat-avatar` creator ([splat-avatar-creator.md](splat-avatar-creator.md)) writes it from a scan.
- **`.gvrm`**, the container of the MIT [gaussian-vrm](https://github.com/naruya/gaussian-vrm) project. The viewer converts it to the canonical format in a Web Worker before loading. The reader is a clean-room implementation ([src/splat-avatar/gvrm.js](../src/splat-avatar/gvrm.js)); no gaussian-vrm code or assets are vendored.

Code: [src/splat-avatar/](../src/splat-avatar/) ([README](../src/splat-avatar/README.md)).

## The canonical format: `THREEWS_splat_avatar`, version 1

One GLB holds a skinned proxy body (rig, skin, mesh) and the splat payload, so it fits the one-object-per-avatar storage and still opens in any glTF tool, which shows the proxy mesh. The extension is listed in `extensionsUsed` and never in `extensionsRequired`.

```json
"extensions": {
  "THREEWS_splat_avatar": {
    "version": 1,
    "splats": { "bufferView": 7, "mimeType": "application/x-ply", "count": 97392 },
    "skin": 0,
    "joints": 8,
    "weights": 9,
    "restMatrices": 10,
    "splatMatrix": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    "binding": { "style": "bone4", "source": "gvrm-vertex" },
    "source": { "name": "sample7.gvrm", "licence": "MIT", "url": "https://..." }
  }
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `version` | yes | `1`. A reader refuses any other value instead of guessing; a breaking change bumps it. |
| `splats.bufferView` | yes | The payload bytes, in the GLB BIN chunk. |
| `splats.mimeType` | yes | `application/x-ply` (3DGS binary little-endian PLY) or `application/x-spz`. |
| `splats.count` | yes | Splats in the payload. Must equal the payload's own header count. |
| `skin` | yes | Index into `skins[]`. At most 256 joints. |
| `joints` | yes | Accessor, `VEC4` `UNSIGNED_BYTE`, one per splat: indices into `skins[skin].joints`. |
| `weights` | yes | Accessor, `VEC4` `UNSIGNED_BYTE` normalized, one per splat. The four bytes sum to exactly 255. |
| `restMatrices` | no | Accessor, `MAT4` `FLOAT`, one per skin joint: the joint's world matrix in glTF scene space at the pose the splats were captured in. Absent means the bind pose (the inverse of each inverse bind matrix). |
| `splatMatrix` | no | 16 numbers, column-major: payload space to glTF scene space. Absent means identity. |
| `binding` | no | How the weights were made: `style: "bone4"` and `source` one of `triangle-barycentric`, `nearest-vertex` (scans) or `gvrm-vertex` (converted `.gvrm`). |
| `source` | no | Provenance: `name`, `licence`, `url`. |

Rules every writer follows ([format.js](../src/splat-avatar/format.js) `writeSplatAvatarGlb` enforces them):

- **Plain glTF, never VRM.** No `VRM`, `VRMC_*` or other humanoid-runtime extension may remain. A VRM runtime drives the raw bones from its normalized humanoid every frame, which overwrites the clips the viewer plays. The `.gvrm` converter strips them and bakes the VRM 0 half-turn into the scene root nodes (and into `restMatrices` and `splatMatrix`), so the avatar faces +Z like every other avatar.
- **Canonical bone names.** The writer runs [glb-canonicalize.js](../src/glb-canonicalize.js) over the result, so the clip library's tracks (`Hips.quaternion`, `LeftArm.quaternion`, ...) bind with no per-avatar retarget table.
- **The proxy is a proxy.** It carries one neutral material and no template textures. The viewer keeps it for shadows, picking and framing, draws it with colour and depth writes off while the splats show, and shows it as the fallback body when splats cannot render.

`isSplatAvatarGlb(buffer)` reads only the JSON chunk; `parseSplatAvatarGlb(buffer)` validates everything above and returns typed arrays.

## How a splat follows the skeleton

**Binding.** Each splat stores up to four joints and byte weights (`bone4`). For a `.gvrm`, each splat rides on one template vertex (`splatVertexIndices`) plus an offset, so it takes that vertex's skin weights, quantized to the top four with largest-remainder rounding to 255. Scans bound by the creator use the barycentric blend of the nearest proxy triangle's vertex weights, or the nearest vertex when no triangle is close ([binding.js](../src/splat-avatar/binding.js)).

**Runtime.** Spark 2.4 ships `SplatSkinning`: dual-quaternion skinning of up to four bones per splat, evaluated on the GPU from a bone texture. That decided the mechanism. The per-frame CPU cost is one rigid transform per joint, independent of the splat count (0.2 ms median for 59 joints, measured below). gaussian-vrm drives its splats through a different renderer, which this codebase does not use, so only its binding data is carried over, never its runtime.

Every frame, for each joint `j`, [runtime.js](../src/splat-avatar/runtime.js) hands Spark

```
T_j = splatInverse * rootInverse * jointWorld_j * restInverse_j * splatMatrix
```

with every rest set to identity. Spark's DQ path computes `inverse(restQuat) * quat` and `pos - restPos`, a transform about the origin; feeding it the full skin transform against identity rests makes that exact. At the capture pose every `T_j` is the identity and each splat sits where the capture put it. Dual quaternions also rotate each splat's orientation, and with it its covariance `R diag(s^2) R^T`, so the Gaussians turn with the limb instead of only translating. `skinSplatDQ` in binding.js is the CPU twin of the shader that the tests check against independently built rotations.

**Animation.** The clips play on the proxy's rig unchanged: idle, walk and wave are verified against the converted samples' node names, and the talk state plays the idle clip ([animation-state-machine.js](../src/animation-state-machine.js)).

**Speech.** Neither the VRM 0 template inside the public `.gvrm` samples nor the stock humanoid rig most three.ws avatars use has a jaw bone, so those avatars speak through the talk state's body and head motion only; the splats have no separate mouth to open. When a rig does have a jaw bone (`Jaw`, `J_Bip_C_Jaw`, `mixamorigJaw`), the runtime opens it up to 0.32 rad from the strongest of the `jawOpen`, `viseme_aa`, `mouthOpen` or `aa` morph targets each frame, so lip sync drives it like any other avatar.

**Realism passes.** The skin, eye, hair and subsurface passes (orders 888 to 892) apply to meshes. The viewer marks a splat avatar's scene with `userData.splatAvatar`, and `looksLikeAvatarMesh`, `applyAvatarMaterialRealism` and `applyRealismFeatures` return early on it without errors.

**Fallbacks.** Spark renders on WebGL2 only. On the WebGPU backend, or if the payload fails to mount, the proxy keeps its clay material and stays visible, so the avatar is never blank. After a WebGL context loss the viewer rebuilds its canvas and the runtime moves Spark onto the new renderer (`viewer-canvas-replaced`). Spark accumulates premultiplied colour (its default) to match the viewer's premultiplied, transparent canvas, so a splat avatar composites over a transparent `<agent-3d>` background.

## Converting a `.gvrm`

A `.gvrm` is a zip of `model.vrm` (the VRM template the splats were fitted to), `model.ply` (a 3DGS PLY) and `data.json` (capture pose, splat placement, per-splat vertex and offset). The converter:

1. Replays the capture pose from the glTF node graph with the VRM normalized-bone convention. No three-vrm, no GLTFLoader, no textures, so it runs the same in a worker, in Node and in tests.
2. Picks the skinned body mesh whose posed vertices, plus each splat's stored offset, land closest to the PLY centres. That residual only checks the template: a file whose median residual exceeds 8% of body height was fitted to a different model and is refused with that reason. The PLY's own centres, rotations and scales are kept as captured.
3. Removes floaters: splats stored further from their bone than a per-region limit (0.3 m on the head, 0.1 m on the feet, 0.2 m elsewhere).
4. Writes the canonical GLB: plain glTF, half-turned for VRM 0, canonical bone names, `binding.source: "gvrm-vertex"`.

Measured on the public samples (2026-12-05):

| Sample | Splats | Floaters removed | Median / p95 residual | Body height |
| --- | --- | --- | --- | --- |
| sample4 | 72,186 | 0 | 3.1 cm / 4.5 cm | 1.73 m |
| sample7 | 97,948 | 556 (0.57%) | 3.8 cm / 5.1 cm | 1.69 m |

## Performance

Target: 300k animated splats on a mid-range laptop. Devices that `viewerLooksLowPower()` flags (coarse pointer with 4 or fewer cores, or 4 GB or less memory) get `LOW_POWER_SPLAT_CAP = 150,000`: the runtime keeps the 150k splats with the highest opacity times projected area, so the silhouette and the bright detail stay. The per-frame bone update does not grow with the splat count; Spark's sort and draw do, and that is the part the cap halves.

The 300k fixture is sample7 densified to exactly 300,000 splats (every splat split along its own axes, each child keeping its parent's binding): `npm run build:splat-avatar-fixture`.

**Software adapter, 2026-12-05.** Headless Chromium on SwiftShader (`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))`), 960x640, idle clip, 30 s per profile, on a shared 8 vCPU devbox under load (load average 28). SwiftShader rasterizes on the CPU, so the frame interval is not a GPU number; the bone update and the cap are.

| Profile | Splats drawn | Load | Bone update median / p95 | Frame interval median | Console errors |
| --- | --- | --- | --- | --- | --- |
| desktop | 300,000 of 300,000 | 19.6 s | 0.2 ms / 1.3 ms | 332 ms | 0 |
| low power (touch, 4 cores) | 150,000 of 300,000 | 8.9 s | 0.2 ms / 0.5 ms | 214 ms | 0 |

**Hardware adapter: not yet measured.** The devbox has no GPU and the `three-ws` project has no GPU quota, so the real-GPU frame time is still owed. On any machine with a GPU, or a GCE `g2-standard-8` with an L4 set up as described in [webgpu-renderer.md](webgpu-renderer.md) and [scripts/lib/bench-browser.mjs](../scripts/lib/bench-browser.mjs):

```
npm run fetch:splat-avatars
npm run build:splat-avatar-fixture
npx vite --port 4897 --strictPort &
npm run bench:splat-avatar -- --adapter hardware --cpu 4 --seconds 30 --json splat-avatar-bench.json
```

`--cpu 4` throttles the CPU to a mid-range laptop. A pass is a desktop median frame interval at or under 16.7 ms with 300,000 splats drawn. Record the adapter line the bench prints beside the numbers here, and revisit `LOW_POWER_SPLAT_CAP` if the low-power profile misses 33 ms.

## Test assets and licences

The public sample avatars come from gaussian-vrm's Google Drive folder (MIT for the samples). `npm run fetch:splat-avatars` downloads `sample4.gvrm` and `sample7.gvrm` into the gitignored `.cache/splat-avatars/` and writes `SOURCES.json` beside them with each file's URL, SHA-256, size, fetch time and licence. They are never committed, and neither is anything from gaussian-vrm's `assets/` directories (including `sotai.vrm`), which are research-only. The samples are scans of real people, so no render of them is committed either. Register: [realism/licences.md](realism/licences.md).

## Tests

- `tests/splat-avatar-math.test.js`: covariance and dual-quaternion skinning against rotations built with Rodrigues' formula, the per-joint transform at and away from the capture pose, weight quantization, the low-power selection.
- `tests/splat-avatar-format.test.js`: the version 1 round trip and every refusal, the VRM-to-plain-glTF step, PLY helpers, detection, and the realism guards.
- `tests/splat-avatar-sample.test.js`: the loader on the real sample7 (fetched to the cache when missing, skipped with the reason when offline), bindings, canonical bones against the idle, walk and wave clips, deterministic densification.
- `tests/e2e/splat-avatar.spec.js`: `<agent-3d>` loads sample4 `.gvrm`, the splat body mounts on Spark, its bones move between frames, and the console stays clean (`E2E_PORT=4897 npx playwright test tests/e2e/splat-avatar.spec.js`).
