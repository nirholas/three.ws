# Head Studio: Google's GNM Head model, running in your browser

Head Studio shapes a realistic 3D human head with **GNM Head**, the parametric head model Google released under the Apache-2.0 license (source and data: [github.com/google/gnm](https://github.com/google/gnm)). The whole model runs on your device: the page downloads a 14 MB model file once, then every head is computed locally in a Web Worker. There is no server call, no account and no upload, so it costs nothing to run and works offline once cached.

Page: [/head-studio](https://three.ws/head-studio)

GNM Head © Google LLC, Apache-2.0. three.ws converted the model for the browser and is not affiliated with Google.

## What you can do

- **Semantic.** Pick a gender, an ethnicity and an expression (neutral or one of the 20 the sampler knows: surprise, disgust, suck, compress face, stretch face, happy, squint, platysma, blow, funneler, smile wide, corners down, pucker, wink left, wink right, mouth left, mouth right, lips roll in, snarl, tongue center) plus a seed. The model's own conditional-VAE decoders turn those labels into a full identity (253 coefficients) and expression (383 coefficients). Same seed, same person.
- **Blend.** Slide between female and male, mix two ethnicities, and mix two expressions. The seed fixes the random part, so dragging a mix slider morphs one person rather than jumping between people.
- **Advanced.** Drive the model directly: the first 10 head-shape components, three components each for the left and right eye regions, seven for the mouth and jaw, four for the tongue and the pupil size (typical range ±3 standard deviations), plus neck and head rotation, gaze (horizontal, vertical, vergence) and translation.
- **Head pose** in Semantic and Blend: turn, nod and tilt up to ±90°, applied at the neck joint.
- **Clay and wireframe** views, orbit and zoom, and a **Reset view** button.
- **Download GLB**: the posed mesh baked to plain geometry (no morph targets, no skeleton), in metres, +Y up, facing +Z, with UVs and one material per part (skin, eyes, teeth and gums, tongue). The model, attribution and your settings ride along in the scene's `extras`.
- **Copy link**: the URL hash carries every setting, so a link reopens the exact head.
- **Rebuild this head in Python**: the page prints the matching call to Google's `gnm` package. See "Seeds match Python" below.

The model was trained with binary gender labels and four broad demographic groups (Middle Eastern, Asian, White, Black), following the conventions of 3D morphable model literature. These categories do not represent the full range of human gender identity or the world's population; the page says so next to the controls, as the GNM README asks.

## How it works

| Piece | File | What it does |
| --- | --- | --- |
| Converter | [scripts/gnm/convert.py](../scripts/gnm/convert.py) | Reads `gnm_head.npz` and the two Keras `.h5` decoders (numpy and h5py only, no TensorFlow) and writes `public/gnm/gnm-head-v3.bin`. |
| Loader | [src/gnm/asset.js](../src/gnm/asset.js) | Parses the pack and inflates its payload with the browser's built-in `DecompressionStream`. |
| Model | [src/gnm/model.js](../src/gnm/model.js) | The forward pass, ported from `gnm_common.py` and `gnm_xnp.py`: identity and expression blendshapes, identity-dependent joints, Rodrigues joint rotations, forward kinematics and linear blend skinning. |
| Sampler | [src/gnm/sampler.js](../src/gnm/sampler.js) | The identity and expression decoders (Dense 64-128-256-512, ReLU) and the sampler's `sample_*` and `blend_*` logic from `semantic_sampler.py`. |
| Random numbers | [src/gnm/rng.js](../src/gnm/rng.js) | NumPy's `default_rng`: SeedSequence, PCG64 and the ziggurat normal sampler. |
| Page | [pages/head-studio.html](../pages/head-studio.html), [src/head-studio/](../src/head-studio/) | Viewer, controls, worker, GLB export. |

### The model file

The original `gnm_head.npz` is 53 MB. The pack is 14.2 MB:

- The template mesh (17,821 vertices, 35,324 triangles), joint data, skinning weights and the sampler weights are stored exactly (float32).
- Each blendshape group (head, eyes, teeth for identity; left eye, right eye, lower face, tongue, pupils for expression) stores only the vertices it moves at all. Only exact zeros are dropped.
- Blendshape values are quantised to a 1 micrometre step, delta coded along the vertices and deflated. The worst case this introduces, with every one of the 253 identity or 383 expression coefficients pinned at ±3, is 0.061 mm at any vertex; for typical (standard normal) coefficients it is about 0.02 mm. The converter measures and prints both, and stores them in the pack header.
- Pose correctives are all zero in GNM v3.0, so the browser model skips them. The converter refuses to run on a model version where they are not zero instead of silently dropping them.

To rebuild the pack from a checkout of the GNM repository:

```bash
python3 -m venv .venv && .venv/bin/pip install numpy h5py
.venv/bin/python scripts/gnm/convert.py --gnm /path/to/gnm
```

### Seeds match Python

The Python sampler draws its latent vectors from `numpy.random.default_rng(seed)`. [src/gnm/rng.js](../src/gnm/rng.js) reproduces that stream exactly: SeedSequence's 32-bit hash mixing, the 128-bit PCG64 generator and NumPy's 256-layer ziggurat (tables copied from NumPy, BSD-3-Clause). The test compares the raw 64-bit outputs and 3,200 normal draws across eight seeds bit for bit.

Head Studio draws in this order from one generator: the identity latent first, then the expression latent(s). That is what this Python does:

```python
rng = np.random.default_rng(seed)
identity = ss.IdentitySampler().sample_identity(ss.Gender.FEMALE, ss.Ethnicity.WHITE, rng=rng)[0]
expression = ss.ExpressionSampler().sample_expression(ss.Expression.HAPPY, rng=rng)[0]
```

Because the identity is drawn first, changing the expression never changes the person, and changing the gender or ethnicity never changes the expression's random part.

### Accuracy

[tests/gnm-head.test.js](../tests/gnm-head.test.js) checks the browser code against fixtures written by Google's own Python implementation ([scripts/gnm/dump_reference.py](../scripts/gnm/dump_reference.py) runs `gnm_numpy` and `semantic_sampler` from the GNM repository):

| Output | Max difference from the Python reference |
| --- | --- |
| SeedSequence words, PCG64 raw output, normal draws | 0 (bit exact) |
| Sampler outputs (identity and expression coefficients) | 2.4e-6 |
| Vertex positions, 10 parameter sets incl. ±3 extremes and large rotations | 0.051 mm |

The vertex error is entirely the 1 micrometre quantisation of the pack: running Google's `gnm_numpy` on the same quantised blendshapes gives the browser's output to within 0.00012 mm on every one of the 17,821 vertices (float32 rounding).

`semantic_sampler.py` imports TensorFlow only to load the decoders. The fixture writer hands it a small stand-in that reads the same `.h5` weights with h5py and runs the Dense layers in float32 NumPy, so the sampler's own logic runs unmodified without a 600 MB TensorFlow install. Keras itself was not run.

To regenerate the fixture:

```bash
.venv/bin/pip install numpy h5py "etils[enp,epath]" absl-py
.venv/bin/python scripts/gnm/dump_reference.py --gnm /path/to/gnm
npx vitest run tests/gnm-head.test.js
```

## Conventions

- Units are metres. +Y is up, the face looks down +Z and the subject's left is +X.
- Joints are `neck` (root), `head`, `left_eye`, `right_eye`; rotations are axis-angle in radians in the model and degrees in the UI.
- UI rotations are applied as yaw about +Y, then pitch about +X, then roll about +Z. Positive yaw turns the face toward the subject's left, positive pitch nods the face down, positive roll tilts toward the subject's right shoulder.
- Gaze: horizontal + looks toward the subject's left, vertical + looks up, vergence + turns both eyes toward the nose.

## Using the model in your own code

```js
import { loadGnmAsset } from '/src/gnm/asset.js';
import { GnmHead } from '/src/gnm/model.js';
import { GnmSampler } from '/src/gnm/sampler.js';
import { defaultRng } from '/src/gnm/rng.js';

const asset = await loadGnmAsset();
const head = new GnmHead(asset);
const sampler = new GnmSampler(asset);
const rng = defaultRng(42);
const identity = sampler.sampleIdentity('female', 'asian', rng);
const expression = sampler.sampleExpression('smile_wide', rng);
const vertices = head.evaluate({ identity, expression }); // Float32Array, 17,821 x 3
```

`head.triangles`, `head.renderTopology()` (UV seams split, triangles grouped by part) and `head.computeNormals(vertices)` give you everything a renderer needs.

## Limits

- No texture: GNM Head is geometry only. The GLB carries UVs (GNM's layout, written in glTF's top-left-origin convention) so you can texture it elsewhere.
- Hair, neck below the collar and shoulders are not part of the model.
- The Advanced tab exposes the leading components only; the full 253 + 383 coefficients come from Semantic and Blend.
