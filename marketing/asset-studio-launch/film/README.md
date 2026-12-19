# Asset Studio launch film

A 20-second 1080x1350 film rendered by Asset Studio itself, frame by frame, with captions composited in the page. Shots: A hero valley, B species montage, C the real editor with a slider moving, D painting, E seasons, F the real export panel, G end card.

1. Build a render-only bundle that exposes the studio's internals to the driver:
   `TWS=<three.ws checkout> OUT=<dir> npx vite build --config vr.config.mjs`
2. Install `playwright@1.49.1` and `ffmpeg-static@5.2.0` next to these files (`vm-setup.sh` does this on Ubuntu).
3. Render: `BUNDLE=<dir>/studio.js node render.mjs --part world` and `--part design` (in parallel is fine). `--quick` writes three low-res stills per shot to `out/stills` instead. Without a GPU, Chromium renders with SwiftShader; `GPU=1` uses the machine's GPU.
4. `sh concat.sh out` joins the shots into `out/asset-studio.mp4`.

Everything in the 3D shots is drawn by the studio from settings a user can set (Scene ranges at their maximum, sun, fog) and actions a user can take (Start a meadow, painting, erasing, seasons). Shots C and F are screenshots of the real editor.
