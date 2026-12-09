# Motion Studio: type a sentence, get an animation

**Page:** [/motion](https://three.ws/motion) · **API:** `GET` and `POST /api/motion` · **Package:** [`@three-ws/motion`](https://github.com/nirholas/three.ws/tree/main/packages/motion)

Describe a movement in plain language and watch a rigged avatar perform it. No
motion capture, no model weights, nothing to download. A kinematics solver
reads a **Motion Score** (an animation written in anatomy and timing) and
compiles it to a standard three.js `AnimationClip` that plays on any humanoid
rig.

## How to use it

1. Open [/motion](https://three.ws/motion), type a movement ("wave hello twice,
   excitedly", "sit down heavily") and press **Animate**. Known movements
   answer instantly; anything else is written into the same score format by a
   language model first.
2. The avatar plays the clip. Use the transport under the stage to pause,
   loop, scrub, or change speed, and pick another avatar to see the same
   motion retargeted onto a different body.
3. The **score** panel lists every beat with its time. Click a beat to jump the
   avatar to that instant.
4. Edit the score JSON in the **Edit it** panel and press **Recompile**
   (Ctrl or Cmd plus Enter works in the box). The edit is compiled by the
   server's own compiler, with no model involved, so what you see is what the
   API would return for that score. **Revert** returns to the score as first
   written.
5. **Export** downloads the clip JSON or the score JSON. The switches above the
   buttons (Loop, Breathing, Travel, Fingers) recompile the motion with that
   option. **Copy link** shares a URL that opens the page and plays the same
   motion (`/motion?prompt=...&rig=...`). **Open in Animation Studio** sends the
   clip to [/pose](https://three.ws/pose) as editable keyframes.

Keyboard: `/` focuses the prompt, Space plays or pauses.

## The Motion Score

A score is a list of beats. A beat says where the body is at one instant, how
long it takes to get there (`in`), and how long it stays (`hold`):

```json
{
  "version": 1,
  "name": "wave hello",
  "beats": [
    { "label": "hand up", "in": 0.35, "posture": "stand", "arms": { "right": { "at": "head" } } },
    { "label": "lower", "in": 0.4, "arms": { "right": { "at": "side" } } }
  ]
}
```

There are no bone names and no quaternions. Beats use named postures (`stand`,
`crouch`, `sit`, `lunge`, `bow`, ...), arm targets (`at: "chin"`), a gaze
(`forward`, `aside`, `hands`, ...), a face, leg stances, torso lean and twist,
and an `effort` that sets the easing and overshoot (`gentle`, `sharp`, `heavy`,
`playful`, ...). The full schema, the limits and the list of actions the
model-free lane recognizes are returned by
[`GET /api/motion?capabilities=1`](https://three.ws/api/motion?capabilities=1).

## API

| Call | Purpose |
|---|---|
| `GET /api/motion?prompt=<text>` | Author a score from a sentence and compile it. |
| `GET /api/motion?capabilities=1` | Schema, limits and the recognized actions. |
| `POST /api/motion` with `{ "score": {...} }` | Compile a score you already have. No model involved. |

`GET` options: `lane=auto|fast|model` (`fast` only answers movements it
recognizes), `loop`, `idle` (breathing), `rootmotion` (travel), `fingers`, and
`effort`, each `0` or `1` where a flag. `POST` accepts `loop`, `idle`,
`rootMotion` and `fingers` as booleans next to the score.

A success response carries `clip` (the `AnimationClip.toJSON()` document),
`score` (normalized, so it can be edited and posted back), `summary`,
`duration`, `tracks`, `warnings`, and `source` (`lane` is `composer`, `model`
or `direct`, plus what matched and which model wrote it).

Errors are `{ "error": "<code>", "error_description": "<what to do>" }`:

| Status | Code | Meaning |
|---|---|---|
| 400 | `missing_prompt` | No `prompt` was sent. |
| 400 | `invalid_score` | The score failed validation; `path` names the field. |
| 422 | `unrecognized_motion` | The model-free lane knows no such action; `actions` lists the ones it does. |
| 429 | `rate_limited` | Slow down; `retry_after` is in seconds. |
| 503 | `model_unavailable` | The language-model lane is not reachable. Retry, or use a recognized action. |
| 500 | `compile_failed` | The solver rejected a validated score. A bug, worth reporting. |

The compiler is deterministic: the same score gives the same clip, so
responses are cacheable at the edge.

## In your own code

```js
import { motionFromText } from '@three-ws/motion';

const { clip } = motionFromText('wave hello twice, excitedly');
```

The clip plays on any humanoid rig through the one-tag embed and the
[retargeter](animations.md), which maps Mixamo, Avaturn, VRM, Unreal and Daz
bone names onto one canonical set.
