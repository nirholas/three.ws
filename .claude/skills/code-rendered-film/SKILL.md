---
name: code-rendered-film
description: Make a short three.ws brand or launch film whose every frame is rendered by code (C++ for stylised 3D looks, three.js for product footage), from brief to finished 16:9 and 9:16 MP4s with a synthesized score.
when_to_use: When the owner asks for a promo film, trailer, launch clip, teaser or animated post for X, Reels or Shorts, or asks to try a look from the C++ 3D Styles library.
---

# Code-rendered films

Two pipelines live in `marketing/`. Pick by what the film must show.

| The film must show | Use | Worked example |
| --- | --- | --- |
| Real product screens, a real avatar GLB | three.js composition captured by Playwright | [marketing/motion-studio](../../../marketing/motion-studio/README.md) |
| An idea, a metaphor, a stylised world (no UI) | C++ renderer adapted from C++ 3D Styles | [marketing/wireframe-film](../../../marketing/wireframe-film/README.md) |

Both follow one rule: a frame is a pure function of time. No wall clock, no unseeded randomness, so any frame renders alone and a fix re-renders only what changed.

## 1. Brief before pixels

Write the brief in the film's folder: one sentence of what it says, the audience, duration, formats, and every word of on-screen copy with the page that makes it true today (see `marketing/motion-studio/brief.md`). Never invent product screens or metrics. Brand rules: `marketing/motion-studio/style-guide.md` and `public/tokens.css`. The cube mark is `public/brand/three-ws-mark.png` and is on screen from frame 0.

Give the film a predicament, not just a reveal: who wants what, what changes, what we see change. A title on a pretty image is not a film.

## 2. Choose a look (C++ pipeline)

```bash
git clone --filter=blob:limit=2m https://github.com/petergpt/cpp-3d-styles /tmp/<scratch>/cpp-3d-styles
cd /tmp/<scratch>/cpp-3d-styles
python3 -I styles.py find "rain soaked neon reflections"   # up to three matches
python3 -I styles.py show 503                             # one recipe
python3 -I styles.py extract 503 ../study-503             # editable source, about 300 lines
```

Clone into the session scratchpad, never into the repo. Read the recipe and the study's `main.cpp` before choosing. Prefer looks that survive a dark #0a0a0b stage and a single warm accent. Carry the technique to the new subject; do not copy the study's subject.

Toolchain on Ubuntu (Cloud Shell): `sudo apt-get install -y ffmpeg clang libstdc++-14-dev` (clang picks GCC 14's headers and fails with `'cstdio' file not found` without the last package).

## 3. Build it as a small folder

Copy the shape of `marketing/wireframe-film/`: `src/<film>.cpp` (timeline constants at the top, `main(width, height, first, count)` writing raw RGB to stdout), `src/render.sh` (proof stills and parallel slices into one encode), `src/sound.py` (score from the same constants), `src/finish.sh` (mark, type, mux), `out/` for the finished MP4s and posters, `reviews/` for contact sheets. Keep the library's MIT notice beside derived code and credit the style number in the README.

Compose 9:16 separately (its own lens and aim, chosen by aspect in the C++), not as a crop. Keep 9:16 text out of the top 190 px and bottom 300 px.

## 4. Prove the hardest beat first

Render proof stills at the beat edges (`render.sh proof 40,104,190`) and tile them into a contact sheet with ffmpeg `hstack`/`vstack`. Look at them. Write down the three worst defects with a time and a local fix, fix them, re-proof only those frames. Typical first-round defects: the subject too small to read, a path that crosses a face, a close-up that crops the feet, no space left for the title.

Then render the whole film and sample it again from the encode itself (`select='eq(n\,N)+...',tile=4x3`), including the title frames.

## 5. Finish and hand over

Mux the score, burn in the mark and type, write posters, and record in the README what was reviewed and how: stills, motion at speed, and sound are three different checks. Say plainly which ones nobody has done yet. Commit the folder (outputs included, intermediates ignored) and add a row to `marketing/README.md`. Posting to X or anywhere else is an owner action (gate 2 in CLAUDE.md).
