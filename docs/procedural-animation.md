# Procedural animation

Pre-baked clips can only replay motion that was recorded somewhere else. They cannot know where your cursor is, or that the agent is supposed to be looking at the person it is talking to. Procedural animation fills that gap: a set of small layers that run **after** the animation mixer each frame and adjust the pose the clip just produced.

The layers live in [`packages/agent-3d/src/procedural/`](https://github.com/nirholas/three.ws/tree/main/packages/agent-3d/src/procedural). They are rig-agnostic by the same rule as the rest of the animation stack (see [animations.md](animations.md)): joints are resolved through the canonical bone map, so any humanoid the retargeter can drive, these can drive too. A rig they cannot drive reports `enabled === false` and every method becomes a no-op — never a broken pose.

> **This is not the idle layer.** Breathing, blinking, eye saccades, and weight shift already exist in [`idle-animation.js`](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/idle-animation.js) (`IdleAnimation`) and are unchanged. That layer adds ambient life to a *static* avatar. This one reacts to the *world*: a target to look at.

---

## The contract every layer follows

Every layer works the same way, and getting this order wrong is the only way to make them misbehave:

1. **Construct once per attached model.** The constructor resolves and caches bone references. Build a new controller whenever you swap the avatar.
2. **Call `update(dt)` every frame, after `mixer.update(dt)`.** The layer reads the pose the mixer just wrote and adds an offset to it.
3. **Never call it before the mixer.** Your offset would be overwritten and you would see nothing.

```js
import { LookAtController } from './packages/agent-3d/src/procedural/look-at.js';

const look = new LookAtController(model);

function frame(dt) {
  animationManager.update(dt); // 1. mixer poses the skeleton
  look.update(dt);             // 2. procedural layer adjusts it
  renderer.render(scene, camera);
}
```

### Why the layers do not drift

A layer adds an offset to a bone the mixer just posed. When a clip drives that bone, the mixer rewrites it every frame and the offset can simply be re-applied. But when **nothing** rewrites it — no clip playing, or a clip that does not track that particular joint — naively re-applying would compound frame over frame and spin the joint into the ground.

[`pose-baseline.js`](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/procedural/pose-baseline.js) solves this. Before computing, each layer compares the bone's current value against what it wrote last frame. Identical means nobody else touched it, so the pre-offset base is restored first. Different means the mixer (or another system) owns the pose now, so the current value becomes the new base. The result is that every layer is idempotent, and layers compose with clips, with the additive gesture overlay, and with each other.

---

## `LookAtController` — turn toward a point in the world

The avatar's chest, neck, and head turn to face a world-space point, on top of whatever clip is playing. This is what makes a companion track your cursor and an agent meet your eyes instead of staring through you.

```js
import { LookAtController } from './packages/agent-3d/src/procedural/look-at.js';

const look = new LookAtController(model);
if (look.enabled) {
  look.setTarget(new Vector3(2, 1.6, 3)); // a world-space point
  // ...each frame, after the mixer:
  look.update(dt);
}
look.setTarget(null); // release; the gaze fades back to the clip
```

The turn is **distributed across three joints**, and that is the whole point. A 50-degree turn written to the head bone alone reads as an owl; split roughly 15% chest / 30% neck / 55% head it reads as a person. Joints the rig does not have forfeit their share to the ones it does, so a rig with no upper chest still looks correct.

| Option | Default | What it does |
|---|---|---|
| `maxYaw` | 65° | Horizontal clamp. A target further round than this is clamped, not chased. |
| `maxPitchUp` / `maxPitchDown` | 30° / 35° | Vertical clamps, asymmetric because looking down is more natural than up. |
| `damping` | 10 (1/s) | How fast the gaze converges. Higher snaps sooner. |
| `fadeRate` | 5 (1/s) | How fast the whole layer fades in and out. |
| `canonicalNodes` | none | Reuse an already-built canonical bone-to-node `Map` instead of re-traversing the model. |

Two behaviours worth knowing:

- **Targets behind the avatar are refused, not clamped.** Past 120° of yaw the layer fades itself out entirely and hands the pose back to the base animation. Pinning a head at its clamp while something stands behind it looks strained; releasing looks natural.
- **The model's own rotation is accounted for.** The target is transformed into model space before the angles are measured, so an avatar that has turned to face a new direction does not also crank its neck.

---

## Where it runs today

| Surface | Layer | Where |
|---|---|---|
| Corner walk companion | Look-at (cursor gaze) | [`walk-sdk/src/companion.js`](https://github.com/nirholas/three.ws/blob/main/walk-sdk/src/companion.js) `_updateGaze()` |
| Agent avatars (`AgentAvatar`) | Look-at (`setLookTarget`, `LOOK_AT`) | [`agent-avatar.js`](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/agent-avatar.js) `_applyLookTarget()` |
| `<agent-3d>` web component | Look-at (`lookAt()` public API) | [`runtime/scene.js`](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/runtime/scene.js) `lookAt()` |

### The companion's cursor gaze

On by default; pass `lookAt: false` to `createWalkCompanion()` to keep the pre-0.4 fixed gaze. It also switches itself off under `prefers-reduced-motion`, on touch devices with no fine pointer, and after the cursor has been still for four seconds — in each case the gaze fades back to the clip rather than freezing mid-turn.

### Agent avatars

`AgentAvatar.setLookTarget(worldPos)` and the `LOOK_AT` protocol action move the avatar.

```js
agentAvatar.setLookTarget(new Vector3(1, 1.5, 2)); // look at a world point
agentAvatar.setLookTarget(null);                   // release
```

`LOOK_AT` with `target: 'user'` (or `'camera'`) tracks the **live** camera position each frame, so the gaze holds while the viewer orbits. An explicit `setLookTarget()` always overrides camera tracking.

### The `<agent-3d>` component

`lookAt()` on the web component (and on `SceneController`) takes a `Vector3` or one of `'camera'`, `'user'`, `'center'`, or `null` to release:

```js
document.querySelector('agent-3d').lookAt('user');
```

The gaze is a **standing state**, not a one-off pose write: it re-applies after the mixer every frame, so it survives on an avatar that is playing a clip. The named targets re-resolve each frame, so `lookAt('camera')` keeps holding the viewer's eyes while they orbit. A rig with no head chain falls back to yawing the whole model, which is the best a headless rig can do.

---

## Adding a layer

New layers belong in `packages/agent-3d/src/procedural/` and must follow the contract above: cache bones in the constructor, expose `enabled`, be a no-op when the rig cannot support them, use `pose-baseline.js` if you write to bones a clip may not track, and allocate nothing in `update()`. Cover it with a test against synthetic bone chains, and add a row to the table above.

If you hit a rig whose bones do not resolve, the fix is a bone-name mapping in [`glb-canonicalize.js`](https://github.com/nirholas/three.ws/blob/main/packages/agent-3d/src/glb-canonicalize.js) — never a hardcoded rig list in the layer.

## Related

- [animations.md](animations.md) — the pre-baked clip library these layers run on top of
- [avatar-pipeline.md](avatar-pipeline.md) — how avatars are generated and rigged
- [agent-system.md](agent-system.md) — `AgentAvatar`, the protocol, and the emotion layers
