# Splat Viewer: photoreal Gaussian-splat avatars in the browser

The Splat Viewer renders Gaussian-splat and radiance-field scenes right in your browser, the photoreal output of capture engines like GaussianAvatars and HumanGaussian. Load a `.ply` (plain or compressed), `.spz`, `.splat`, `.ksplat`, or `.sog` by URL, drop a file in, or try a built-in sample, and orbit a photoreal avatar or scene with no plugin, no upload to a server, and no account. All decoding happens client-side.

Page: [/splat](https://three.ws/splat)

## Why it exists

Mesh avatars (GLB) are lightweight, riggable, and universal, and that is what most of three.ws generates. But the photoreal frontier of avatar capture is radiance fields: Gaussian splatting reconstructs a person or a scene as millions of tiny anisotropic blobs that render with real skin, hair, and lighting no polygon budget can match. Those captures ship as `.ply`, `.spz`, `.splat`, `.ksplat`, or `.sog` files, and most tools to view them are desktop apps. The compressed containers matter: the same scene that is a 1 GB PLY is roughly 100 MB as SPZ and roughly 42 MB as SOG, which is the difference between a scene you can share as a link and one you cannot. The Splat Viewer is the browser front door: a place to open any splat scene, evaluate a capture engine's output, and share a photoreal avatar with a link. It complements [/avatar-engines](https://three.ws/avatar-engines), which surveys the capture methods; the viewer is where their output actually renders.

## How it works

The viewer (`src/splat-viewer.js`) is entirely client-side. Rendering lives in `src/splat-stage.js`, a shared module on top of [Spark](https://github.com/sparkjsdev/spark) (`@sparkjsdev/spark`, MIT, by World Labs), lazy-loaded on first render so the page shell paints instantly. The Forge Studio Lab's splat tools render through the same module, so both surfaces read the same formats and behave the same way.

Spark renders splats as ordinary objects inside a normal three.js scene rather than inside a viewer of its own, which is what makes the rest of this page's behaviour possible:

- **The format is read from the bytes, not the filename.** A URL that ends in a query string, a redirect, or no extension at all still decodes. Only two containers fall back to the name: `.splat` is a raw 32-byte-per-splat array with no header to sniff, and a bundled `.sog` is a zip.
- **The camera frames the scene it actually loaded**, from the splat centres in world space. Splat scenes are authored at wildly different scales, and a fixed camera distance is right for exactly one of them.
- **The live state waits for the first sorted frame.** Spark sorts splats on a worker and paints once that lands, so the stage holds a "Sorting splats" state rather than going live over an empty canvas on a slow GPU.
- **The canvas is opaque.** Spark accumulates colour with premultiplied alpha and leaves destination alpha at zero, so a transparent canvas would composite a fully rendered scene away to nothing.

Every state is designed: idle, fetching (with real byte progress), decoding, sorting, error, a still preview for browsers that cannot render in 3D, and a live HUD showing the scene label and its real splat count.

There are three ways to load a scene:

- **By URL.** Paste a link and the viewer fetches the bytes and decodes them. To survive cross-origin blocks, it rewrites the human-facing URLs of common asset hosts to their CORS-enabled raw form: GitHub `raw`/`blob` links become `raw.githubusercontent.com`, Hugging Face `/blob/` becomes `/resolve/`, and Dropbox links are forced to a direct download. The body is read as a stream, so the loading state shows the bytes received against the file's size ("12.3 MB of 32.8 MB · 37%") and a progress bar; a host that sends no size gets a running count and an indeterminate bar. Before keeping a byte, the viewer checks the stated size against what the device can hold while decoding (see **Large files** below). When a host still blocks the browser fetch, the error state tells you to download the file and upload it instead, with a **Try again** button. Because the bytes are already in memory once a remote scene renders, the download control offers them back, so a scene you reached by URL is as saveable as one you uploaded.
- **By file.** Pick a file or drag and drop a `.ply`/`.spz`/`.splat`/`.ksplat`/`.sog` onto the stage. The file is read locally and never leaves your machine; a download button is offered for the loaded buffer.
- **Samples.** Two procedurally generated scenes ship in the page: a radiance shell (6,000 splats) and a synthetic head-and-shoulders bust (14,000 splats) that evokes what a real GaussianAvatars capture looks like in the viewer. These are synthetic, generated in-browser, and downloadable.

A deep link, `?src=<url>&name=<label>`, loads a scene straight from the URL on page load, so a photoreal avatar is shareable with a single link. A recenter control resets the camera on the live viewer, so it snaps back without dropping and rebuilding the WebGL context. Teardown is explicit: the renderer's graphics context is released by hand on every scene swap and when the page is hidden, because the splat library's own dispose stops short of that. If the browser drops the context anyway, after a GPU reset or under memory pressure, the stage says so rather than freezing on the last frame, and its **Restore the scene** button rebuilds the scene, download included, from the bytes still in memory.

## Walkthrough

1. Open [/splat](https://three.ws/splat).
2. Try a sample first: click the radiance shell or the head bust to see the viewer in action.
3. Load your own scene: paste a `.ply`/`.spz`/`.splat`/`.ksplat`/`.sog` URL and click Render, or drop a file onto the stage, or pick one from disk.
4. Orbit, zoom, and pan by mouse (drag, right-drag, scroll), touch (one finger, two fingers, pinch) or keyboard. Tab to the scene, then use the arrow keys to orbit, Shift and the arrow keys to pan, `+` and `-` (or Page Up and Page Down) to zoom, and `R` to reset. The keyboard button in the HUD lists the controls. The HUD shows the scene label and splat count.
5. Recenter if the camera drifts. Download the loaded buffer, whether the scene came from a file, a sample, or a URL. The download is named for its real format (a scene fetched from `/file/abc123?dl=1` that holds a PLY saves as `abc123.ply`) and carries that format's content type (`application/x-ply`, `application/zip` for a bundled `.sog`, `application/octet-stream` for the raw arrays).
6. Share a scene by appending `?src=<url>` to the page URL.

## Examples

The viewer is driven by the URL, so sharing and embedding is just a link.

```
# Open a scene directly by deep link.
https://three.ws/splat?src=https://huggingface.co/<user>/<repo>/resolve/main/avatar.ply&name=My%20Avatar

# A GitHub-hosted splat: the viewer rewrites blob/raw links to the CORS raw host automatically.
https://three.ws/splat?src=https://github.com/<user>/<repo>/blob/main/scene.splat
```

Supported inputs at a glance:

- `.ply`: Gaussian-splat point cloud in PLY format, plain or in PlayCanvas's compressed variant.
- `.spz`: [Niantic's compressed container](https://github.com/nianticlabs/spz), about a tenth the size of the equivalent PLY. The broadest delivery format in the ecosystem.
- `.sog`: [PlayCanvas Spatially Ordered Gaussians](https://developer.playcanvas.com/user-manual/gaussian-splatting/formats/sog/), roughly 15 to 20 times smaller than the PLY. What SuperSplat exports.
- `.splat`: the antimatter15 layout (32 bytes per splat).
- `.ksplat`: the compressed KSplat format for faster loads.

## Generate a splat from a photo

The first card on the page turns one photo into a splat without leaving the viewer. It is the browser front end for `POST /api/forge-splat`, served by the TripoSplat GPU worker (`workers/model-triposplat`, MIT code and weights).

1. Pick or drop a PNG, JPG or WebP photo (up to 8 MB), or paste a public `https` image URL. One object on a plain background works best.
2. Choose a detail level: Light (65,536 splats), Balanced (131,072, the default) or Maximum detail (262,144).
3. Click **Generate splat**. Generating needs a free account; signed out, the card says so and links to sign-in, returning you to this page afterwards (a script sends an API key from [/dashboard/api-keys](https://three.ws/dashboard/api-keys) as `Authorization: Bearer <key>`; an anonymous call answers `401 sign_in_required`). A local photo is presigned by `/api/forge-upload` and sent straight to object storage, the same path the Forge upload slots use; a pasted URL skips that step. The job is then queued and polled every 3 seconds, and the card shows the real phase (uploading, queued, generating) with the elapsed time against the wait the server quoted. When the GPU was idle and is still loading the model, the server says so (`cold_start: true`, `eta_seconds: 300`) and the card reads "Starting the GPU"; a warm GPU quotes about 45 seconds. Past one and a half times the quote, the card says the job is taking longer than usual rather than counting on silently. **Cancel** aborts it.
4. Before the job is reported done, the server checks the result is a real file: an `https` `.splat` URL on a public host, reachable, with a size that is a whole number of 32-byte splats. A missing or malformed result fails the job (and hands back your hourly allowance) instead of loading a broken scene.
5. When the job finishes, the `.splat` loads into the stage and the page URL becomes a `?src=` deep link, so the result is shareable and works with hotspots, the camera timeline and video export straight away.

The client half lives in `src/splat-generate.js` and reports each failure in its own words: an oversize or wrong-type photo before any upload, a rate limit, an upload outage (with the advice to paste a URL instead), a deployment where the lane is not switched on (`503 unconfigured`), a GPU that is down and not taking jobs (`503 splat_worker_unavailable` with `Retry-After: 60`; the attempt does not count against your hourly limit), a job the GPU rejected (with the worker's message), and a 15-minute deadline. A cold GPU instance stages about 4 GB of weights before its first job, so the first generation after a quiet spell takes a few minutes; later ones take about a minute. Before anyone picks a photo, the card reads the tools map on `GET /api/forge?catalog` (`src/forge-tool-availability.js`, the same gate the endpoint applies). When it reports `triposplat` unavailable, the card shows a paused state up front (Generate disabled, a note, and a link to the Studio lab's Mesh to Splats tool, which needs no GPU worker), so no photo is uploaded only to be refused. When the catalog cannot be read, the card stays offered and the endpoint's own answer is what the visitor sees.

## Large scenes, hotspots and video

- **Level of detail**: once a scene clears 50,000 splats the viewer builds a Spark 2.3 LoD tree from the decoded buffer in Spark's worker pool, so distant regions render coarser. No network or paging is involved (Spark's `paged` mode streams chunked remote sources and has no path for an in-memory buffer).
- **Hotspots**: save up to 25 named camera views from the current orbit position, jump to any of them, and see them as markers on the stage.
- **Camera timeline**: play the saved views in order as a smooth camera path.
- **Video export**: record the playing path in the browser with `MediaRecorder` and download it. Nothing is uploaded.

## Backdrop from your own 360 photo

The **Your 360 photo** card replaces the flat stage colour with an equirectangular photo from any 360 camera. Drop a JPEG, PNG, WebP, AVIF, EXR or HDR file on the stage, pick one with the card, or paste a public `https://` link (also `?env=<https url>`). Rotation, blur and brightness are labelled sliders. The splat scene is untouched: only `scene.background` changes, and it is re-applied after every load because each load builds a fresh renderer. A link is remembered for the next visit; a local file never is. The same card and the same checks as the main viewer are described in [viewer.md](viewer.md#your-360-photo-as-the-environment).

## Animated splat avatars

The splat viewer shows static scenes. A splat *body* that walks, waves and talks is a splat avatar: a `THREEWS_splat_avatar` GLB whose splats are skinned to a rig, or a gaussian-vrm `.gvrm`, loaded by the main viewer and `<agent-3d src="...">` like any GLB avatar. It renders through the same Spark renderer, with dual-quaternion skinning on the GPU, and plays the standard idle, walk and wave clips. Low-power devices get a 150k splat budget. Format spec, measurements and tests: [Splat avatars](./splat-avatars.md). Making one from your own scan: [Splat avatar creator](./splat-avatar-creator.md).

## Large files

A decoded scene sits in memory beside the file it came from, and on a phone a scene that is too big gets the tab killed by the operating system. The viewer sizes a budget from the device: 128 MB of file under 1 GB of device memory, 256 MB at 2 GB, 512 MB at 4 GB and 1 GB above that (browsers that do not report memory get 256 MB on a touch-first device and 1 GB otherwise). A file over the budget is refused before it is kept, with its size stated ("This scene is 300.0 MB, over the 256.0 MB this device can safely hold while decoding") and a **Load it anyway** button. A host that sends no size is stopped as soon as the stream passes the budget. Uploaded files get the same check from their size on disk.

Memory is handed back when you move on: starting a new load aborts the fetch still streaming and frees the scene it replaces first, and leaving the page aborts any fetch and releases the WebGL context. Coming back with the browser's back button rebuilds the scene from the bytes still in memory, or resumes a fetch that leaving cut off.

## Without WebGL2

Spark renders on WebGL2 only. When the browser has it switched off (no hardware acceleration, a locked-down policy, an older engine), the viewer no longer downloads the renderer to fail on it. It shows a still, front-on preview of the scene drawn with Canvas 2D (for `.splat` and binary `.ply`, the two formats Forge generates) with a note saying why the 3D view is unavailable and how to turn it on, plus a download of the file. Devices that report under 2 GB of memory get the same preview first, with a **Try the 3D view anyway** button that is remembered for the tab.

## States and limits

- **Idle**: prompts you to load a splat, drop a file, or try a sample.
- **Fetching / decoding**: shows the host, the bytes received against the file's size, and a progress bar; large radiance fields take a moment to decode.
- **Too large**: states the file's size and the device budget, with **Load it anyway**.
- **No WebGL2 or low memory**: a still preview with a note and a download (see above).
- **Error**: an invalid file reports "that file isn't a valid splat"; a blocked fetch explains the CORS limit and suggests downloading then uploading; the retry loads a sample so the stage is never dead.
- **CORS**: only hosts that send permissive cross-origin headers load by URL; the viewer auto-rewrites GitHub, Hugging Face, and Dropbox links, but other hosts may require a local upload.
- **Client-side only**: files you upload are decoded in the browser and never sent to a server. Generation is a separate, explicit step: the "Generate from a photo" card (or `POST /api/forge-splat` directly) sends one image to the TripoSplat worker and loads the returned splat here via `?src=`.
- Rendering runs on WebGL2; very large scenes are bounded by your device's GPU and memory, which is what the size budget above protects.

## Related

- [/avatar-engines](https://three.ws/avatar-engines) surveys the photoreal capture engines (GaussianAvatars, HumanGaussian and peers) whose output this viewer renders.
- [Avatar creation](./avatar-creation.md) and [avatar pipeline](./avatar-pipeline.md) cover the mesh (GLB) avatar path; [splat avatars](./splat-avatars.md) cover animated splat bodies.
- [Scene Capture](./capture.md) reconstructs point clouds from video, a related radiance-adjacent capture flow.
- Pages: [/create](https://three.ws/create), [/scene](https://three.ws/scene).
