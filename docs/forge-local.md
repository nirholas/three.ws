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

## In Forge

The same generator is an engine in [Forge](https://three.ws/forge), named **This browser**. Pick it in the engine list or press **This browser** in the **Use your GPU** panel; from the prompt tab, either one opens **From photos**, because it builds from a photo.

- **Adding a photo** cuts out the object on your computer. No sign-in is asked for and nothing is uploaded.
- **Quality** works as on this page and is free at every level: Draft is Low, Standard is Medium, High is High. High needs a computer with 8 GB of memory or more.
- **Generate** builds the model with real progress. The line under the engines says whether the 485 MB download is still to come. An engine downloaded on either page serves both.
- **The model stays in the tab.** Download, on-device refining, materials and the browser export formats work on it as it is. There is no Share button, because there is no stored model to link to.
- **Tools that need an address** (rigging, optimize, stylize, game-ready, split, embed, AR, Compose, Place IRL, Materialize, and the FBX, 3MF and GitHub README downloads) ask before copying the model to three.ws, then carry on with the tool you pressed. The copy is the model on screen, with any edit you made to it. The copy needs a free account. Your photo is not part of it.
- **Switching to a hosted engine** keeps the photo on your computer until you press Generate, which then runs the usual photo check and upload.

When no free hosted engine can take a job, Forge leads with **Generate on your computer instead (free, uses your GPU)**, which runs this engine on the photo already added.

If a build fails, Forge offers the same photo to a hosted engine and says that this uploads it. It never moves the work by itself.

A link to `https://three.ws/forge?mode=image&engine=browser` opens Forge with this engine picked.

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

Forge's side is `src/forge-browser-engine.js` (support, download state, wording), `src/forge-copy-gate.js` (asks before the copy) and `runInBrowser` in `src/forge.js`.

Code and file map: [src/forge-local/README.md](../src/forge-local/README.md). `buildOnDevice(cutout, { quality, onProgress, signal })` from `src/forge-local/client.js` takes a transparent image Blob and resolves `{ glb, triangles, photoDetail, timings }`. `quality` is `low`, `medium` or `high`; `photoDetail` is false when the photo did not line up.
