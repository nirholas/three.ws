# Draft: pull request to xai-org/xai-cookbook

Opened on 2026-12-21: https://github.com/xai-org/xai-cookbook/pull/103
The live numbers below are from the final runs on 2026-12-21. The branch is ready on the
fork: `nirholas/xai-cookbook`, `add-prompt-to-3d-animation`.

**Title:** `[Content] Prompt to 3D Animation`

---

## Description
Summary:
- Adds `examples/prompt-to-3d-animation/`, a TypeScript app: type a move ("a victory dance", "a zombie walk"), Grok writes a shot plan made for motion capture as structured output, Grok Imagine films a person doing the move, MediaPipe pose estimation finds the skeleton in every frame in the browser, and the motion is retargeted onto a rigged 3D character. Grok vision then looks at the video and the animation side by side and returns a structured verdict, a score per body part and named problems, from the middle of three looks, with one capped, opt-in retry when it fails. You download an animated GLB (clip named after the move) and a BVH, and `output/<move>/` keeps the video and a `report.json` with each step's settings and cost.
- Runs the same way as the other TypeScript recipes: `npm run web` for a notebook-style page (each step is a cell, the video and the 3D view play side by side in sync, Stop cancels a run), and `npm start -- "a zombie walk"` in the terminal, which runs the same browser code in headless Chromium.
- Uses `@grok/sdk` (`^0.2.14`) the way the other recipes do: `client.responses.create()` with a JSON schema and streaming, `client.videos.generate()` then `client.videos.get()` polling, `client.images.generate()` for the optional reference picture, and `usage.cost_usd` for the running cost.
- Ran `catalog/build.py` and `catalog/build.py --check`: "Catalog OK: 31 examples, all relative links resolve". Front matter validates against `catalog/schema.json`.

Why this change matters:
- There's no 3D or animation example in the cookbook yet. This one takes Grok Imagine into games and 3D: animation is one of the slowest parts of making a game, and here a clip costs about as much as a few seconds of video.
- It teaches API skills the other recipes touch only in part: planning a video for a downstream machine task with structured output, using Grok vision as a judge with a schema and a bounded retry, and adding up cost across text, image, and video calls.

Measured without and with the API:
- 14 Grok Imagine clips on 2026-12-21 (zombie walks, a dance, a jab-cross, a star jump, walking, boxing, five backflips), all tracked in at least 99% of their frames. Three complete runs of the finished app on the default model: a looping zombie walk through the page (72/100, $1.17, 8.3 min), a victory dance (88/100, $0.76, 4.4 min) and a backflip (tracked in 99% of frames and right by eye, but 50/100, $0.88, 4.2 min), on a busy 8-core machine without a GPU. Filming is about 40 s; the rest is pose estimation on the CPU.
- Known limits, all in the README's "What works and what doesn't": Grok can't score flips reliably, so the check may fail a good one; single looks at the same image disagree, so the app takes the middle of three; one person only, and no fingers.
- The GLBs from the final live runs pass the Khronos glTF validator with no errors.

Dependencies: `three` (MIT), `@mediapipe/tasks-vision` (Apache-2.0), `playwright-core` (Apache-2.0, terminal mode and tests only). The pose model downloads on first run from Google's fixed URL and is checked against a pinned SHA-256. The character is a mannequin built in code, so there's no third-party asset. Two short CC BY-SA 4.0 and CC0 test clips from Wikimedia Commons are credited in `NOTICE`.

Tests: `npm test` (unit, integration against a mock of the API with real pose estimation on the fixture clips, and Playwright end-to-end through the page, including Stop and error states), `npm run typecheck`, `npm run test:live` (stops before a $15 total).

Demo: a 47-second live run of the app, [demo.mp4](https://github.com/nirholas/prompt-to-3d-animation/blob/main/media/demo.mp4). Tell me where the other examples' `video:` files are hosted and I'll add the URL to the front matter.

## Type(s) of Change
- [x] New Content
- [ ] Content Improvement (e.g., enhancing existing content)
- [ ] Bug Fix
- [ ] Other

## Checklist
- [x] Read "How to Contribute" in `CONTRIBUTING.md`
- [x] Code follows style guidelines in "How to Contribute"
- [x] Included relevant dependencies
- [x] API key is not in committed files
- [x] Notebook runs end-to-end with cell outputs shown and no errors (a TypeScript app, not a notebook: `npm test` and the live run pass)
- [x] Filled in the front matter in the example's README and ran `uv run catalog/build.py` (if PR adds an example)
