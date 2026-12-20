# Video to Motion: turn a video into animated characters

**Page:** [/video-to-motion](https://three.ws/video-to-motion) · **Engine:** [src/group-mocap/](../src/group-mocap) · **Agent skill:** [`dance-video-to-avatars`](../.agents/skills/dance-video-to-avatars/SKILL.md) · **Server capture (360 clips, fingers):** `POST /api/motion-swap`, `workers/model-video2motion` · **Grok-filmed moves (your own xAI key):** [below](#describe-a-move-grok-films-it)

Drop in a video of one to four people. Each person is followed on their own,
even when they cross, and performed by their own avatar on one shared stage.
Download a finished video, or the motion itself as GLB, BVH or FBX.

Built for animators, VTubers, game makers, and anyone with a dance clip and a
character. If you want your avatar placed back inside the original footage, see
[/motion-swap](https://three.ws/motion-swap).

## How to use it

1. Open [/video-to-motion](https://three.ws/video-to-motion) and drop in a video
   (MP4, MOV or WebM). The first 90 seconds are captured. One continuous shot
   from a steady camera, with everyone visible from head to feet, works best.
   Set **People** if you know the number; otherwise it works it out.
2. Wait while it reads the video in your browser. A computer with a graphics
   card reads every frame. Without one it is slow, and long or crowded clips
   are read at fewer frames a second with the rest filled in; the page says so
   when that happens.
3. Watch the result: your footage with a coloured skeleton on each person, and
   the cast below it. Drag the stage to look around. Space plays and pauses.
4. Check **Worth a look**. Each chip jumps to a moment where someone was hidden
   or two people crossed. If a track follows the wrong person afterwards, pause
   there, choose the two, and press **Swap from here**. Swapping again at the
   same spot undoes it.
5. Click a performer, then pick who plays them: a stock avatar, a GLB by URL, or
   your own file. Any rigged humanoid works, whatever its bone names.
6. Trim with the two sliders, and download.

| Download | What is in it |
| --- | --- |
| **MP4** | The footage and skeletons above the animated cast, with the original sound. Turn **Footage** off for the cast alone. |
| **GLB** | One performer's avatar with the clip baked on, or everyone in formation in one file. |
| **BVH** | The bare canonical skeleton, one file per performer, for Blender, Maya, MotionBuilder or Unreal. |
| **FBX** | The GLB converted on our server by Blender. Needs an account. |

**Stay on the spot** removes the travel across the floor, for game loops.
Signed in, **Save clip** adds the selected performer's motion to one of your
agents' animation libraries, the store [/animations](https://three.ws/animations)
reads from.

## Describe a move: Grok films it

A finished run, the Grok Imagine clip next to the 3D dance captured from it with its cost and Grok's grade, is on the release page [/grok/3d](https://three.ws/grok/3d).

No video? Open the **Describe a move** tab (or
[/video-to-motion?source=grok](https://three.ws/video-to-motion?source=grok)),
type a move such as "a zombie walk", paste your xAI API key and press
**Film it with Grok**. The steps:

1. **Plan.** `grok-4.7` writes a video prompt made for pose capture, as
   structured output: one person, whole body in frame, a camera that never
   moves, plain studio, fitted clothes, the view that shows the move best, and
   a length of 5 to 8 seconds, at low reasoning effort (13 s on a live run;
   the default effort took 105 s for the same move). The answer is validated
   before it is used. The
   prompt describes the camera only by what it does and rules out camera gear
   by name, because the video model took "tripod" literally and filmed one in
   front of the performer on a live run.
2. **Film.** Grok Imagine makes the clip: **Best** is `grok-imagine-video-1.5`
   at 720p (measured $0.14 a second), **Fast and cheap** is
   `grok-imagine-video-1.5-lite` at 480p (measured $0.02 a second).
3. **Capture.** The clip is read by the same in-browser capture as an upload,
   set to one performer. The clip is paid for by then, so it is kept: **Save
   the Grok video** downloads it, and if the capture fails or is cancelled,
   **Capture this video again** reruns it on the same clip at no cost.
4. **Check** (on by default, about 2 cents). The page builds one image of six
   moments, each video frame next to the avatar at the same instant, and
   `grok-4.7` vision scores each body part, lists problems and, below 60,
   writes a better video prompt. **Film another take** uses it. Retakes are
   never automatic, since each one is a clip on the visitor's account.

The **Filmed by Grok** card shows the score, the shot Grok planned and what each
call cost, from the `cost_in_usd_ticks` xAI reports on every answer.

**Bring your own key, and how it travels.** Every xAI call goes from the
visitor's browser straight to `api.x.ai` (xAI answers cross-origin requests from
any site), with the key the visitor pasted. three.ws never receives the key, and
the platform's own xAI key is never used: the feature has no server code that
could reach it. The key is kept in `sessionStorage` for the tab, or in
`localStorage` when the visitor ticks **Remember on this device**, and **Forget
key** removes it. Requests are sent with `store: false`.

One request does pass through three.ws: the finished clip. xAI's video host
(`vidgen.x.ai`) sends no CORS headers, so the page cannot read its pixels.
[`GET /api/grok-film-video?url=`](../api/grok-film-video.js) fetches that one
public file and streams it back. It accepts only `https://vidgen.x.ai/xai-vidgen-bucket/xai-video-<id>.mp4`,
follows no redirects, requires `video/mp4`, caps the size at 100 MB, stores
nothing (`cache-control: private, no-store`) and allows 20 clips per 10 minutes
per IP.

Code: [src/grok-film.js](../src/grok-film.js) (xAI calls, prompts, validation),
[src/video-to-motion-grok.js](../src/video-to-motion-grok.js) (panel, run,
check image, card). Tests: [tests/grok-film.test.js](../tests/grok-film.test.js).
Proof in a real browser:

```bash
# UI states and a rejected key, free
node scripts/grok-film-e2e.mjs --base http://127.0.0.1:3000 --out /tmp/grok-film
# A full live run on the key in XAI_BYOK_KEY (about $0.15 on lite, $0.90 on full)
XAI_BYOK_KEY=xai-... node scripts/grok-film-e2e.mjs --base http://127.0.0.1:3000 --live --move "jumping jacks" --quality full --out /tmp/grok-film
```

The script fails if the key is ever sent anywhere but `api.x.ai`.

## See it in your room

The **See it in your room** card puts the captured move in AR, life size, on the avatar you chose (or the whole cast when Who is set to everyone). [src/video-to-motion-ar.js](../src/video-to-motion-ar.js) picks the hand-off by device:

- **iPhone or iPad in Safari:** the animated GLB is baked to a USDZ on the device (`glbBlobToAnimatedUsdzBlob` with `MOTION_AR_OPTIONS`, see [ar.md](ar.md)) and opens in Quick Look. Nothing is uploaded and no account is needed.
- **Android, an in-app iOS browser, or a computer:** the GLB is hosted through `POST /api/avatar/presign-glb` (an account, as for FBX) and handed to `/ar/view`, which opens Scene Viewer or WebXR on Android and bakes the moving USDZ itself on an iPhone. A computer shows a QR code of that link.

Signed out, the card says to sign in and that an iPhone needs no account.

## What leaves your device

In the default mode the video is never uploaded, and neither is the motion. Your
avatar is uploaded only if you ask for an FBX, and a clip only if you save it.
The pose model is Google MediaPipe: its files download from Google, and the
library sends Google usage statistics, which contain no pictures. Choosing
**On the server** uploads the video to the capture worker. **Describe a move**
sends your move and key to xAI from your browser, and passes the finished clip
through three.ws once so the page can read it.

## How it works

1. **Find everyone** ([capture.js](../src/group-mocap/capture.js),
   [tracks.js](../src/group-mocap/tracks.js)). Eight times a second the picture
   is searched in overlapping square tiles, so people in a wide shot are still
   large enough to detect. Performers are named A, B, C and D from left to right
   in the clearest frame, then followed outward from it by position, speed, size
   and the colours they wear. Clothing is scored against the whole cast: a white
   shirt is never handed to either of two dancers in yellow, while two people in
   the same costume are told apart by movement alone.
2. **Read every frame.** 33 body points per performer, from a crop around their
   own track. A body that fits someone else's track or clothes better is
   refused, and a miss is retried at other crop sizes.
3. **Place the cast** ([formation.js](../src/group-mocap/formation.js)). Sideways
   position comes from the picture, depth from apparent size and from where the
   feet meet the floor. Two people who cross are set apart in depth. Short jumps
   are recognised when both feet and the hips rise together.
4. **Solve the joints** ([solver.js](../src/group-mocap/solver.js)). The same
   landmark-to-rotation solve as the capture worker, with smoothing that adds no
   delay. Frames where left and right were reported the wrong way round are put
   right. Readings that keel over beside a gap are dropped before the gap is
   bridged. Planted feet are held on one spot, first by moving the body and then
   by bending the leg.
5. **Perform** ([stage.js](../src/group-mocap/stage.js)).
   [src/animation-retarget.js](../src/animation-retarget.js) binds each clip to
   its avatar, whatever the rig: Mixamo, Avaturn, VRM, Daz and MakeHuman names
   are all mapped by [src/glb-canonicalize.js](../src/glb-canonicalize.js).
   [video-export.js](../src/group-mocap/video-export.js) renders the MP4 frame by
   frame, so it is the same on a slow machine and a fast one.

Tracking, staging and the foot lock are ported from
[MOV2RIG](https://github.com/dextune/mov2rig) by DEXTUNE (MIT, see
[NOTICE](../NOTICE)).

### Limits

- One camera cannot see behind a body. A hidden arm or leg, and all depth, is an
  estimate. The **seen** figure next to each performer is the share of frames
  they were actually read in.
- Split the video at cuts. A camera that pans or zooms moves the whole cast.
- Long full skirts hide the knees, so leg detail there is a guess.
- Faces and fingers are not captured in the browser. Server capture solves
  fingers for one person; [/mocap-studio](https://three.ws/mocap-studio) records
  faces.

### Use the engine in code

```js
import { captureGroup, swapPerformers } from './src/group-mocap/capture.js';

const capture = await captureGroup(file, {
	count: 0, // 0 works it out, or 1 to 4
	onProgress: ({ stage, done }) => console.log(stage, done),
});
for (const p of capture.performers) {
	// p.clip is AnimationClip JSON on the canonical skeleton, with root motion.
	console.log(p.id, p.seen, p.clip.duration);
}
// Performers A and B were mixed up from frame 120 on:
const fixed = swapPerformers(capture, 'A', 'B', 120);
```

## Server capture

Choose **On the server** for one person with finger detail. It needs an account,
uploads the video (up to 256 MB) and runs `workers/model-video2motion`, which
tracks hands as well as the body. 360 clips always use it. If the worker is down
the page says so and offers to capture in the browser instead.

## 360 clips: click the person

Both [/video-to-motion](https://three.ws/video-to-motion) and
[/motion-swap](https://three.ws/motion-swap) accept a stitched 360 clip from any
360 camera (Insta360, Ricoh Theta, GoPro Max, and so on). Drop an equirectangular
MP4, MOV, or WebM and the page reads the container's track size without decoding
it. A 2:1 frame switches the page into 360 mode with a **360 clip** badge.
Not a 360 clip after all? **This is a regular video** hands the file back to the
normal capture path.

1. A sphere preview opens. Drag to look around (arrow keys when it has focus),
   scrub the clip, then click the person to follow. A ring marks the spot and the
   readout names the yaw and pitch it sends.
2. **Track the person I picked** sends the pick. **Pick for me** sends no subject
   and the worker chooses.
3. When the worker also returns a `reframe_url`, a **What the tracker followed**
   panel plays that flat view beside the avatar, synced to the same timeline. A
   worker that does not return one just leaves the panel hidden.

Raw `.insv`, `.insp`, and `.lrv` files are not stitched, so motion cannot read
them. The page says so and points to exporting a 360 MP4 from Insta360 Studio or
the camera app. For a 3D scene from raw files use [/capture](https://three.ws/capture).

### Request fields

On `POST /api/motion-swap` (the job request) the pages add:

```json
{ "projection": "equirect", "subject": { "yaw_deg": 34.5, "pitch_deg": -28.1, "t_s": 0 } }
```

- `yaw_deg` is -180 to 180. 0 is the frame centre and it grows to the right.
- `pitch_deg` is -90 to 90. 0 is the horizon and it grows upward.
- Pixel mapping: `yaw = (x / W - 0.5) * 360`, `pitch = (0.5 - y / H) * 180`.
  This is the same convention as ffmpeg's `v360` filter, so
  `v360=e:flat:yaw=<yaw>:pitch=<pitch>` centres the clicked person.
- `t_s` is the clip time of the click, 0 to 90 seconds; the API refuses any
  other value with `invalid_subject` and passes it through to the worker. The
  current worker accepts it but starts tracking at the first frame from the
  given direction, so pick the person where they appear at the start when you
  can.
- `subject` is omitted for **Pick for me**. A regular video sends neither field.

The result may carry `reframe_url` and `subject_track`. The status reply always
carries `error_code`: null, or `subject_not_found` when the worker found no one
on the sphere or never saw the person that was picked. That code shows **We
lost track of the person** with the worker's own message and a one-click way
back to the picker. Every other failure is an opaque `internal error (ref <id>)`.

### Limits

Uploads are capped at 256 MB on both pages, the same as the worker's
`MAX_VIDEO_BYTES`. A 3840 x 1920 export is plenty for tracking a person; a
longer or higher-resolution clip should be trimmed or exported smaller. The
logic lives in [src/motion-360.js](../src/motion-360.js) and is covered by
[tests/motion-360.test.js](../tests/motion-360.test.js).

## Why BVH is on the canonical skeleton, not the previewed avatar

A BVH carries no mesh, only a skeleton and its motion. Mixamo's own BVH
downloads use Mixamo's fixed skeleton proportions regardless of which
character you previewed the clip on, because a BVH is meant to be
re-retargeted in your own DCC tool rather than played back as-is. This page
follows the same convention: the BVH always uses the platform's canonical
rest pose, so it stays stable across avatar choices and matches what every
other BVH-producing pipeline on three.ws already does.

## Related

- [`dance-video-to-avatars`](../.agents/skills/dance-video-to-avatars/SKILL.md): the skill that teaches an AI agent this job, on the page or with MOV2RIG on your own machine
- [/motion-swap](https://three.ws/motion-swap): server capture, composited back into the source video instead of exported as a file
- [/animations](https://three.ws/animations): the clip library a saved capture lands in
- [/mocap-studio](https://three.ws/mocap-studio): live face and body mocap, not from a video file
- [docs/motion-swap.md](motion-swap.md) · [docs/animations.md](animations.md)
- [docs/motion-network-plan.md](motion-network-plan.md): plan to connect motion.three.ws, this page, /pose, the gallery and the marketplace
