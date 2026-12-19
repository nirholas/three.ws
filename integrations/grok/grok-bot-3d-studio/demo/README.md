# Demo: three.ws 3D Studio in a team thread

`three-ws-3d-studio-demo.mp4`: 58 s, 1920x1080, H.264, no audio. Made 2026-12-19.

**What is simulated:** the chat. Grok Bot was not available to record in, so the Slack-style thread is a static page (`build/thread.mjs`) and the page says so on every frame ("Simulated thread: chat mocked, files are real studio output"). A recording made inside Grok Bot will replace it.

**What is real:** every file shown is output of the three.ws 3D Studio code in nirholas/three.ws, run on this machine on 2026-12-19:

| In the video | Made by | Notes |
|---|---|---|
| Product-page, Slack, Story and Instagram posters | `makePosters` in `api/_mcp-studio/teams/outputs.js` (CPU renderer) | 2000x2000, 1200x675, 1080x1920, 1080x1080 |
| The 5 s turntable | `makeTurntable` (CPU frames piped into ffmpeg), after the seamless-loop fix in three.ws 7c138183 | 720x720, 24 fps, 120 frames |
| The low-poly chair | the 999-triangle level of detail production's `/api/forge-remesh` made in the end-to-end run of 2026-12-19 00:03 UTC, rendered by the same CPU renderer | from 5,626 triangles |
| The dancing mascot | `applyPresetsToModel` (the `rig_and_animate` bake) with the library's "dance" clip on the three.ws default avatar, 53/53 bones matched, rendered frame by frame from the baked GLB | 72 frames, 24 fps |
| LOD counts (4,000 / 1,999 / 999) and the print report (watertight, score 86, 9.8 s) | production end-to-end run with the MCP SDK client, 2026-12-19 00:03 UTC (`tests/mcp-studio-teams-live.test.js` in three.ws) | |

**Stand-in model:** the chair is Poly Haven's "ArmChair_01" (CC0), not a model the studio generated, because text-to-3D and photo-to-3D were degraded on production during the build ([docs/BUILD-NOTES.md](../docs/BUILD-NOTES.md), lane health). The footer of every thread frame says this.

## Rebuild

1. In a three.ws checkout with its dependencies, copy `build/render-assets.test.js` into `tests/` and run it with vitest (`DEMO_OUT=<dir>`; it renders the posters, the low-poly still, the turntable and the rig bake).
2. Put the outputs and `build/facts.json` in one folder, then `node build/thread.mjs <assets> <scenes>` (Playwright Chromium) and `python3 build/compose.py <scenes> <assets> three-ws-3d-studio-demo.mp4`.

The listing screenshots in `../listings/screenshots/` are frames of the same scenes, 1920x1080.
