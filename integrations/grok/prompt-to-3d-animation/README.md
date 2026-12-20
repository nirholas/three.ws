# Prompt to 3D Animation: AI Motion Capture from Text

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node.js 22.13+](https://img.shields.io/badge/node-%3E%3D22.13-339933?logo=node.js&logoColor=white)](examples/prompt-to-3d-animation/typescript/package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](examples/prompt-to-3d-animation/typescript/src)
[![three.js](https://img.shields.io/badge/three.js-000000?logo=three.js&logoColor=white)](https://threejs.org)

**Turn a text prompt like "a victory dance" or "a zombie walk" into an animated, rigged 3D character you can
download as a GLB (glTF) file and a BVH.** Grok plans a shot made for motion capture, Grok Imagine films a person
doing the move, MediaPipe pose estimation finds the skeleton in every frame in the browser, and the motion is
retargeted onto a humanoid rig. Then Grok vision compares the video with the animation and scores the match.

It's text-to-motion and markerless motion capture in one TypeScript app, with no mocap suit, no camera and no
animator. A clip costs about as much as a few seconds of AI video: **$0.71 to $1.20 a run** on the default video
model and **about $0.18 with `--lite`** in our live tests.

![The app after a run: the source video and the animated 3D mannequin play side by side, with the check's score and the GLB, BVH, video and report downloads](media/screenshot-3-result.png)

▶ [Watch the demo](media/demo.mp4) (47 s): a live run of "a zombie walk" on 2026-12-19, sped up where it waits. Grok
plans the shot and films 8 s of video, the page finds the pose in every frame and puts it on the mannequin, and Grok's
check scores the match 68/100 and names what's off (arms too straight, the far knee lifts too high). The run cost
$1.17 and took 7.4 minutes. The screenshots are from the same run (the saved-files folder is blurred). The numbers
in [Cost and speed](#cost-and-speed) and [What works and what doesn't](#what-works-and-what-doesnt) are from live runs.

## Contents

- [What it does](#what-it-does)
- [Quick start](#quick-start)
- [How it works](#how-it-works)
- [What you get](#what-you-get)
- [Cost and speed](#cost-and-speed)
- [What works and what doesn't](#what-works-and-what-doesnt)
- [Repository layout](#repository-layout)
- [FAQ](#faq)
- [Contributing](#contributing)
- [License and credits](#license-and-credits)

## What it does

- **Text to 3D animation.** Type a move and get a looping or one-shot animation on a rigged character.
- **AI video as a motion-capture studio.** `grok-4.7` writes a capture-friendly video prompt as structured
  output: one person, whole body in frame, locked-off camera, plain room. `grok-imagine-video-1.5` then films it.
- **Pose estimation in the browser.** MediaPipe Pose Landmarker (heavy) runs in Web Workers, on the GPU when
  there is one.
- **Retargeting onto any humanoid.** Load a GLB or VRM character, or use the built-in mannequin. Bone names from
  Mixamo, Unreal, Blender, VRoid and VRM are recognized.
- **Motion cleanup.** Gap filling, One Euro filtering, foot locking with two-bone IK, floor contact, seamless
  loops and root motion for game engines.
- **LLM-as-a-judge quality check.** Grok vision scores each body part, names problems such as swapped limbs,
  jitter or sliding feet, and, if you turn the retry on, films one more take with a better prompt when the
  score is low.
- **Bring your own video.** Capture motion from your own clip instead of generating one.
- **Two ways to run it.** A notebook-style web page that streams each step, or a terminal command that runs the
  same capture in headless Chromium.

## Quick start

You need **Node.js 22.13 or later** and an **xAI API key** (`XAI_API_KEY`). Every run is billed to that key
(see [Cost and speed](#cost-and-speed)).

```bash
git clone https://github.com/nirholas/prompt-to-3d-animation.git
cd prompt-to-3d-animation
echo "XAI_API_KEY=your-key-here" > .env    # at the root of the repo, not in typescript/

cd examples/prompt-to-3d-animation/typescript
npm install
npm run web          # open http://localhost:3000
```

**Where the key goes.** `npm run web` and `npm start` read `.env` from the root of the repository, three folders
up from `examples/prompt-to-3d-animation/typescript/` (the scripts pass `--env-file-if-exists=../../../.env` to
Node). A `.env` anywhere else is ignored. You can also `export XAI_API_KEY=...` in your shell instead. If no key is
set, the server says so when it starts, with the full path it expects.

**Port.** The page is served on 127.0.0.1, port 3000. If that port is taken, the server says so; pick another
with `PORT=3001 npm run web` and open http://localhost:3001.

Type a move, or click one of the samples, then click **Animate**. On first start the app downloads MediaPipe's
30 MB pose model and checks its SHA-256. Only one person's motion can be captured: animals, vehicles and groups
can't, and the plan step says so before any video is paid for. A move Grok won't film (graphic violence, for
example) stops at the plan too, with Grok's reason and the plan's cost, which is about a cent.

**What "done" looks like.** On the page, the last cell, **Export**, turns green and says *Saved*; the video and the
3D character play side by side on the right, with the check's score; **Download GLB**, **BVH**, **Video** and
**Report** appear; and the line under them names the folder the files were saved to,
`examples/prompt-to-3d-animation/typescript/output/<move>/`. In the terminal, a run ends with
`Saved to <full path>/output/<move>/: <move>.glb, <move>.bvh, video.mp4, check.png, report.json`, the kept take's score, and
`Total cost: $...`. A run takes about 2 to 7 minutes on a CPU, most of it finding the pose in every frame.

To run it from the terminal instead, install headless Chromium once with Playwright. On Linux, add `--with-deps`,
which also installs the system libraries Chromium needs (it runs `apt` through `sudo`):

```bash
npx playwright-core install chromium               # macOS and Windows
npx playwright-core install --with-deps chromium   # Linux
npm start -- "a zombie walk"
npm start -- "a zombie walk" --style "slow and stiff" --lite
npm start -- "my dance" --video ./my-dance.mp4 --character ./my-character.vrm
```

`npm start` with no move only prints the usage and spends nothing; `npm start -- --demo` runs the sample move
("a victory dance"), billed like any run. A failed check films a second take only if you ask: pass `--retry`, or
tick **Retry once if the check fails** under **Options** on the page, which shows what the second video would add.
`npm start -- --help` lists every option. For the full guide, see the
[recipe README](examples/prompt-to-3d-animation/README.md).

## How it works

```mermaid
flowchart LR
    A["Text prompt<br/>'a zombie walk'"] --> B["Plan the shot<br/>grok-4.7<br/>structured output"]
    B --> C["Film the move<br/>grok-imagine-video-1.5<br/>text- or image-to-video"]
    C --> D["Find the pose<br/>MediaPipe Pose Landmarker<br/>Web Workers"]
    D --> E["Clean and retarget<br/>filters, foot locking,<br/>bone rotations"]
    E --> F["Check the match<br/>Grok vision judge"]
    F -- "score < 60, once, if retry is on" --> C
    F --> G["Export<br/>GLB + BVH"]
```

1. **Plan.** `planShot()` streams a shot plan from `grok-4.7` as JSON-schema structured output: the video prompt,
   the clip's length, whether it loops, and its key poses. The plan is validated before anything uses it.
2. **Film.** `filmMove()` calls `client.videos.generate()` and polls for progress. In reference mode it first
   draws the start pose with `grok-imagine-image-2.0` and animates that image.
3. **Capture.** The browser reads every frame and runs MediaPipe, which returns 33 landmarks per frame in image
   space and in world space.
4. **Solve.** The landmarks are smoothed and turned into bone rotations that keep each limb's twist and never
   stretch a bone. Planted feet are pinned with IK, and loops are blended end to start.
5. **Judge.** Grok vision gets one image showing moments of the video next to the same moments of the
   mannequin, plus the measured noise and foot slide. It returns a structured verdict. A failed check is judged
   once more before anything is filmed again, and at most one retake is filmed.
6. **Export.** `GLTFExporter` writes an animated GLB and the app also writes a BVH of the skeleton.

The API key stays on a small `node:http` server that streams progress to the page with server-sent events and
only answers its own page on localhost.

## What you get

Each run saves to `output/<move>/`:

| File | What it is |
| --- | --- |
| `<move>.glb` | The animated character as glTF binary, for three.js, Blender, Unity, Unreal, Godot and other glTF tools |
| `<move>.bvh` | The skeleton's motion as BVH, for Blender, MotionBuilder and other animation tools, with the same travel setting (root motion or in place) as the GLB |
| `video.mp4` | The generated source video |
| `check.png` | The side-by-side frames Grok judged |
| `report.json` | Each step's settings, cost and the verdict |

## Cost and speed

Measured on 16 live runs on 2026-12-19 (8 on the default video model, 8 on `-lite`):

- **Cost:** almost all of it is the 720p video. `grok-imagine-video-1.5` billed $0.14 a second, so $0.71 for a
  one-take run of a 5 s clip and $0.86 to $1.20 for 6 to 8 s. `grok-imagine-video-1.5-lite` (`--lite`) billed
  $0.03 a second, so $0.17 to $0.19 a run. The plan and the check add about $0.01 to $0.06. A run that films a
  second take costs about twice as much.
- **Time:** 1.6 to 2.8 minutes for a one-take run of a 5 s clip on an 8-core CPU with no GPU, and 4 to 7.5
  minutes for 6 to 8 s clips on a shared 4-core CPU. Filming takes 18 to 25 seconds on lite and about 35 on the
  default model; the rest is pose estimation, which is much faster on a GPU.

## What works and what doesn't

- **Works well:** steps, stances, arm swings, dances, walks, punches and sitting down. Planted feet move less
  than a quarter of a centimeter a frame.
- **Weaker:** a hunched back comes out flatter, and fast arms can stay shaky. Jumps capture, but Grok's check
  scores them lower and less consistently than other moves.
- **Hit and miss:** flips and anything upside down. The pose model often loses a body that's upside down, even
  in frame. One live backflip was tracked in only 41% of frames and refused; another, on 2026-12-20, was tracked in
  63% (the capture needs 60%) and passed the check at 75/100, with the airborne part approximate. Both ran before
  the jump fixes (framing for the highest point, keeping the flight, a retake when the capture loses the body),
  and no flip has been filmed since, so flips may now do a little better.
- **Doesn't work:** animals, vehicles, objects and groups. The pose model follows one human body.

Your own videos work best when they follow the same rules as the shot plan: one person, a still camera, and the
whole body in frame. The [`feasibility/`](feasibility/) folder has the capture results on 13 real videos from
Wikimedia Commons.

## Repository layout

```
examples/prompt-to-3d-animation/   The app, laid out to drop into the xAI Grok API cookbook unchanged
  README.md                        Full guide
  typescript/src/                  Node server, Grok steps (plan, film, judge), terminal pipeline
  typescript/public/               Browser app: capture, motion solving, retargeting, export
  typescript/test/                 Unit, integration and end-to-end tests with a mock Grok API
feasibility/                       Capture tests on openly licensed real-world clips
media/                             Demo video and screenshots (a live run), and the scripts that record them
drafts/                            Draft cookbook pull requests
```

## FAQ

**Can AI make 3D animations from text?**
Yes. This project generates a video of a person doing the move you describe, extracts the motion with pose
estimation, and applies it to a rigged 3D character. You download the result as an animated GLB and a BVH.

**Do I need a motion-capture suit or a camera?**
No. The video is generated by Grok Imagine, so this is markerless motion capture from AI video. You can also
capture motion from a video of your own.

**Can I use my own character?**
Yes. Load any humanoid GLB or VRM. The rig finder recognizes Mixamo, Unreal, Blender, VRoid and VRM bone names.

**Does the GLB work in Unity, Unreal, Godot or Blender?**
The GLB is standard glTF 2.0 with the clip named after the move, and the travel is on a root bone for root
motion. Any engine or tool that imports glTF animations can load it, and the BVH covers tools that prefer it.

**Which models does it use?**
`grok-4.7` for planning and judging, `grok-imagine-video-1.5` (or `-lite`) for video,
`grok-imagine-image-2.0` for the optional reference image, and MediaPipe Pose Landmarker (heavy) for pose
estimation.

**How much does it cost?**
About $0.71 to $1.20 a run with `grok-imagine-video-1.5` at 720p, and about $0.18 with `--lite`
(`grok-imagine-video-1.5-lite`). The app shows the real cost of every run.

**How do I check a GLB?**
Open it in any glTF viewer, or run the Khronos validator. Its npm package, `gltf-validator`, is a JavaScript
library with no command-line tool, so call it from Node:

```bash
npm install --no-save gltf-validator
node -e 'import("gltf-validator").then(async (v) => console.log((await v.validateBytes(new Uint8Array(require("fs").readFileSync(process.argv[1])))).issues))' output/zombie-walk/zombie-walk.glb
```

**Does it run offline?**
Pose estimation, retargeting and export run locally. Planning, filming and judging call the xAI API. If you
bring your own video, the plan and the filming are skipped, so only the check calls the API.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see
[SECURITY.md](SECURITY.md).

## License and credits

Copyright 2026 nich ([@nirholas](https://github.com/nirholas)). Licensed under the [Apache License 2.0](LICENSE).

Built with [three.js](https://threejs.org) (MIT), [MediaPipe](https://ai.google.dev/edge/mediapipe) (Apache-2.0)
and [Playwright](https://playwright.dev) (Apache-2.0). The test clips come from Wikimedia Commons under CC BY-SA 4.0
and CC0. See [NOTICE](examples/prompt-to-3d-animation/NOTICE) for details. This is an independent project and
is not affiliated with xAI.
