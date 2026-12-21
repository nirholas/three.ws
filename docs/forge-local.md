# Photo to 3D on your own computer

[three.ws/forge-local](https://three.ws/forge-local) turns one photo into a coloured 3D model (GLB) inside your browser. Your graphics card does the work, so it is free, there is no queue, no sign-in, and the photo is never uploaded.

## Use it

1. Open the page on a laptop or desktop with a graphics card, in a current version of Chrome or Edge.
2. Choose a photo. The background is removed on your computer and you see the result.
3. Press **Build 3D model**. The first time, the 3D engine downloads once (485 MB) and is kept in the browser. If the download stops, the next try continues where it left off.
4. Turn the model around, then download the GLB. It opens in Blender, Unity, Godot, Windows 3D Viewer and [the three.ws viewer](https://three.ws/viewer).

**Remove it**, at the bottom of the page, deletes the saved engine.

## What to expect

- One object, whole in the frame, photographed slightly from the side works best.
- The back is guessed from the front. Simple shapes come out most accurate.
- Colours are stored on the mesh's vertices, not in an image texture. A detailed print or label comes out soft, and small light or dark specks can appear.
- For sharper textures, several photos, or starting from text, use [Forge](https://three.ws/forge).

## Which devices

The page checks before it offers anything, and says what is missing: WebGPU, a real (not software) graphics adapter with 256 MB storage buffers, and 4 GB of memory. Phones and tablets are turned away because the engine is too large for a mobile browser tab.

## What leaves your computer

The photo and the model do not. The browser downloads the 3D engine from three.ws. If that fails it uses Hugging Face, which then sees your IP address as any download host does.

## For developers

Code and file map: [src/forge-local/README.md](../src/forge-local/README.md). `buildOnDevice(cutout, { onProgress, signal })` from `src/forge-local/client.js` takes a transparent image Blob and resolves `{ glb, triangles, timings }`.
