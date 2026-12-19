# three.ws Video to Motion

Give it a video of a person moving (a phone clip, a dance, a sports move, or a clip a video model just made) and
get back 3D animation you can use:

- an **animated GLB character** (one of two bundled CC0 characters),
- an **animation-only GLB** and **BVH** for game engines and DCC tools,
- a **seamless, game-ready loop** on request,
- the motion **retargeted onto your own humanoid GLB or VRM**,
- a **preview page** that plays the video and the 3D character side by side, in sync, with a quality report.

It runs as a hosted **remote MCP server** (Streamable HTTP, protocol 2025-06-18), so AI agents (Grok Bot, the Grok
Build CLI and desktop app, Cursor, any MCP client) can call it. Built with the three.ws stack; a three.ws product.
Licensed Apache-2.0.

> Status: built and tested locally, **not deployed yet**. The production URL will be `https://motion.three.ws/mcp`
> once it is deployed.

## Connect

```json
{ "mcpServers": { "video-to-motion": { "type": "http", "url": "https://motion.three.ws/mcp" } } }
```

No account or key is needed for the free tier. An optional API key (`Authorization: Bearer …`) raises the limits.

| Tool | What it does |
|---|---|
| `create_motion_from_video` | `video_url` (https MP4/MOV/WebM, up to 30 s and 200 MB) or `upload_id`; optional `person`, `trim`, `fps`, `rig`, `loop` (adds seamless-loop files; the full capture is kept), `idempotency_key`. Returns `job_id`, an estimate, the preview link and a private `delete_token`. |
| `get_motion_job` | Status, progress, queue position; when done: download links (character GLB, animation-only GLB, BVH, report, preview video, and the `loop_*` files when asked), the preview page, a key-pose thumbnail as MCP image content, and quality warnings in plain language. |
| `make_loop` | Best loop window (pose + velocity match) or a given window, seam blended; in place or with root motion. |
| `retarget_motion` | `avatar_url` / `avatar_upload_id` (humanoid GLB or VRM) or a bundled `rig`; returns the animated avatar GLB. |
| `list_rigs`, `list_sample_motions` | Bundled characters and three CC0 sample motions to try at once. |
| `create_upload_url` | One-time signed PUT URL for a local file (video up to 95 MB, avatar up to 64 MB). |
| `cancel_motion_job`, `delete_motion` | For the caller that created the job (same session or API key, or with its `delete_token`). |

Best input: one person, whole body in view, steady camera, plain background, 5 to 10 seconds.

## How it works

```
video ─▶ API (SSRF-guarded download or signed upload) ─▶ SQLite queue ─▶ worker (no network)
          │                                                              │
          │   probe (ffprobe, allow-listed demuxers/codecs, rlimits)  ◀──┘
          │   find people (BlazePose detector, 4 fps) → pick one (index, or most central + steadiest)
          │   3D pose per frame (BlazePose GHUM 3D on the LiteRT interpreter, tracked ROI)
          │   fix left/right flips → fill gaps → One Euro filter
          │   floor + root path (pinhole fit of world to image landmarks) → foot contacts
          │   swing/twist solve onto a standard humanoid (VRM bone names, T-pose rest, no stretching)
          │   retarget onto the character (A/T-pose binds, any bone naming) + foot lock (root path + two-bone IK)
          ▼
   GLB (character, animation-only), BVH, report.json, thumbnail, silent 480p preview copy → signed links, 24 h
```

- **Pose runtime:** Google's BlazePose GHUM 3D models (Apache-2.0) on `ai-edge-litert`, with our own pre/post
  processing (`src/v2m/pose/blazepose.py`). The MediaPipe runtime was rejected because it contacts
  `play.googleapis.com`; LiteRT was checked with `strace` to open no sockets. In production the worker has no
  network at all. Details and evidence: [build notes, D2](docs/BUILD-NOTES.md#d2-pose-runtime-blazepose-ghum-3d-models-on-the-litert-interpreter-our-own-glue-no-mediapipe-runtime).
- **FBX is not produced.** There is no permissively licensed converter that writes correct skinned FBX animation;
  import the GLB, or convert in Blender (steps in [skills/game-animation](skills/game-animation/SKILL.md)).
- **Fingers and face are not captured.** Hands follow the wrist.

## Measurements

From the [build notes](docs/BUILD-NOTES.md) (a shared 4-CPU cloud VM; every number has its command there):

| Measurement | Result |
|---|---|
| Pose CPU cost, `full` model at 30 fps, 14 Commons clips | median **3.3 CPU s per second of video** (1.4 to 5.2); `heavy` 6.7, `lite` 2.9 |
| 10 s clip, 720p, worker container limited to **1 CPU**, empty queue | **50 s** from request to done (46.6 s of worker CPU) |
| Load test: 25 jobs from 25 sessions, queue cap 20, one 1-CPU worker | 20 accepted and done, 5 clean "busy, retry in 50 s", 0 failures, 0 restarts, 0 OOM; the last job's wait estimate 296 s, actual 266 s |
| Seamless loop seam (2-step clip) | 0.66° joint jump vs 0.89° typical frame step |
| Tests | see [Test results](docs/BUILD-NOTES.md#test-results) (unit, integration with real clips, MCP end to end, Playwright) |

Numbers come from a shared, busy 4-CPU VM (load average 7 to 29), so a dedicated CPU is faster.

## Run it locally

```bash
# full stack in Docker (worker: no network, 1 CPU, 2.5 GB; API: 0.5 CPU, 512 MB)
docker compose -f deploy/compose.yaml up --build -d
curl -s http://127.0.0.1:8080/ready
# MCP endpoint: http://127.0.0.1:8080/mcp

# or without Docker (needs ffmpeg)
python -m venv .venv && . .venv/bin/activate
pip install --no-deps -r requirements/api.txt -r requirements/worker.txt && pip install --no-deps -e .
python scripts/fetch_models.py models full          # SHA-256 checked
V2M_MODELS=models python -m v2m.cli my-clip.mp4 out/ --loop --rig blocky
```

The CLI writes the same files as the service (`character.glb`, `animation.glb`, `motion.bvh`, `report.json`,
`thumbnail.png`, `preview.webm`).

## Tests

```bash
pip install pytest ruff mypy pip-audit playwright && python -m playwright install chromium
python scripts/fetch_test_clips.py .cache/clips     # CC-licensed Wikimedia Commons clips, SHA-256 checked
ruff check src tests scripts && mypy src
pytest tests/unit                                   # filters, solver, loop, BVH/GLB round trips, SSRF, limits, queue
V2M_MODELS=models V2M_CLIPS=.cache/clips pytest tests/integration tests/e2e
```

- `tests/integration`: real clips through the whole pipeline; hostile media (malformed containers, huge sizes,
  long durations, resource limits).
- `tests/e2e/test_service_flow.py`: an MCP client against the real API and worker processes (create, poll,
  download and re-parse every file, loop, retarget a user GLB, upload, ownership, SSRF, metrics).
- `tests/e2e/test_preview.py`: the preview page in Chromium (WebGL renders, video and character in sync, keyboard,
  downloads, WCAG AA contrast, 400 px width).
- `tests/e2e/inspect-public.mjs`: grok-bot.directory's own `inspectMcpServer` check.
- `scripts/load_test.py`: N jobs from separate sessions against a running stack.

## Deploy

Prepared, not run: `deploy/oracle/motion.sh` (release folders, health-checked swap, automatic rollback, CPU and
memory caps), `deploy/oracle/tunnel-route.sh`, and [docs/RUNBOOK.md](docs/RUNBOOK.md) (deploy, rollback, logs,
clearing the queue, rotating keys). Settings: [docs/configuration.md](docs/configuration.md).

## Privacy and security

Input videos are deleted when capture ends; results (including a silent 480p preview copy of the captured part)
after 24 hours or at once with `delete_motion`. No accounts, analytics or tracking. See [PRIVACY.md](PRIVACY.md)
and [SECURITY-REVIEW.md](SECURITY-REVIEW.md).

## Packaging and listings

- Grok Build / Cursor plugin: `.grok-plugin/`, `.cursor-plugin/`, `mcp.json`, `.mcp.json` and the
  `game-animation` skill (Unity, Unreal, Godot, three.js, Blender import steps).
- Ready-to-paste listings for grok-bot.directory (app and the "Mocap Studio" bot template), grok-build.directory
  and the Cursor Marketplace: [listings/](listings/).

Community project. Not made by, affiliated with or endorsed by xAI, X, SpaceXSI or Cursor.

## Credits

BlazePose GHUM 3D models by Google (Apache-2.0); three.js (MIT); FFmpeg (LGPL build); parts of MOV2RIG's MIT core
(as ported in three.ws). Full list in [NOTICE](NOTICE).
