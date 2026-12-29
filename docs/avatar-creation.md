# Avatar Creation

Your agent's 3D avatar is what makes it feel real. It is the face people see, the presence they interact with, and the body that expresses emotions, gestures, and personality. This guide covers every way to create one.

---

## Choosing a path

| Path | Time | Skill required | Best for |
|------|------|----------------|----------|
| Photo → AI avatar | 3–5 min | None | A realistic avatar that looks like you |
| Avatar builder | 10–20 min | None | A stylized avatar with full creative control |
| Upload your own GLB | 1 min | 3D modeling | An existing model from Blender, Mixamo, or any 3D tool |

Pick one and follow its section below. All three paths produce a GLB file that gets saved to your account.

---

## Path 1: Photo-to-avatar

The fastest way to get a personalized 3D avatar is to take a set of photos and let the three.ws AI generate a realistic model from them.

### What you need

At minimum, one clear photo of your face:
- **Frontal** (required): face the camera straight on, neutral expression
- **Left / Right** (optional): turn your head about 45° each way; extra angles improve the likeness

Good lighting and a plain background give the best results. Photos can be JPEG or PNG. The reconstruction is a face pipeline, so a headshot works far better than a full-body shot.

### Steps

1. Go to **https://three.ws/create** and pick the selfie path (or open **https://three.ws/create/selfie** directly)
2. Choose **Camera** (to take live photos in-browser) or **Upload** (to pick files from your device)
3. Fill the frontal slot; add left/right photos if you have them
4. Select your **avatar style** (v1 = Photoreal, v2 = Stylized). There is no body-type picker: reconstruction fits your face onto one shared template body
5. Click **Submit**

The photos are downscaled in the browser and sent to three.ws for reconstruction. A build view shows progress while the rigged GLB renders; when the job finishes, the avatar is saved to your three.ws account automatically and opens for review. If the page says reconstruction is unavailable, use one of the other two paths.

### What if camera access doesn't work?

If your browser or device doesn't support `getUserMedia`, the Camera option is disabled automatically and a message is shown. Use the Upload option instead — it accepts any JPEG or PNG file.

---

## Path 2: Avatar builder

The three.ws avatar builder is a browser-based tool for full creative control, no photo required.

### Access

Open **https://three.ws/avatar-studio**, or start from **https://three.ws/create** (the builder opens in a modal inside the main app). Note: `/studio` is Widget Studio, the embed-snippet builder, a different tool.

### What you can customize

- Body type and proportions
- Skin tone
- Hair style and color
- Eyes
- Clothing (shirts, jackets, pants, and more)
- Accessories (glasses, hats, and more)

Changes appear in the real-time 3D preview immediately. When you are satisfied, click **Export** to send the GLB back to the main app.

---

## Path 3: Upload your own GLB

If you already have a 3D model — from Blender, Maya, Mixamo, or anywhere else — you can upload it directly.

### Steps

1. Open **https://three.ws/app**
2. Drag and drop your `.glb` file onto the viewer, or use the file picker in the editor
3. The model loads and validates automatically
4. Save to your account via the editor toolbar

The three.ws viewer accepts any valid glTF 2.0 binary (`.glb`) file. If your model has features like facial blend shapes and a humanoid skeleton, the full emotion and gesture system activates. If it doesn't, the viewer degrades gracefully — no crash, just no facial animation.

### Converting from other formats

| Source format | How to convert |
|---------------|----------------|
| FBX | Blender: File → Import → FBX, then File → Export → glTF 2.0 (.glb) |
| OBJ | Blender: File → Import → Wavefront, rig if needed, export as glTF |
| VRM | VRM files are glTF 2.0 under the hood — rename `.vrm` to `.glb` and it loads |
| Other avatar platforms | Mixamo exports FBX and VRoid exports VRM: convert them as above |

---

## Avatar requirements for full feature compatibility

The viewer works with any GLB. The table below shows what each feature needs:

| Feature | Requirement |
|---------|-------------|
| 3D display | Any valid GLB |
| Facial expressions | Morph targets (blend shapes) — see names below |
| Head tilt and lean | `Head` or `Neck` bone in the skeleton |
| Gesture animations | Named animation clips embedded in the GLB |
| Emotion blending | Morph targets AND Head/Neck bone together |
| AR view | Any GLB — converted automatically |

### Morph target names

three.ws follows the **ARKit-52** facial blendshape standard ([Apple ARKit reference](https://developer.apple.com/documentation/arkit/arfaceanchor/blendshapelocation)). Conformant avatars work end-to-end with the Empathy Layer, lip-sync, and any future face-tracking driver. The full canonical name list and runtime resolver live in [arkit52.js](../packages/agent-3d/src/runtime/arkit52.js).

**The Empathy Layer drives this subset:**

| Morph target | Driven by |
|---|---|
| `mouthSmileLeft` / `mouthSmileRight` | Celebration (happiness) |
| `jawOpen` | Celebration + talking |
| `mouthFrownLeft` / `mouthFrownRight` | Concern |
| `mouthPressLeft` / `mouthPressRight` | Uncertain / hedged |
| `browInnerUp` | Concern + empathy |
| `browOuterUpLeft` / `browOuterUpRight` | Curiosity |
| `eyeSquintLeft` / `eyeSquintRight` | Empathy |
| `eyeBlinkLeft` / `eyeBlinkRight` | Patience (subtle) |
| `cheekPuff` | Celebration |
| `noseSneerLeft` / `noseSneerRight` | Concern |

Visemes (`viseme_aa`, `viseme_E`, `viseme_O`, `viseme_PP` …) drive lip-sync, see [lipsync.js](../packages/agent-3d/src/runtime/lipsync.js). With ElevenLabs speech the sequence is built from the provider's character-level timestamps (`alignmentToSequence()`), so timing is real in any language; a letter with no specific mapping (CJK, Cyrillic, Arabic and so on) opens the mouth with a generic `viseme_aa` instead of going silent.

**Alias resolution.** The runtime accepts these common alternatives and maps them to the canonical name automatically — no need to rename morphs in your DCC:

- `snake_case`: `mouth_smile_left`, `brow_inner_up`, `jaw_open` …
- `_L` / `_R` suffixes: `mouthSmile_L`, `eyeBlink_R`, `browOuterUp_L` …
- Combined shapes: a single `mouthSmile` morph fans out to both `mouthSmileLeft` and `mouthSmileRight` slots when the canonical pair is absent.
- Older shorthand: `mouthOpen` → `jawOpen`, `eyesClosed` → `eyeBlinkLeft` (mirrored).

All influences are lerped smoothly every frame (speed ~4.0). Missing targets are silently skipped — you don't need all 52 to ship an avatar, but the more you implement the richer the expression. Use `conformanceReport()` in [arkit52.js](../packages/agent-3d/src/runtime/arkit52.js) to audit a model.

### Skeleton naming

The system recognises common humanoid naming conventions. Any of these will work for the head bone:

- `Head`
- `mixamorigHead`
- `Armature:Head` / `rig_Head`
- `CC_Base_Head`

The same stripping logic applies to the Neck bone. If both exist, `Head` is preferred.

### Animation clip names

Gesture clips are triggered by name. The system does a case-insensitive partial match, so a clip named `WaveLeft` will be found by a `wave` trigger. Recommended clip names for built-in gesture slots:

- `idle` — continuous background animation
- `talk` — mouth movement while speaking
- `nod` — brief affirmation
- `wave` — greeting gesture
- `think` — contemplative pose
- `celebrate` — celebration animation
- `concern` — worried or cautious pose

---

## Accessories

Accessories are layered on top of an avatar without modifying the underlying GLB.

### How accessories work

Each accessory is either:
- A **separate GLB** attached to a named skeleton bone at runtime, or
- A **morph binding** — a name-to-weight map applied to the avatar's existing blend shapes

Accessory state is saved with the agent and is restored automatically when the agent loads.

### Slots and conflict rules

| Kind | Limit | Notes |
|------|-------|-------|
| Outfit | One at a time | Replaces the previous outfit |
| Hat | One at a time | Replaces the previous hat |
| Glasses | One at a time | Replaces the previous glasses |
| Earrings | Stackable | Multiple earring accessories can coexist |

The accessory library is served from `https://three.ws/accessories/presets.json`.

---

## Saving and publishing

Once your avatar is ready:

### 1. Save to account (always)

Saving stores the GLB and creates an avatar record in your account. This is free and required before publishing. The avatar is private by default.

### 2. Publish (optional)

Publishing makes the agent publicly accessible and discoverable. The publish flow walks through four steps:

| Step | What happens |
|------|-------------|
| Export | Packages the current editor state |
| Upload | Pushes assets to storage |
| Register | Creates the public agent record |
| Widget | Generates embed snippets |

On success, you receive:
- A **share link** to the agent's public page
- An **iframe snippet** to embed in any website
- A **web component snippet** for use in supported frameworks

If the export had to approximate something (for example an edit matched to a material by name only), the result panel lists those warnings under the links.

### 3. Register on-chain (optional)

For permanent, verifiable identity, you can register the agent on-chain under ERC-8004. This creates a blockchain record linked to a wallet address. Gas fees apply. See the [ERC-8004 documentation](https://three.ws/docs/erc8004) for details.

---

## Developer spec: targeting the avatar format

If you are building a tool that generates avatars for three.ws (a pipeline, a custom studio, a converter), target this specification:

| Property | Target |
|----------|--------|
| Format | GLB (binary glTF 2.0) |
| Skeleton | Humanoid rig — Mixamo or VRM-compatible bone naming |
| Animations | Named clips embedded at the root level of the GLB |
| Blend shapes | See morph target table above |
| Textures | PNG (with alpha if needed) or JPEG; KTX2 recommended for production |
| Polygon count | Under 100k triangles for smooth mobile performance |
| File size | Under 20 MB for fast loading; under 5 MB with Draco compression |
| Coordinate system | Y-up, right-handed (glTF default) |

---

## Troubleshooting

**My avatar loads but has no facial expressions**
The model is missing morph targets. Export from Blender with "Shape Keys" enabled, or use the three.ws avatar builder or photo pipeline — both include blend shapes by default.

**Head movement doesn't work**
The skeleton doesn't have a bone named `Head` or `Neck` (or a supported variant). Rename the bone in Blender or your DCC, or check for prefix issues (`mixamorigHead` is fine; `armature_root_Head` is not matched).

**The avatar is too large / loads slowly**
Apply Draco compression in Blender (File → Export glTF → Compression) or with `gltf-pipeline -i model.glb -o model-draco.glb --draco.compressMeshes`. Target under 5 MB for embedded use.

**The Camera option is greyed out on the selfie page**
Your browser or device doesn't support `getUserMedia`. This is common on HTTP (non-HTTPS) connections and some desktop browsers. Use the Upload option instead.

---

## Related

- [Avatar pipeline](https://three.ws/docs/avatar-pipeline): the end-to-end generate / rig / retarget map
- [Animations](https://three.ws/docs/animations): the clip library your avatar drives once rigged
- [ERC-8004 identity](https://three.ws/docs/erc8004): registering the finished agent on-chain
