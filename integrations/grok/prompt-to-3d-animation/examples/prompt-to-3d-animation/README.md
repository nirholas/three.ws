---
title: Prompt to 3D Animation
seo_title: "AI Motion Capture: Text to 3D Animation with Grok Imagine"
description: Type a move, have Grok Imagine film a person doing it, find the pose in every frame in the browser, and download it on a rigged 3D character as a GLB.
type: app
level: intermediate
languages: [typescript]
capabilities: [structured-output, streaming, reasoning, video-generation, image-generation, image-understanding]
models: [grok-4.7, grok-imagine-video-1.5, grok-imagine-video-1.5-lite, grok-imagine-image-2.0]
env: [XAI_API_KEY]
icon: person
authors: [nirholas]
date: 2026-12-18
---

# Prompt to 3D Animation

This app turns a few words, like "a victory dance" or "a zombie walk", into an animated 3D character you can drop into a game engine or a three.js scene. It shows how to use Grok Imagine as a motion-capture studio: Grok writes a video prompt made for capture, Grok Imagine films a person doing the move, pose estimation in the browser finds the skeleton in every frame, and the motion goes onto a rigged character. Then Grok looks at the video and the animation side by side and says whether they match.

Animation is one of the slowest and most expensive parts of making a game. Here a clip costs about as much as a few seconds of video. You download it as an animated GLB, with a BVH of the skeleton for other animation tools.

## What you'll learn

- Plan a video for a downstream task with structured output: a prompt tuned for capture, the clip's length, whether it loops, and its key poses, checked against a schema before anything uses it
- Film with Grok Imagine text-to-video, or draw a reference picture first and animate it with image-to-video
- Poll a video job for its progress and download the result before its URL expires
- Use Grok as a judge: send one image of the video and the animation side by side, get a structured verdict with a score per body part and named problems, and retry once with a better prompt when it fails
- Keep the API key on a small Node server, stream each step to the page with server-sent events, and add up what each call cost
- Run MediaPipe pose estimation on every frame in Web Workers, clean up the motion, and retarget it onto any humanoid rig as bone rotations

## Run it

You need Node.js 22.13 or later and an xAI API key. Every run is billed to that key (see the cost table below). Put the key in `.env` at the root of the repository as `XAI_API_KEY=your-key`, or export `XAI_API_KEY` in your shell. The root is three folders above `typescript/`: the npm scripts pass `--env-file-if-exists=../../../.env` to Node, so a `.env` in `typescript/` or anywhere else is ignored. If no key is set, the server says so when it starts, with the full path it reads.

```bash
cd examples/prompt-to-3d-animation/typescript
npm install
npm run web                 # or PORT=3001 npm run web
```

The server listens on 127.0.0.1, port 3000, or the port in `PORT`. If the port is taken, it says so and suggests `PORT=`. The first start downloads MediaPipe's pose model (30 MB) into `models/` and checks its checksum. Open http://localhost:3000, type a move or click one of the samples, and click **Animate**. The page works like a notebook. Each step appears as a cell as it runs: the plan, with Grok's reasoning and the video prompt it wrote; the filming, with its progress; the capture, frame by frame; the motion's numbers; and the check, with the frames Grok compared and its verdict. When it's done, the video and the 3D character play side by side on the right, in step. Drag the 3D view to orbit it, and drag the slider to scrub both. **Download GLB** saves the animation on the character, and the files are also saved to `output/<move>/`. **Stop** stops the run at any point, but a video that has started still renders and is billed, because the API can't cancel one.

While the capture runs, the video panel already plays the filmed clip, and the log follows the step that's running.

The run is done when the **Export** cell turns green and says *Saved*: the video and the 3D character then play side by side, the check's verdict is under them, **Download GLB**, **BVH**, **Video** and **Report** appear, and the line under the buttons names the folder the files were saved to.

Only one person's motion can be captured. The plan step checks the move first: an animal ("a cat jumping"), a vehicle, an object or a group stops there with a message, before any video is paid for, and so does a move Grok won't film, such as graphic violence. Either way the message says what the plan cost, about a cent. "A person pouncing like a cat" is fine.

Under **Options** you can describe how the move is performed, set the length, choose image-to-video or the cheaper `grok-imagine-video-1.5-lite` model, make the clip loop or play once, and take the travel out of the motion so the character moves on the spot, centered (**Travel: In place**, which applies to both the GLB and the BVH). You can also load your own GLB or VRM humanoid to get the motion on it instead of the mannequin, or capture a video of your own instead of filming one. **Retry once if the check fails** is off by default, because a retake bills a second video; next to it the page shows what that video would add.

To make an animation from the terminal instead, pass the move. Terminal mode reads the video in headless Chromium, which you install once with Playwright. On Linux, add `--with-deps` to also install the system libraries Chromium needs (it uses `sudo apt-get`); without them Chromium fails to start with a missing-library error. `npm test` needs the same browser.

```bash
npx playwright-core install chromium               # macOS and Windows
npx playwright-core install --with-deps chromium   # Linux
npm start -- "a zombie walk"
npm start -- "a zombie walk" --style "slow and stiff" --lite --in-place
npm start -- "my dance" --video ./my-dance.mp4 --character ./my-character.vrm
```

`npm start` with no move prints the usage and exits without calling the API; `npm start -- --demo` runs the sample move, "a victory dance", which is billed like any run. `--retry` lets a failed check film one more take. A run in the terminal is done when it prints `Saved to <full path>/output/<move>/: ...` and `Total cost: $...`. `npm start -- --help` lists the options. Both versions save `output/<move>/<move>.glb`, `<move>.bvh`, `video.mp4`, `check.png` (the frames Grok compared), and `report.json`, with each step's settings, what it cost, and the verdict, plus each take's own video. A second run of the same move goes to `output/<move>-2/`, so nothing is overwritten.

If the check can't run, the animation is still saved, unchecked. If a retry fails, the first take is kept. With the retry on, if the capture refuses the first take because it lost the body ("Pose tracking lost the full body in N% of frames", which happens when the body leaves the picture and also when the pose model can't follow it, as in a flip), that take is filmed once more with the framing rules repeated, before any check is paid for; that uses the run's one retry, and `report.json` says why under `refilmed`.

A run films one clip of 5 to 8 seconds and, only when the retry is on and the check fails or the capture loses the body, one more, never more. Almost all of the cost is the video, at 720p:

| Video model | Billed per second | 5 s clip | One-take run (plan + clip + check) | Measured |
| --- | --- | --- | --- | --- |
| `grok-imagine-video-1.5` (default) | $0.14 | $0.70 | $0.71 (5 s); $0.86 to $1.20 (6 to 8 s) | 8 runs, 2026-12-19 |
| `grok-imagine-video-1.5-lite` (`--lite`) | $0.03 | $0.15 | $0.17 to $0.19 | 8 runs, 2026-12-19 |

The plan costs about $0.006 to $0.015 and each look of the check usually $0.005 to $0.025, once $0.05 when it reasoned for 6,800 tokens (`grok-4.7`, from the API's `cost_usd`). Reference mode adds $0.04 for the picture, and lite billed $0.16 rather than $0.15 for a 5-second clip made from a picture. A run that films a second take costs about twice as much: $1.44 to $1.48 for two 5-second takes on the default model, and $0.36 (text) to $0.49 (reference) on lite. The page and the terminal show what each run actually cost, from the API's own figures, and `report.json` keeps them.

Filming (render plus download) took 18 to 25 seconds on lite and about 35 seconds on the default model. Most of a run's time is finding the pose, which runs on the GPU when the browser has one. We only measured the CPU path, with no GPU: on an 8-core machine, 0.3 to 1.1 seconds a frame, so a one-take run of a 5-second clip took 1.6 to 2.8 minutes end to end, and a two-take run 5.2 to 6.7 minutes; on a shared 4-core machine, 1.2 to 2 seconds a frame, so 4 to 7.5 minutes for a 6- to 8-second clip. The very first run also downloads the pose model, which took about 3.5 minutes here.

## How it works

The Grok steps are in `src/animation.ts`:

1. `planShot()` streams a shot plan from `grok-4.7` as structured output. The system prompt asks for what pose estimation needs: one person, the whole body in frame from head to feet (at the top of a jump too), a static shot that never follows the person, a plain evenly lit room, fitted clothes that contrast with the background, and the view that shows the move best. The plan also says how long the clip is, whether it should loop, and its key poses. `toJson()` checks it with `checkPlan()` from `src/schemas.ts`, which rejects a malformed plan and clamps the numbers, because model output is never trusted as is.
2. `filmMove()` starts the video with `client.videos.generate()`, at 720p for the plan's length, and polls `client.videos.get()` every three seconds for its progress. In reference mode it first draws the performer standing in the start pose with `grok-imagine-image-2.0` and passes that picture as `image`, which makes it image-to-video. Pinning the first frame is meant to keep the body steadier; `LIVE_COMPARE=1 npm run test:live` films each sample move both ways so you can compare them on your own account. On our two live pairs (a victory dance and a zombie walk) both ways passed first time; image-to-video scored the same or a little higher (76 against 72, 85 and 85) and shook less (20 against 28 and 5 against 9 degrees a second), at $0.05 more a run. That's too few runs to call, so text to video stays the default: one call and no image cost. A refused prompt, a video that fails, and one that moderation blocks each get their own error. The video's URL is temporary, so it's downloaded right away, through `downloadMedia()` in `src/media.ts`, which only follows https URLs that don't resolve to a private network.
3. `judgeMotion()` sends one image, moments of the video each next to the same moment of the mannequin seen from the same camera, along with the measured noise and foot slide, which stills can't show. It asks for a score per body part, a list of problems from a fixed set (swapped limbs, wrong facing, a wrong pose, jitter, sliding feet, floating, a cropped body), an overall score, and, when the score is under 60, a better video prompt. It judges the capture, not the performance: the mannequin should copy the video even when the person throws the wrong punch. In a side view a vision model can't reliably tell the near arm from the far one, so each render is labeled with the side of the mannequin nearer the camera, measured in the 3D scene, and the prompt says to compare near with near. Reasoning effort is low, because the picture says where to look.
4. `checkTake()` decides what a verdict costs you. Judging the same image twice can disagree (on one live take, 52 with "swapped limbs" and then 74), and a failed check pays for a new video, so a failed check is judged once more, for about a cent, and the better verdict counts. Only a low score films again: swapped limbs or the wrong facing on an otherwise good take come from the capture, and a new video wouldn't fix them.

The capture and the motion run in the browser, in `public/motion/`, as plain JavaScript modules, so the page needs no build step:

1. `public/capture/capture.js` reads every frame of the clip from a `<video>` element and hands it to MediaPipe Pose Landmarker (the heavy model) in a Web Worker, which returns 33 landmarks in the picture and 33 in meters around the hips. With a GPU it runs on the GPU. Without one, the clip is split into stretches that several workers read at once.
2. `landmarks.js` fills short gaps where the model lost a joint and smooths every joint with a One Euro filter run forwards and backwards, so it doesn't lag. The world landmarks give the pose but not where the person is, so the hips' position comes from the picture: how big the body looks gives its distance from the camera.
3. `retarget.js` turns the joints into bone rotations. For each bone it builds a full orientation from two directions, the bone itself and the axis its joint bends around (the elbow's or the knee's), measures the same on the character in its rest pose, and rotates the bone by the difference. That keeps each limb's twist, works on any humanoid in any rest pose, and never stretches a bone. It also finds the floor from where the feet rest.
4. `cleanup.js` works on the character's own feet, because its legs aren't the performer's. It finds the frames where a foot is planted, moves the hips so a planted foot stays where it landed, bends the leg with two-bone IK to pin it exactly, and keeps feet out of the floor. For a move that loops, it finds the stretch that repeats best and blends the end into the start. The travel goes on the root bone above the hips, which is what game engines read as root motion; a rig without one keeps it on the hips.
5. `rig.js` finds the humanoid bones in a character, from a VRM file's own list or by name: Mixamo, Unreal, Blender, VRoid, and plain names all work. `mannequin.js` builds the bundled character in code: a jointed mannequin with its left side blue and its right side orange, so a swapped limb is easy to spot.
6. `render.js` renders the mannequin from the video's camera for the check, labeling each render with the side nearer the camera, and `export.js` writes the clip, named after the move, as a GLB with `GLTFExporter` and as a BVH.

`src/server.ts` is a small `node:http` server. It runs the Grok steps for the page and streams their progress as server-sent events, takes the contact sheet the page renders for the check, and saves what the page exports next to the video. It keeps count of retries and checks, so the page can't ask for more, and it only answers requests from its own page on localhost: other hosts are refused, and the API steps need a token the server writes into the page. `src/index.ts` and `src/pipeline.ts` do the same run in the terminal, with `src/capture.ts` running the browser code in headless Chromium.

## What works and what doesn't

We filmed and captured eight Grok Imagine clips live: a jab-cross (three takes), a victory dance and a zombie walk (each both ways), sitting down on a chair, and a backflip. Imagine followed the shot plan every time: one person, a camera that doesn't move, a plain room, and the whole body in frame from head to feet. Seven of the eight were captured with the full body found in every frame. Grok's check passed six of them and split on the seventh, a shaky jab-cross take, and the six we also compared by eye are usable or nearly so:

- **Steps, stances, arm swings and sitting** match moment by moment: the jab-cross with the right arm in front, the victory dance's raised fists on the right side, the zombie walk's reaching arms, the sit. Foot locking kept planted feet within 0.04 to 0.22 cm a frame.
- **A hunched back comes out flatter.** The zombie walk's drooped head and rounded upper back are less bent on the mannequin.
- **Fast arms can stay shaky.** After filtering, frame-to-frame noise was 5 to 20 degrees a second on most clips, but 28 on the text-to-video victory dance and 33 on one jab-cross take, which you can see in the arms.
- **Flips are hit and miss.** The backflip clip was exactly what the plan asked for, but the pose model loses a body that's upside down, so 59% of frames had no full body and the run was refused before anything was retargeted. A later backflip (2026-12-20, on the web page) was tracked in 63% of frames, just over the 60% the capture needs, and passed the check at 75/100 with the airborne part approximate. Both ran before the jump fixes below; no flip has been filmed since, so whether those help flips is untested. Its BVH knee channels used to flip between equivalent angles (-174, +168, +26 degrees, 18 times), which made a BVH player spin the knee; the BVH now keeps every channel continuous, with the legs, spine and hips written in Y, Z, X order so a knee bent past 90 degrees or the hips going round stay clear of the Euler lock.

We also ran the capture on 13 real videos of people from Wikimedia Commons. Only three came out usable as they were, because most broke the rules the shot plan gives Imagine: other people in view (the pose jumped to a bystander), a panning camera, a small performer, a body that leaves the frame, or equipment that hides the legs. That's what the plan is for, and it's why your own videos, under **Options**, work best when they follow the same rules.

On 2026-12-19 we also ran a jump, a wave, a squat, a 360° spin and an overhead jump on `grok-imagine-video-1.5-lite` in the terminal, a side lunge on lite through the web page (86/100), a jab-cross on lite in reference mode (52, then 80 on the retake), and a jump (three times) and a wave on the default model, all as 5-second clips, and checked every GLB with the Khronos glTF validator (the `gltf-validator` npm package, which is a JavaScript library with no command line: `validateBytes()` from Node; no errors; one warning, a skinned mesh that isn't a root node, which three.js and Blender ignore), with every animation 5 s long, no NaNs and unit quaternions:

- **Lite works for most moves.** The wave (front), squat (side, 88/100) and spin (the hips turn 176°, every facing labeled correctly) came out usable. Lite costs about a fifth of the default and renders faster. On the wave, the one move both models filmed cleanly, both captures were smooth (4 and 5 degrees a second of noise) and passed.
- **Jumps were cropped at the top.** Before the fix, all three jump takes, on both models, let the head leave the top of the frame at the peak, and one lite take had the body out of frame in 74% of frames, so the capture refused it. The plan now asks Imagine to frame for the highest point, and all five jump takes filmed since, on both models, kept the whole body in frame. A take that still leaves the frame is filmed once more.
- **Jumps lost their flight.** Foot locking used to pull the hips back down between plants, so a 0.22 m jump came out 0.03 m high. Fixed: replaying the same capture now keeps 0.22 m.
- **The check could get left and right backwards on a front view.** Judging the same correct wave three times gave 52, 90 and 42 (once "swapped limbs"), which can pay for a retake that's not needed. The judge now compares limbs by where they are in the picture: the same sheet scored 82, 82 and 88, and a deliberately mirrored copy was still called swapped three times out of three.
- **Imagine can draw the camera.** One lite clip put a camera on a tripod in the room, because the plan's prompt asked for "a camera locked off on a tripod". The plan now asks for a static shot and tells the planner not to name a tripod or a camera.
- **Three-quarter views can over-turn.** On one default-model jump filmed in a three-quarter view, the mannequin turned closer to side-on than the person, and the check failed it (52) for facing; the retake, filmed from the side, passed (72).
- **The check is still noisy on jumps.** Jump takes scored 38 to 72, some of them when the capture looked right by eye, sometimes because the judge objected to the performance (for example "jumping jacks rather than a jump"), which it's told to ignore.

When Grok does score a take low and the retry is on, the app films one more take with a better prompt.

## Tests

`npm test` runs the unit tests (filters, retargeting with known poses, the schemas, the BVH and GLB writers, the URL and path checks), then the whole pipeline and the page end to end against a mock of the API in `test/mock-grok.ts`, with real pose estimation on the clips in `test/fixtures/`. `npm run test:live` runs the sample moves against the real API, keeping a running total of what it spent and stopping before it could pass $15 (`LIVE_CAP_USD`); `LIVE_COMPARE=1` films each move both ways. `npm run typecheck` checks the TypeScript and the browser code's JSDoc types.

The fixture clips are from Wikimedia Commons; see `NOTICE` for their licenses.
