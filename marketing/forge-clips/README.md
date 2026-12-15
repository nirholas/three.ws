# Forge clips

Turn any 3D model into a looping turntable video, ready to post. One command takes a GLB, a finished Forge job, a prompt or a photo URL, and writes an H.264 MP4 in square (1080x1080), portrait (1080x1920) or landscape (1920x1080).

```bash
npm run clip:forge -- --glb public/avatars/fox.glb
npm run clip:forge -- --job <forge job id> --format all --caption "Made with three.ws Forge"
THREEWS_API_KEY=... npm run clip:forge -- --prompt "a weathered brass diving helmet"
THREEWS_API_KEY=... npm run clip:forge -- --image-url https://example.com/photo.jpg
```

Clips land in `marketing/forge-clips/out/` (ignored by git). `--help` lists every option.

## Sources

| Option | What it uses | Account |
| --- | --- | --- |
| `--glb <file or url>` | A model on disk or at a URL | None |
| `--job <id>` | A finished Forge job, polled at `GET /api/forge?job=<id>` | None |
| `--prompt "<text>"` | A new text-to-3D generation (`tier: draft`) | `THREEWS_API_KEY` |
| `--image-url <https url>` | A new photo-to-3D generation (`tier: standard`) from a public image | `THREEWS_API_KEY` |

Make an API key at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys). A generation uses the same free-first engines as [/forge](https://three.ws/forge); `GET /api/forge?health=1` shows which ones are up.

## Options

| Option | Default | |
| --- | --- | --- |
| `--format` | `square` | `square`, `portrait`, `landscape`, a comma list, or `all` |
| `--seconds` | `6` | Length of one full turn, 1 to 60 |
| `--fps` | `30` | 24, 25, 30 or 60 |
| `--bg` | `#0b0e14` | Background colour |
| `--caption` | none | One line of text across the bottom, up to 80 characters |
| `--name` | from the source | File name stem |
| `--out` | `marketing/forge-clips/out` | Output folder |
| `--frames-only` | off | Write numbered PNG frames instead of an MP4 (no ffmpeg needed) |

## How it renders

Each frame is drawn on its own in headless Chromium with three.js: studio image-based lighting (`RoomEnvironment`), ACES tone mapping, and a soft shadow on an invisible floor. The model is centred, scaled and framed so it fits at every angle of the turn. For each frame the script turns the model, reads the canvas back as a PNG (with the caption drawn on a 2D canvas over it) and pipes it to ffmpeg. Nothing depends on the wall clock, so the same model always gives the same clip, and the last frame stops one step before the first, so the video loops without a visible seam.

The browser uses software WebGL (SwiftShader), so no GPU is needed. It is CPU-bound: a 6-second square clip is 180 frames, so expect minutes, not seconds, on a machine without a GPU.

ffmpeg comes from the `ffmpeg-static` dev dependency, whose install script downloads the binary. Package managers that block install scripts (npm 11 with `allowScripts`, `--ignore-scripts`) leave it out; then allow that package's script, put `ffmpeg` on your PATH (`apt install ffmpeg`, `brew install ffmpeg`), or use `--frames-only`.

Draco and meshopt compression are supported, so Forge GLBs and most exported models load as they are.

## Code

- [scripts/forge-clip.mjs](../../scripts/forge-clip.mjs): the CLI, the render page and the frame loop.
- [scripts/lib/forge-clip.mjs](../../scripts/lib/forge-clip.mjs): argument parsing, formats, the ffmpeg command, and Forge job polling and generation.
- [tests/forge-clip.test.js](../../tests/forge-clip.test.js): tests for the helpers.
