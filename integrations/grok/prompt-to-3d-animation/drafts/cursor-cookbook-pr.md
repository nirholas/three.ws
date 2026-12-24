# Draft: optional pull request to cursor/cookbook (xAI API section)

Not opened, and optional. Offer it here only after the xai-cookbook question is settled, so the same work
isn't offered to two places at once without saying so.

The folder copies over unchanged as `xai/prompt-to-3d-animation/` (or wherever the maintainers want it). Two
edits for that repo: drop the cookbook front matter from the README (cursor/cookbook READMEs have none), and
change `--env-file-if-exists=../../../.env` in `package.json` to the right depth for the new folder.

**Title:** `Add Prompt to 3D Animation (xAI API)`

---

Adds a TypeScript example to the "xAI API" section: type a move, and a Grok model plans a video made for motion capture as structured output, Grok Imagine films a person doing it, MediaPipe finds the pose in every frame in the browser, and the motion lands on a rigged 3D character you download as an animated GLB and a BVH. Grok vision then compares the video and the animation side by side and scores the result, with one capped retry.

README entry for the "xAI API" section:

```md
### [Prompt to 3D Animation](xai/prompt-to-3d-animation)

Type a move, have Grok Imagine film a person doing it, find the pose in every frame in the browser, and download it on a rigged 3D character as an animated GLB. Needs a Grok API key as `XAI_API_KEY`.
```

- Run: `npm install`, then `npm run web` (a local page) or `npm start -- "a zombie walk"` (terminal, headless Chromium).
- Tests: `npm test` runs unit, integration, and end-to-end tests against a mock of the API; `npm run test:live` runs against the real API and stops before a $15 total.
- Dependencies: `@grok/sdk`, `three` (MIT), `@mediapipe/tasks-vision` (Apache-2.0), `playwright-core` (Apache-2.0). No third-party 3D assets.
- Cost per run: $0.76 (5 s) to $1.20 (8 s) in live runs, almost all of it the 720p video at $0.14 a second; 4 to 8 minutes a run on a CPU-only machine.
