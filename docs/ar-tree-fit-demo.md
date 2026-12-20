# Demo: will this Christmas tree fit? (iPhone AR at true size)

**Status:** experiment, December 2026. Live test page: https://nirholas.github.io/ar-quicklook-test/ ("Will a 7 ft tree fit?").

The idea: you're about to buy a 7 ft tree and don't know if it fits the corner. Open a link on your iPhone, and a tree at exactly that height stands in your room through AR Quick Look. You can walk around it, leave the room and come back, and it stays put. No app is needed: Safari opens a `.usdz` link straight into AR.

This page records what we tried, what worked on a real iPhone, and what didn't. The short version: getting the **size** exactly right is easy. Getting a tree to look **real** is the hard part, and none of the approaches below fully got there.

## Approaches compared

| Approach | Exact size | Looks real | Result |
|---|---|---|---|
| Grok writes code that builds the tree (three.js, procedural) | Yes | No | Reads as a tree, but sparse and toy-like |
| Grok Imagine product photo → photo-to-3D (TRELLIS) | After scaling | From 2 to 3 m only | Right shape, foliage looks like crumpled paper up close |
| Grok Imagine product photo → cutout card in AR | Yes | From the front | Looks like the photo from the front; flat from the side |
| Artist-made 3D tree (e.g. Sketchfab) | After scaling | Mostly | Best geometry; not a Grok demo; alpha cards need checking |
| Gaussian splat | n/a | Best | AR Quick Look can't display splats |

Trees are close to the worst case for photo-to-3D: thousands of thin needles, see-through gaps, and glowing lights. Every engine we tried fuses the needles into a solid surface. Retailers' good AR trees are made by 3D artists.

## 1. Grok writes the tree (procedural)

Grok 4.7 got one system prompt: write `export default function buildTree({ height })` with three.js, in metres, at 2.286 m (7.5 ft), about 1.35 m wide, and within AR Quick Look's limits (listed below). A headless-browser harness then ran the module, stood the tree on the floor at the exact height, exported GLB and USDZ, and rendered four previews next to a 1.75 m stand-in person. The renders can go back to Grok for a revision round.

- Round 1 ran first time with no errors: 264k triangles, 11 meshes, 15 MB GLB, 42 MB USDZ. It took about 29 minutes of reasoning (around 108k reasoning tokens) and cost about $0.73.
- The result: recognizably a decorated tree, but too sparse (the trunk shows through), with leafy light-green "needles". Owner verdict on the phone: "does not look real at all."
- Grok 4.7 can think for longer than Node's `fetch` waits for response headers (5 minutes), so stream the response (`stream: true`).

## 2. Grok Imagine photo → TRELLIS

`grok-imagine-image-2.0` made four store-style product photos in one call (about $0.16): the whole tree in frame, straight-on, on a plain white background, which is the input photo-to-3D handles best. The original TRELLIS (Hugging Face Space, needs a free HF token; TRELLIS.2 needs HF Pro) turned each into a roughly 70k-triangle textured mesh in 70 to 80 s.

Post-processing: scale to the exact height and ground it; compute the missing normals (otherwise the iPhone shows faceted shading); set metalness 0 and roughness 0.7, because the defaults look wet. Result: about 10 MB USDZ, 1.3 m wide, believable from a few metres, crumpled up close.

## 3. Grok Imagine photo → cutout card

The most photo-real option from the front.

1. Grok Imagine makes a pre-lit tree in a wicker basket collar: no ornaments, gifts or floor, plain light-grey background, camera straight-on at mid-height. With no gifts or floor, the bottom of the cutout is the floor line.
2. `rembg` with BiRefNet-general-lite removes the background. Its edges were cleaner than isnet-general-use.
3. The tip and floor rows from the alpha mask set the pixels per metre for the target height (7 ft = 2.1336 m).
4. Build the card in three.js and export with `USDZExporter`. Each file is under 1 MB.
   - **View in AR:** a single two-sided card. It looks exactly like the photo from the front, which is how you judge fit.
   - **Walk-around:** three cards 60° apart. It still reads as a tree from the side, but at some angles one card shows edge-on.

## AR Quick Look lessons (verified on an iPhone)

- **`LookAtCamera` makes models lie down.** A billboard card with no skeleton and one `Preliminary_Behavior` (trigger `SceneTransition` enter → `LookAtCamera`, `front` (0,0,1), `upVector` (0,1,0)) lay flat on the floor. It's the same symptom as the dancing-avatar tests, so look-at, not UsdSkel, is the likely cause. Leave it out until a device test proves a setting that stays upright.
- **Use the material layout three.js writes; don't hand-wire `UsdPreviewSurface`.** A hand-written "unlit" material (black diffuse, photo as `emissiveColor`, `opacity` from the texture's `outputs:a` with `opacityThreshold`) showed only the bright pixels on the phone: the lights and the basket highlights. `MeshStandardMaterial({ map, alphaTest })` through `USDZExporter`, which writes `diffuseColor` and `opacity` from the same texture, works.
- `USDZExporter` limits: `InstancedMesh` instances are lost, so merge geometry instead. Vertex colours are ignored once a material is bound. `DoubleSide` isn't supported, so make cards two-sided with duplicated reversed triangles. Unlit, Phong and Toon materials are refused.
- Lock true size with the link fragment `#allowsContentScaling=0`.
- Quick Look places the model's **origin** on the floor, so ground the model (lowest point at y = 0) before export. The AR page on three.ws already does this in `src/usdz-pipeline.js`.
- The USDZ exporter writes ASCII USD at roughly 155 bytes per triangle, so keep phone files to around 250k triangles or fewer.
- GitHub Pages serves `.usdz` as `model/vnd.usdz+zip`, which Quick Look needs.
- usd-core 26.x removed `UsdUtils.ComplianceChecker`. Use `UsdValidation` instead; it flags missing `MaterialBindingAPI` on meshes with material bindings.

## Filming notes

- Make the AR part one continuous take, because that proves it's real.
- Shoot in the evening with the room lights on, and place the model on a textured floor (a rug or wood grain) so tracking holds.
- For a side-by-side with a real tree, film from a few metres back and focus on the heights matching.

## Next

The best-looking trees used to come from Forge's earlier default engine. Before running this demo again, find out which engine and settings produced them and whether they still do.
