# Claude prompts

Claude builds the film: captures, 3D world, page layer, sound and edit. Run these in Claude Code at the repo root, in order. Each one leaves something you can look at before starting the next.

## 1. Capture every page

```text
Read high-priority/run-of-site/README.md, shotlist.md and film.json first.

Build high-priority/run-of-site/src/capture.mjs. It photographs every page the film needs from https://three.ws, using the page list from `node high-priority/run-of-site/coverage.mjs --csv`. Reuse the browser setup, overlay removal and image settling in scripts/capture-tour-atlas.mjs. Do not draw its spotlight ring or caption chip.

Output, into a gitignored folder outside the repo given by --out:
- Tiles: 960x600 WebP, one per tile page.
- Shots: 2560x1440 PNG, one per shot page, plus a 24 fps image sequence of the real feature working for the length in film.json plus 12 frames at each end. Drive the page with real input: type, click, drag. The actions for each shot are in shotlist.md.
- Plain text, JSON and API addresses such as /llms.txt and /mcp: render the real response body in JetBrains Mono on #0a0a0b.
- manifest.json: path, HTTP status, final URL, console errors, file, sha256, capture time, signed in or not.

Rules:
- Real pages only. If a page errors, is empty, or shows a sign-in wall, record it under "needsDecision" with the reason. Never fake, retouch or fill in content.
- Signed-in pages use the QA session from `npm run audit:web:login`. Flag any capture that shows an email address, key, wallet address or balance.
- Do not trigger payments, mints, transfers or posts. Stop before any confirm button that spends.
- At most 3 pages at a time. It must resume after an interruption without redoing finished pages.

Finish with a contact sheet per act and a list of shot pages that are not good enough to film, each with a suggested replacement from the same act.
```

## 2. Build the world in grey boxes

```text
Read high-priority/run-of-site/README.md, shotlist.md and film.json, and the render contract in marketing/motion-studio/README.md.

Build the film's three.js scene in high-priority/run-of-site/src/. Every frame is a pure function of its number: no wall clock, no unseeded randomness, no state carried between frames. Expose window.__seek(frame) as motion-studio does, and reuse its Playwright and ffmpeg approach.

This pass is grey boxes: plain matte materials, real page captures on every panel, the real mannequin.glb and michelle.glb as the runner.

1. One continuous camera path for all 2,160 frames. No cuts. Position and speed must be smooth across act boundaries.
2. Ten spaces as described in shotlist.md. Page panels are the architecture: gates, flats, steps, doors, canyon walls, tower rings.
3. Place every page from coverage.mjs. Shots face the camera and fill at least 45 percent of frame width for their listed frames. Tiles stay at least 120 px wide and unblocked for at least 16 frames.
4. Pages are dark until the runner's light reaches them, then rise to full brightness over at least 6 frames.
5. Log, per page, the frames where it meets the rule in step 3. Write out/seen.json and fail the render if any page never qualifies.
6. 180-degree motion blur by averaging sub-frames, with a flag to turn it off for drafts.
7. A separate camera and layout for 9:16. Never crop the 16:9.

Render the whole film at 960x540 without motion blur, then a contact sheet with one frame per second. Look at the sheet, write down the five worst problems with frame numbers, fix them, and render again. Report what still looks weak.
```

## 3. Export camera moves for the video models

```text
From the grey-box film in high-priority/run-of-site/src/, export one blockout clip for each plate in shotlist.md: P2, P4, P5, P6 and P9 for Seedance, P3 and P10 for Kling.

- Hide page textures, text, the runner and helper objects. Panels become blank mid-grey boxes.
- 1280x720, 24 fps. Use the whole-second lengths in prompts/seedance.md and prompts/kling.md. Where that is longer than the act, let the camera carry on along its path.
- Export the first and last frame of each clip as PNG.
- Write the camera path for each clip as JSON: frame, position, rotation, field of view.

Then write one paragraph per clip describing the camera move in plain words: start position, direction, height, speed, turns, end position. I will paste it into the video prompts.
```

## 4. Put the plates behind the pages

```text
The finished plates are in <folder>. For each plate in high-priority/run-of-site/shotlist.md:

1. Compare its camera with the blockout's JSON path. Track at least 30 points across the clip and report the largest drift in pixels at 1080p.
2. Under 6 px: use the original path. Over 6 px: solve the plate's camera and render the page layer with the solved path. If it cannot be solved: use the plate only as a blurred far background.
3. Render pages, runner, shadows and reflections over the plate. Match black level, light direction and motion blur. The runner's light must also fall on the plate.
4. Reject any plate that shows text, a logo, an interface, a person we did not ask for, or a warped straight line. List rejects with frame numbers.

Deliver a side-by-side of grey-box, plate and composite for each act. If the plain version is better than the composite, say so and keep the plain version.
```

## 5. Score and sound

```text
Write high-priority/run-of-site/src/sound.mjs. It synthesizes the whole soundtrack from film.json, with no samples and no network, the way marketing/motion-studio/src/audio.mjs does.

- 144 bpm, so one beat is exactly 10 frames at 24 fps. Footsteps are the kick drum.
- Each act adds one instrument that matches its space: key clicks, metal, claps, ticks, full band, coin tones, room tone, silence, one rising line, one chord. Details are in shotlist.md.
- Each shot page gets one small sound on its first frame. Tiles share one soft texture whose density follows how many are on screen.
- Act 8 has no music at all. The return after it is the loudest moment in the film.
- Master to -14 LUFS integrated, peaks under -1 dBTP. 48 kHz WAV.

Also render stems and a spectrogram with the act boundaries marked. Check from the numbers that every shot sound lands within one frame of its picture.
```

## 6. Final edit and checks

```text
Finish high-priority/run-of-site: the 90 s master in 16:9 and 9:16, the 30 s loop, three 10 s teasers and the poster, as listed in README.md.

Check and report each result:
- out/seen.json covers every page in data/pages.json. The end card prints that count.
- No more than three full-screen flashes in any one second. Measure average luminance per frame and list the five fastest changes.
- Every line of text is on screen for at least 0.9 seconds and is true today. Open the page that proves it.
- The loop's last frame matches its first.
- Text stays inside the 9:16 safe area.
- Two renders of frames 240, 1100 and 2000 give identical hashes.

Then tell me what you only checked as stills and have not judged at full speed with sound. Do not post anything.
```
