# Photo painting

Paints the reference picture onto a shape that came back from an engine with no colour. No vendor and no GPU: Forge already holds the picture the shape was built from.

| File | What it does |
| --- | --- |
| `pose.js` | Finds the camera the picture was taken from. |
| `bake.js` | Unwraps the shape, bakes the picture onto the side the camera saw, and fills in the side it did not. |
| `api/_lib/glb-photo-paint.js` | Server wrapper: GLB and image in, textured GLB out, on a worker thread with a deadline. |

`pose.js` and `bake.js` are pure math on typed arrays (no DOM, no three.js), so they also run in a browser worker.

**Status:** live in the Forge save step. `scoreAndCompress` in `api/_lib/forge-store.js` calls `api/_lib/forge-paint.js` for every finished model that has no texture and was built from a picture. Sketches are skipped. It gives up after 20 seconds and delivers the plain shape.

## How it works

1. **Cutout.** The picture's own transparency when it has some, otherwise the U2-Netp model `src/forge-photo-prep` already ships.
2. **Camera.** Every direction is scored on outline overlap plus whether creases on the shape land where the picture has edges, and the best few are polished. Outlines alone cannot tell the front of a box from its back. A near tie between two opposite views goes to the front, since engines usually stand the pictured side toward +Z.
3. **Bake.** Texels the camera saw take the picture's pixels. On a shape whose halves match in form and colour, the unseen half borrows from its mirror image. The rest takes colour spread along the surface from the nearest seen area.

A model is returned untouched, with the reason, when it already has a texture or colours, is animated, has no clear subject in its picture, overlaps its picture by less than `MIN_OVERLAP`, or runs past the deadline.

## Measured (2026-12-25)

Eight public gallery models had their textures removed, were repainted from their own reference picture, and were compared with the original texture from five sides. Numbers are mean colour difference out of 255, front view: painted, then left grey.

| Model | Painted | Grey |
| --- | --- | --- |
| Hardcover book | 17 | 132 |
| Bicycle helmet | 25 | 78 |
| Digital camera | 22 | 165 |
| Guitar | 33 | 90 |
| Speaker | 23 | 140 |
| T-shirt (white) | 35 | 28 |
| Keyboard | 36 | 131 |
| Laptop | 58 | 105 |

The white T-shirt scores no better than grey because it is nearly grey already. Two bare shapes from the live Hunyuan3D Space (the book and the camera) were painted as well and checked by eye.

## Limits

- **The unseen side is a guess.** It gets plausible colour, not detail. The back of the guitar came out the colour of its front, where the original is dark.
- **`MIN_OVERLAP` only catches clear mismatches.** Correct pairs overlapped 0.83 to 0.93. Of twelve deliberately wrong pairs, four also passed 0.82 (up to 0.88), because simple boxes resemble each other from some angle.
- **The picture's own shading stays in the colour.** Removing it was tried and changed the scores by about a point either way, so it was left out.
- **It costs CPU.** A production model of 215,000 triangles (painted at 200,000) took 5.3 seconds and 7.5 seconds of CPU on the dev machine (2026-12-28). An earlier 74 second reading came from a two-core machine under heavy load. The log line `[forge-paint]` gives the time and outcome for each model.
