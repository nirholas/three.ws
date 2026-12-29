# Character Studio builder

This page documents the Character Studio avatar builder that powers the "three.ws Studio" option on an agent's edit page: a browser-based tool for designing a customized humanoid avatar (body, hair, face, clothing, accessories) with a point-and-click interface and no 3D modeling experience required. The result is a GLB/VRM file that works with every three.ws feature: animations, the emotion system, AR viewing, and web embedding.

It is a rebranded fork of the open-source (MIT license) [M3-org/CharacterStudio](https://github.com/M3-org/CharacterStudio) project.

**Note:** the platform's primary from-scratch builder, the page served at [three.ws/avatar-studio](https://three.ws/avatar-studio) and [three.ws/create/studio](https://three.ws/create/studio), is a separate native implementation documented in [Avatar Studio (native)](./avatar-studio.md). The Character Studio fork on this page is the trait-based builder behind the "three.ws Studio" option described below.

---

## Getting Started

Where you meet it in the product:

1. Open an agent's edit page (`https://three.ws/agents/<agent-id>/edit`)
2. Click the avatar tile and choose **three.ws Studio** ("In-browser builder: hair, clothing, body") from the create menu
3. The builder opens in a modal iframe; customize using the sections in the left panel
4. Click **Save Avatar**; the finished GLB is handed back to the agent editor automatically

It is also mounted standalone on the Avatar OS demo page at [/demo/avatar-os](https://three.ws/demo/avatar-os).

**Account:** No account is needed to build and export an avatar. An account is required to save your avatar to an agent and use it on the platform.

---

## The Customization Interface

The builder is trait-based. You first pick a base character class, then swap and tint the individual trait items that class defines. Every change is reflected immediately in the 3D preview.

### Character classes

The classes are:

| Class | Description | Format |
|---|---|---|
| Anata (Female) | Stylized female humanoid | VRM |
| Anata (Male) | Stylized male humanoid | VRM |
| ON1FORCE | Demon character | VRM |
| TUBBY CAT | Cute cat character | VRM |

### Traits

Each class has its own trait manifest (hair, clothing, accessories, and other slots, as that class defines them). Trait assets are the upstream [loot-assets](https://github.com/m3-org/loot-assets) library. Selecting a trait swaps the mesh live; traits that declare color support expose a color picker.

---

## The 3D Preview

The center panel shows your avatar in real time using a Three.js WebGL renderer.

- **Rotate**: click and drag
- **Zoom**: scroll wheel
- **Animation preview**: the preview avatar plays clips from the manifest's default animation set, so you see the character in motion rather than a static T-pose

Every trait change updates the preview live from the already-loaded asset library.

---

## Exporting Your Avatar

### Standalone (running the builder directly)

The export menu offers direct downloads:

- **GLB**: a single self-contained binary glTF file
- **VRM 0** and **VRM 1**: VRM exports for VRM-native applications

### Embedded (the "three.ws Studio" flow)

When the builder runs inside the Avatar Creator iframe, the export menu shows a single **Save Avatar** button instead. It builds the GLB in the browser and hands the bytes back to the host page via `postMessage`; the agent editor adopts it as the agent's avatar. Nothing uploads until the host app saves it to your account.

### Export optimization options

The merge options panel controls how the export is assembled:

- **Texture atlas**: combine individual trait textures into shared atlases (separate standard and MToon atlases, each with configurable size)
- **KTX2 compression**: GPU-compressed textures for smaller files
- **Two-sided material**: force double-sided rendering when needed

Mesh merging and hidden-face culling run at export time, so the output is optimized for real-time use.

---

## Morph Targets and the Emotion System

Exported avatars carry whatever blendshapes their source trait assets include; VRM expression data is preserved through `@pixiv/three-vrm`. The three.ws emotion system drives ARKit-style blendshape names (`mouthSmile`, `browInnerUp`, `eyesClosed`, and similar; see the [3D Viewer](./viewer.md) morph-target reference) whenever the loaded model exposes them, with no per-avatar configuration. If a model lacks a given target, that expression channel simply does not animate.

---

## Animation Compatibility

Exported avatars use the VRM humanoid skeleton:

```
Hips → Spine → Chest → Neck → Head
LeftUpperArm → LeftLowerArm → LeftHand
RightUpperArm → RightLowerArm → RightHand
LeftUpperLeg → LeftLowerLeg → LeftFoot
RightUpperLeg → RightLowerLeg → RightFoot
```

This means:

- **Mixamo animations work**: the fork retargets Mixamo FBX clips onto the VRM rig
- **The three.ws animation library is fully compatible**: the platform's bone-name canonicalizer maps VRM rigs (and every other humanoid convention it knows, MikuMikuDance's Japanese bone names, HumanIK `Character1Hips`-style names and Auto-Rig Pro skeletons included) to the canonical set, so all built-in clips (idle, wave, walk, and the rest) work out of the box. A clip needs enough of its body tracks to find a bone: the floor counts body tracks alone, so a complete body without finger bones still plays every clip
- **Retargeting** is handled automatically by the animation manager

---

## The Asset Library

The builder uses a manifest-driven asset system. Each character class points at a per-class trait manifest that defines the trait slots and the individual VRM assets that fill them. The trait assets themselves are the open-source [loot-assets](https://github.com/m3-org/loot-assets) library.

At export time, the selected trait meshes are merged and their textures atlased, producing a single GLB or VRM.

### Contributing New Assets

The asset library is open-source and welcomes contributions:

1. Create your 3D asset in Blender using the relevant base mesh as reference
2. Follow the vertex group and UV conventions documented in the [CharacterStudio docs](https://m3-org.github.io/characterstudio-docs/)
3. Export in the class's format (VRM) with correct bone weights
4. Submit a pull request to the upstream [m3-org/loot-assets](https://github.com/m3-org/loot-assets) repository, adding the asset and its manifest entry

---

## Avatar Studio vs. the selfie pipeline

three.ws supports two avatar creation paths. They're complementary, not competing:

| | Avatar Studio | Selfie pipeline |
|---|---|---|
| Input | Point-and-click UI | 1 photo, 2 more optional (photo-to-avatar) |
| Style | Stylized / illustrated | Photorealistic |
| Customization | Full control over every feature | Limited post-generation edits |
| Account needed to start | No | Yes |

**Using both together:** Generate a photorealistic avatar from a selfie to get a realistic starting point, import the resulting GLB into the three.ws editor, then adjust clothing colors and accessories manually.

---

## Character customization in `/play`

[/play](https://three.ws/play), the multiplayer world, has its own avatar flow. The lobby's **Create your avatar** window offers three ways in:

1. **Design your avatar**: an editor that builds a character from scratch or from a selfie, then drops you into the world. Sign in so other players see it too.
2. **Upload a model**: bring a `.glb` or `.vrm` from Blender, Mixamo, VRoid, or any tool (a free account is required to upload).
3. **Advanced studio**: opens the native [Avatar Studio](./avatar-studio.md) in a new tab, then saves to your account.

Inside a world:

- **Shop**: browse the catalog (`GET /api/cosmetics/catalog`), preview any item live on your avatar, and buy premium pieces over x402. Purchases and ownership are checked on the server.
- **My Fits**: every cosmetic you own, grouped by slot. Equipping saves the look to your account, and other players see it.

Both open from the buttons in the world, or from two characters in the Downtown ring: Roux (Tailor) opens the shop and Nell (Fitting Room) opens My Fits. Sales are listed publicly at [/fits](https://three.ws/fits).

---

## Limitations

- **Bipedal characters only.** The builder is designed around a humanoid skeleton and does not support quadrupeds or abstract shapes.
- **No clothing physics.** Cloth simulation is not available — clothing is static. Skirts and loose fabric won't move with the character.
- **Asset library scope.** Customization is limited to items in the included asset library. Adding entirely new clothing shapes requires creating a 3D asset and submitting it to the library.
- **Granular face morphing.** This trait-based builder uses presets for faces. For per-feature sliders, use [Avatar Studio](./avatar-studio.md) with the Parametric base.

For cases that need more control than the studio provides, create your avatar in Blender or another 3D tool and import the GLB directly into the three.ws editor.

## Related

- [Avatar Studio (native)](./avatar-studio.md): the from-scratch builder at /avatar-studio
- [Avatar creation](./avatar-creation.md): the selfie photo-to-avatar path
- [Editor Guide](./editor.md): refine any exported GLB
- [Animations](./animations.md): the clip library every avatar can play
