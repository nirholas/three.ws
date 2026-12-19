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

This app turns a few words, like "a backflip" or "a victory dance", into an animated 3D character you can drop into a game engine or a three.js scene. It shows how to use Grok Imagine as a motion-capture studio: Grok writes a video prompt made for capture, Grok Imagine films a person doing the move, pose estimation in the browser finds the skeleton in every frame, and the motion goes onto a rigged character. Then Grok looks at the video and the animation side by side and says whether they match.

Animation is one of the slowest and most expensive parts of making a game. Here a clip costs about as much as a few seconds of video. You download it as an animated GLB, with a BVH of the skeleton for other animation tools.

## What you'll learn

- Plan a video for a downstream task with structured output: a prompt tuned for capture, the clip's length, whether it loops, and its key poses, checked against a schema before anything uses it
- Film with Grok Imagine text-to-video, or draw a reference picture first and animate it with image-to-video
- Poll a video job for its progress and download the result before its URL expires
- Use Grok as a judge: send one image of the video and the animation side by side, get a structured verdict with a score per body part and named problems, and retry once with a better prompt when it fails
- Keep the API key on a small Node server, stream each step to the page with server-sent events, and add up what each call cost
- Run MediaPipe pose estimation on every frame in Web Workers, clean up the motion, and retarget it onto any humanoid rig as bone rotations

## Run it

You need Node.js 22.13 or later. Put your API key in `.env` at the root of the repo, or export `XAI_API_KEY`.

```bash
cd examples/prompt-to-3d-animation/typescript
npm install
npm run web
```

The first start downloads MediaPipe's pose model (30 MB) into `models/` and checks its checksum. Open http://localhost:3000, type a move or click one of the samples, and click **Animate**. The page works like a notebook. Each step appears as a cell as it runs: the plan, with Grok's reasoning and the video prompt it wrote; the filming, with its progress; the capture, frame by frame; the motion's numbers; and the check, with the frames Grok compared and its verdict. When it's done, the video and the 3D character play side by side on the right, in step. Drag the 3D view to orbit it, and drag the slider to scrub both. **Download GLB** saves the animation on the character, and the files are also saved to `output/<move>/`. **Stop** stops the run at any point, but a video that has started still renders and is billed, because the API can't cancel one.

Under **Options** you can describe how the move is performed, set the length, choose image-to-video or the cheaper `grok-imagine-video-1.5-lite` model, make the clip loop or play once, and take the travel out of the motion so the character moves on the spot. You can also load your own GLB or VRM humanoid to get the motion on it instead of the mannequin, or capture a video of your own instead of filming one.

To make an animation from the terminal instead, pass the move. Terminal mode reads the video in headless Chromium, which you install once:

```bash
npx playwright-core install chromium
npm start -- "a backflip"
npm start -- "a zombie walk" --style "slow and stiff" --lite
npm start -- "my dance" --video ./my-dance.mp4 --character ./my-character.vrm
```

`npm start -- --help` lists the options. Both versions save `output/<move>/<move>.glb`, `<move>.bvh`, `video.mp4`, `check.png` (the frames Grok compared), and `report.json`, with each step's settings, what it cost, and the verdict, plus each take's own video. A second run of the same move goes to `output/<move>-2/`, so nothing is overwritten.

If the check can't run, the animation is still saved, unchecked. If a retry fails, the first take is kept.

A run films one clip of 5 to 8 seconds and, if the check fails, one more, never more. These are estimates from the published prices, because this example was built without an API key: a clip from `grok-imagine-video-1.5` at $0.08 a second is $0.40 to $0.64, the plan and the check add about $0.015 together (about 500 input and 1,100 output tokens for the plan, 2,300 and 430 for the check, at $2 and $6 per million), so a run is about $0.42 to $0.66, and up to $1.31 when it films a second clip. With `grok-imagine-video-1.5-lite` ($0.02 a second) a clip is $0.10 to $0.16, and reference mode adds $0.04 for the picture. The page and the terminal show what each run actually cost, from the API's own figures, and `report.json` keeps them. Finding the pose runs on the GPU when the browser has one. We only measured the CPU path, on a shared 4-core cloud machine with no GPU: from 0.5 seconds a frame when the machine was quiet to 1.8 seconds a frame when other jobs were running, so 2 to 7 minutes for an 8-second clip at 30 frames a second.

## How it works

The Grok steps are in `src/animation.ts`:

1. `planShot()` streams a shot plan from `grok-4.7` as structured output. The system prompt asks for what pose estimation needs: one person, the whole body in frame from head to feet, a camera locked off on a tripod, a plain evenly lit room, fitted clothes that contrast with the background, and the view that shows the move best. The plan also says how long the clip is, whether it should loop, and its key poses. `toJson()` checks it with `checkPlan()` from `src/schemas.ts`, which rejects a malformed plan and clamps the numbers, because model output is never trusted as is.
2. `filmMove()` starts the video with `client.videos.generate()`, at 720p for the plan's length, and polls `client.videos.get()` every three seconds for its progress. In reference mode it first draws the performer standing in the start pose with `grok-imagine-image-2.0` and passes that picture as `image`, which makes it image-to-video. Pinning the first frame is meant to keep the body steadier; `LIVE_COMPARE=1 npm run test:live` films each sample move both ways so you can compare them on your own account. Text to video is the default because it's one call and no image cost. A refused prompt, a video that fails, and one that moderation blocks each get their own error. The video's URL is temporary, so it's downloaded right away, through `downloadMedia()` in `src/media.ts`, which only follows https URLs that don't resolve to a private network.
3. `judgeMotion()` sends one image, moments of the video each next to the same moment of the mannequin seen from the same camera, along with the measured noise and foot slide, which stills can't show. It asks for a score per body part, a list of problems from a fixed set (swapped limbs, wrong facing, a wrong pose, jitter, sliding feet, floating, a cropped body), an overall score, and, when the score is under 60, a better video prompt. Only a low score films again: swapped limbs or the wrong facing on an otherwise good take come from the capture, and a new video wouldn't fix them. Reasoning effort is low, because the picture says where to look.

The capture and the motion run in the browser, in `public/motion/`, as plain JavaScript modules, so the page needs no build step:

1. `public/capture/capture.js` reads every frame of the clip from a `<video>` element and hands it to MediaPipe Pose Landmarker (the heavy model) in a Web Worker, which returns 33 landmarks in the picture and 33 in meters around the hips. With a GPU it runs on the GPU. Without one, the clip is split into stretches that several workers read at once.
2. `landmarks.js` fills short gaps where the model lost a joint and smooths every joint with a One Euro filter run forwards and backwards, so it doesn't lag. The world landmarks give the pose but not where the person is, so the hips' position comes from the picture: how big the body looks gives its distance from the camera.
3. `retarget.js` turns the joints into bone rotations. For each bone it builds a full orientation from two directions, the bone itself and the axis its joint bends around (the elbow's or the knee's), measures the same on the character in its rest pose, and rotates the bone by the difference. That keeps each limb's twist, works on any humanoid in any rest pose, and never stretches a bone. It also finds the floor from where the feet rest.
4. `cleanup.js` works on the character's own feet, because its legs aren't the performer's. It finds the frames where a foot is planted, moves the hips so a planted foot stays where it landed, bends the leg with two-bone IK to pin it exactly, and keeps feet out of the floor. For a move that loops, it finds the stretch that repeats best and blends the end into the start. The travel goes on the root bone above the hips, which is what game engines read as root motion; a rig without one keeps it on the hips.
5. `rig.js` finds the humanoid bones in a character, from a VRM file's own list or by name: Mixamo, Unreal, Blender, VRoid, and plain names all work. `mannequin.js` builds the bundled character in code: a jointed mannequin with its left side blue and its right side orange, so a swapped limb is easy to spot.
6. `render.js` renders the mannequin from the video's camera for the check, and `export.js` writes the clip, named after the move, as a GLB with `GLTFExporter` and as a BVH.

`src/server.ts` is a small `node:http` server. It runs the Grok steps for the page and streams their progress as server-sent events, takes the contact sheet the page renders for the check, and saves what the page exports next to the video. It keeps count of retries and checks, so the page can't ask for more, and it only answers requests from its own page on localhost: other hosts are refused, and the API steps need a token the server writes into the page. `src/index.ts` and `src/pipeline.ts` do the same run in the terminal, with `src/capture.ts` running the browser code in headless Chromium.

## What works and what doesn't

This example was built without an API key, so the capture was tested on 13 real videos of people from Wikimedia Commons instead of Grok Imagine clips, each cut to 8 seconds and saved as MP4 like an Imagine clip. Three came out usable as they were: a back squat, a side-view kettlebell squat, and jumping jacks into a burpee. A fourth, a kettlebell squat filmed from below, was right in 7 of 8 moments we compared. These clips all have what the shot plan asks for: one person, a camera that doesn't move, the whole body in view, and a body that fills a good part of the frame. Filtering cut the frame-to-frame shake by 2 to 5 times on every clip, and foot locking kept planted feet within 0.13 cm a frame on the usable ones.

What didn't work broke one of those rules:

- **Other people in view.** In a gym full of onlookers, the pose jumped from the performer to someone standing behind.
- **A moving camera or a small performer.** A backflip filmed by a panning camera from far away came out flipping in the wrong places. A karate kata with the performer at a quarter of the frame's height was right in its stances but faced the wrong way in some moments, and at a sixth of the height the person was found in only 22% of frames.
- **A body that leaves the frame.** Clips where the head or feet are cut off for long are refused with "No full body found in N% of frames", before anything is retargeted.
- **Fast flips with motion blur, and equipment that hides the legs.** A breakdance air flare and a barbell snatch shot from the floor were only partly right.

Whether Grok Imagine follows the shot plan well enough is what a live run will show. The check is there for the clips that don't: when Grok scores the match low, the app films one more take with a better prompt. You can also capture a video of your own instead, under **Options**; the same rules apply to it.

## Tests

`npm test` runs the unit tests (filters, retargeting with known poses, the schemas, the BVH and GLB writers, the URL and path checks), then the whole pipeline and the page end to end against a mock of the API in `test/mock-grok.ts`, with real pose estimation on the clips in `test/fixtures/`. `npm run test:live` runs the sample moves against the real API, keeping a running total of what it spent and stopping before $15. `npm run typecheck` checks the TypeScript and the browser code's JSDoc types.

The fixture clips are from Wikimedia Commons; see `NOTICE` for their licenses.
