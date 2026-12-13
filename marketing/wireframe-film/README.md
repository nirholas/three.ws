# Wireframe film: "Give your AI a body"

A 14-second three.ws film drawn entirely in C++: an empty artist's mannequin stands slumped on a gridded floor, an amber spark (the agent) crosses the dark and enters its chest, the amber runs through the body, and the body straightens, finds the lens and waves. The title lands on the hold.

It is the second cut of the tagline from [motion-studio](../motion-studio/README.md). That film shows the product; this one is the idea without a single screenshot, so it can run anywhere a product screen would date.

| Cut | File | Poster |
| --- | --- | --- |
| 16:9, 1920x1080, for X and YouTube | [out/give-your-ai-a-body-wireframe-16x9.mp4](out/give-your-ai-a-body-wireframe-16x9.mp4) | [poster](out/give-your-ai-a-body-wireframe-16x9-poster.png) |
| 9:16, 1080x1920, for Reels and Shorts | [out/give-your-ai-a-body-wireframe-9x16.mp4](out/give-your-ai-a-body-wireframe-9x16.mp4) | [poster](out/give-your-ai-a-body-wireframe-9x16-poster.png) |

Both are H.264 at 24 fps with a 48 kHz AAC score, 14.0 s long. The 9:16 cut is composed separately (its own lens and framing in `body.cpp`), never cropped from the 16:9.

## The look

The style is #536 "Hidden-line wireframe" from [C++ 3D Styles](https://github.com/petergpt/cpp-3d-styles), a library of 630 code-rendered animation styles. Every line on screen is a constant-coordinate curve of a depth-tested solid: the rasterizer measures each pixel's distance to the nearest grid line of the surface it belongs to, keeps only the nearest surface, and adds a contour where depth breaks. Back lines disappear because the solids are opaque, not because anything is culled by hand.

From the library we kept the line rasterizer (`Film::tri`), the surface sweeps and the print pass with its halo. Everything else is new for this film: the mannequin and its skeleton, the spark and its trail, the amber wave, the camera, the portrait composition, the brand palette and the score. The derived code carries the library's MIT notice in [src/LICENSE-cpp-3d-styles](src/LICENSE-cpp-3d-styles).

Brand rules come from [motion-studio/style-guide.md](../motion-studio/style-guide.md): the #0a0a0b stage, white ink (here #ced4e4 lines), the warm end of the accent gradient (#ff9a56) on the one thing the eye should follow (the agent, then the words "a body."), Space Grotesk 700 headlines, JetBrains Mono for the corner stamp, and the cube mark on screen from frame 0. 16:9 ends words left, subject right; 9:16 stacks subject over words inside the vertical safe band.

## Beats

One clock drives picture, camera and score. The constants live at the top of [src/body.cpp](src/body.cpp) and are mirrored in [src/sound.py](src/sound.py); change both together.

| Time (s) | Picture | Sound |
| --- | --- | --- |
| 0.0 to 0.55 | The empty body, head hanging, slow orbit | A low fifth breathes in |
| 0.55 to 4.25 | The spark crosses from the upper left, curls and drops in low from the front | A high shimmer that grows and pans with it |
| 4.25 | It enters the chest; an amber ring appears on the breastbone | A soft thump under a bell |
| 4.30 to 6.0 | Amber runs outward through the body as a wave; the eyes stay lit | Four rising plucks |
| 5.05 to 6.75 | The body straightens; the camera pushes in | The bed opens |
| 6.55 to 7.85 | The head turns to meet the lens (the face's grid converges where it looks) | A small wooden tick |
| 7.95 to 10.55 | The right arm rises and waves twice | One note at the top of each wave |
| 10.75 to 14.0 | The arm settles, the camera pulls back, the title lands at 11.3 | An open chord rings out |

## Re-render

Needs clang++ with C++20, ffmpeg with libx264, and Python 3. No network, no GPU, no downloaded assets.

```bash
cd marketing/wireframe-film
src/render.sh proof 40,104,190,232,330      # PNG stills into out/proof/, seconds each
src/render.sh film                          # 16:9 picture, about 3 minutes on 4 cores
PORTRAIT=1 src/render.sh film               # 9:16 picture
python3 src/sound.py                        # out/sound.wav
src/finish.sh landscape && src/finish.sh portrait
```

Each frame is a pure function of its number, so `render.sh` splits the timeline into parallel slices and any single frame can be proofed alone. Re-running the pipeline reproduces the committed MP4s frame for frame on the same compiler and ffmpeg.

`assets/` holds static instances of the repo's variable fonts (Space Grotesk at weight 700, JetBrains Mono at 500, made with fontTools from `public/fonts/`) because ffmpeg's drawtext cannot select a variable-font weight. Both are under the SIL Open Font License; the license texts sit beside them.

## Review

[reviews/](reviews/) holds the contact sheets from each round. Round 1 found the spark too small and starting in the corner, a snowman-round torso, a close-up that cropped the feet, and no room for the title. Round 2 found the spark's trail cutting through the slumped head and the mono line colliding with the headline's descenders. The final sheets show the fixes.

What has not been done: the review so far is of stills at the beat edges, not of the film playing at speed, and nobody has listened to the score on real speakers. The C++ 3D Styles workflow asks for an independent picture-and-sound review of the exact encode before a film is called approved. Watch both MP4s with sound once before posting.

## Posting

Nothing has been posted. To queue the 16:9 cut for X the same way as the motion-studio film, add it to `data/x-content/queue.json` and transcode with `npm run x:content -- prepare-video`. Posting is an owner action.

## Next films

The browser twin of this look ships in the [Restyle Studio](../../docs/restyle.md) as the Hidden-line view effect, so any GLB can be previewed in the same style. [reviews/restyle-hidden-line-webgl-webgpu.png](reviews/restyle-hidden-line-webgl-webgpu.png) shows it on the default stage avatar: WebGL with the effect on, WebGPU with it off, and WebGPU with it on. For the next code-rendered film, start from the agent skill in [.claude/skills/code-rendered-film](../../.claude/skills/code-rendered-film/SKILL.md).
