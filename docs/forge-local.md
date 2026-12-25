# Photo to 3D on your own computer

[three.ws/forge-local](https://three.ws/forge-local) turns one photo into a textured 3D model (GLB) inside your browser. Your graphics card does the work, so it is free, there is no queue, no sign-in, and the photo is never uploaded.

## Use it

1. Open the page on a laptop or desktop with a graphics card, in a current version of Chrome or Edge.
2. Choose a photo. The background is removed on your computer and you see the result.
3. Pick a **Quality**: Low, Medium or High.
4. Press **Build 3D model**. The first time, the 3D engine downloads once (485 MB) and is kept in the browser. If the download stops, the next try continues where it left off.
5. Turn the model around, then download the GLB. It opens in Blender, Unity, Godot, Windows 3D Viewer and [the three.ws viewer](https://three.ws/viewer).

**Remove it**, at the bottom of the page, deletes the saved engine.

## Quality

| Level | Shape grid | Texture | Pick it for |
|---|---|---|---|
| Low | 128 | 1024 px | Games and web pages: the quickest build and the smallest file |
| Medium (default) | 256 | 1024 px | Most photos |
| High | 384 | 2048 px | The finest shape and sharpest texture; needs 8 GB of memory |

All three use the same downloaded engine. After a build you can pick another level and press **Build again**: the page keeps what it worked out about the photo, so only the surface and texture are made again. Your choice is remembered in the browser.

## What to expect

- One object, whole in the frame, photographed slightly from the side works best.
- The back is guessed from the front. Simple shapes come out most accurate.
- The side the photo shows carries the photo's own pixels, so prints, labels and fabric stay sharp. Every other side gets colours the engine guesses, which are softer and can have small specks.
- That needs the built shape to line up with the photo. When it does not, the page says so and uses the guessed colours everywhere.
- To start from text or several photos, use [Forge](https://three.ws/forge).

## Stronger models on your own graphics card

A browser tab can only run a small engine. With 6 GB of graphics memory or more, a free desktop app runs much larger ones on the same card:

| Graphics memory | What it can run |
|---|---|
| 6 GB | Hunyuan3D, shape only |
| 8 GB | TripoSG |
| 16 GB | Hunyuan3D with texture, or TRELLIS on an NVIDIA card |

- [Forge for desktop](./forge-desktop.md) runs them in its own window.
- [Modly](./modly.md) lets the [Forge](https://three.ws/forge) page use them, with Draft, Standard and High free at every level.

## Which devices

The page checks before it offers anything, and says what is missing: WebGPU, a real (not software) graphics adapter with 256 MB storage buffers, and 4 GB of memory. Phones and tablets are turned away because the engine is too large for a mobile browser tab.

## What leaves your computer

The photo and the model do not. The browser downloads the 3D engine from three.ws. If that fails it uses Hugging Face, which then sees your IP address as any download host does.

## For developers

Code and file map: [src/forge-local/README.md](../src/forge-local/README.md). `buildOnDevice(cutout, { quality, onProgress, signal })` from `src/forge-local/client.js` takes a transparent image Blob and resolves `{ glb, triangles, photoDetail, timings }`. `quality` is `low`, `medium` or `high`; `photoDetail` is false when the photo did not line up.
