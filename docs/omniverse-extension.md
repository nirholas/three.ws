# Forge by three.ws for NVIDIA Omniverse Kit

`threews.forge` is a Kit extension that brings Forge into Omniverse: type a
prompt or pick a reference image, press Generate, and the textured model lands
in the open USD stage, upright and to scale. A **My models** browser imports
anything already saved in your three.ws account.

![The Forge panel beside the RTX viewport after a real image to 3D generation](../integrations/nvidia/omniverse-kit-extension/media/panel-live-imported.png)

Source, install steps and the full developer guide:
[integrations/nvidia/omniverse-kit-extension/](../integrations/nvidia/omniverse-kit-extension/README.md).
Screen capture of a real run: [generate-from-panel.mp4](../integrations/nvidia/omniverse-kit-extension/media/generate-from-panel.mp4).

## Install

In any Kit 110 app (USD Composer, a kit-app-template app, or the
`omniverse-kit` Python package): **Window > Extensions**, gear icon, add
`integrations/nvidia/omniverse-kit-extension/exts` to the search paths, then
enable **Forge by three.ws**. Or from a shell:

```bash
kit <your app>.kit --ext-folder integrations/nvidia/omniverse-kit-extension/exts --enable threews.forge
```

![The Forge panel docked beside an empty RTX viewport, ready for a prompt](../integrations/nvidia/omniverse-kit-extension/media/panel-ready.png)

## What it does

| Capability | Detail |
| --- | --- |
| Inputs | Text prompt; reference image as a local PNG, JPEG or WebP, or a public `https://` URL |
| Quality lanes | Draft and Standard are free; High spends account credits. Every lane needs an API key |
| Placement | World origin, the selected prim, or in front of the active camera |
| Progress | Real job state polled from `GET /api/forge?job=`; Cancel stops at once and Kit never blocks |
| Import | GLB through `omni.kit.asset_converter`; library models stored as USDZ are referenced directly |
| Units and axes | Reads the stage's `upAxis` and `metersPerUnit`; on a Z-up centimeter stage the wrapper Xform rotates +90 degrees about X and scales by 100, and the model is grounded at z = 0 |
| Web-optimized GLBs | `EXT_meshopt_compression`, `KHR_mesh_quantization` and `EXT_texture_webp` are decoded locally (numpy and Pillow from Kit) so saved models convert |
| Library | Paged list of your saved models with one-click import |
| Reliability | Network errors and 429/502/503/504 retried with exponential backoff |

## API key

Create one at [three.ws/dashboard/api](https://three.ws/dashboard/api) and paste it
into the **Account** section. It is stored at
`/persistent/exts/threews.forge/apiKey`, shown masked, sent only as a bearer
header to the configured API origin, and never written to the Kit log (a test
asserts this). A render node can set `THREEWS_API_KEY` instead. Missing,
rejected, under-scoped and out-of-credit keys each get their own message and a
**Fix this** button that opens the page that fixes it.

## Testing

The suite is `omni.kit.test`. Headless it runs the client, import and decoder
tests; on a GPU node it adds the panel tests; with `THREEWS_LIVE=1` it adds real
generations against three.ws.

## Known limits

- Cancel stops the extension waiting and frees the panel; a job already running
  on the server may still finish there.
- Fresh generations arrive as GLB. Direct USD referencing applies to library
  models that three.ws also stores as USDZ.
- Tested on Linux with Kit 110.4.1. The extension is pure Python with no native
  code.
- The live text to 3D test was skipped in the measured runs; image to 3D covers
  the same import path.
