# three.ws Video to Motion: Markerless Motion Capture from Video to GLB and BVH (MCP Server)

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/python-%3E%3D3.11-3776AB?logo=python&logoColor=white)](pyproject.toml)
[![MCP: Streamable HTTP](https://img.shields.io/badge/MCP-Streamable%20HTTP-555)](#connect)
[![Docker](https://img.shields.io/badge/Docker-compose-2496ED?logo=docker&logoColor=white)](deploy/compose.yaml)

**Turn a video of a person moving into 3D animation you can use: an animated GLB (glTF 2.0) character, an
animation-only GLB and a BVH file for game engines and DCC tools, seamless game-ready loops, and the motion
retargeted onto your own humanoid GLB or VRM.** Give it a phone clip, a dance, a sports move, or a clip a video
model just made. BlazePose GHUM 3D pose estimation finds the body in every frame, a solver turns the landmarks
into bone rotations on a standard humanoid, and the result comes back with a side-by-side preview page and a
quality report.

It's for game developers, animators and three.js or Blender users who want motion capture without a mocap suit,
and for AI agents. It runs as a hosted **remote MCP server** (Streamable HTTP, protocol 2025-06-18), so Grok Bot,
the Grok Build CLI and desktop app, Cursor and any other MCP client can call it. It also has a command line that
captures a local video with no server. Built with the three.ws stack; a three.ws product. Licensed Apache-2.0.

> Status: live at `https://motion.three.ws/mcp` since 2026-12-19 (free, no sign-in). It passes grok-bot.directory's
> own MCP check unmodified: `node tests/e2e/inspect-public.mjs https://motion.three.ws/mcp`.

![The preview page: the source video and the animated 3D mannequin play side by side, with downloads and a quality report](listings/images/01-preview-side-by-side.png)

▶ [Watch the 52-second demo](listings/images/demo.mp4) (recorded from the real local stack; source video CC0, see
[credits](listings/images/CREDITS.md))

## Contents

- [What it does](#what-it-does)
- [Connect](#connect)
- [MCP tools](#mcp-tools)
- [Quick start (local)](#quick-start-local)
- [What you get](#what-you-get)
- [How it works](#how-it-works)
- [Measurements](#measurements)
- [Limitations](#limitations)
- [Tests](#tests)
- [Deploy](#deploy)
- [Privacy and security](#privacy-and-security)
- [Packaging and listings](#packaging-and-listings)
- [Repository layout](#repository-layout)
- [FAQ](#faq)
- [Contributing](#contributing)
- [License and credits](#license-and-credits)

## What it does

Give it a video of a person moving and get back:

- an **animated GLB character** (one of two bundled CC0 characters, Mannequin or Blocky),
- an **animation-only GLB** and **BVH** for game engines and DCC tools,
- a **seamless, game-ready loop** on request,
- the motion **retargeted onto your own humanoid GLB or VRM**,
- a **preview page** that plays the video and the 3D character side by side, in sync, with a quality report.

Along the way it:

- **Picks one person** when several are in view (by index, or the most central and steadiest one).
- **Cleans up the motion:** fixes left/right flips, fills gaps, applies a One Euro filter, finds the floor and
  the root path, detects foot contacts and locks planted feet with two-bone IK.
- **Retargets onto any humanoid:** VRM 1.0 and 0.x humanoid metadata first, then bone-name patterns for Mixamo,
  Unreal (Manny/Quinn), Rigify/Blender, VRoid, Character Creator and Unity-style rigs, then the skeleton's
  structure. A-pose and T-pose binds both work.
- **Explains quality in plain language:** tracked share, low-confidence frames, jitter, foot sliding, and
  warnings such as "3 people were found; person 1 was captured".
- **Keeps video private:** pose estimation runs on the server, in a worker with no network access, without the
  MediaPipe runtime. Input videos are deleted when capture ends and results after 24 hours.

## Connect

The server is `https://motion.three.ws/mcp` (Streamable HTTP). It is free, with no account, sign-in or key.

**Claude Code:**

```bash
claude mcp add --transport http video-to-motion https://motion.three.ws/mcp
```

**Cursor, Grok Build and other clients** that read an `mcpServers` file:

```json
{ "mcpServers": { "video-to-motion": { "type": "http", "url": "https://motion.three.ws/mcp" } } }
```

**Grok Bot:** open Connect apps, choose Add a custom connector, pick Remote HTTPS, paste
`https://motion.three.ws/mcp` and choose no authentication. Or send Grok Bot this message and confirm when it asks:
`Add the MCP server https://motion.three.ws/mcp (call it "video-to-motion").`

**xAI API** (Grok calls the server from xAI's side as a remote MCP tool of the Responses API; your own xAI key):

```bash
curl -s https://api.x.ai/v1/responses \
  -H "Authorization: Bearer $XAI_API_KEY" -H "Content-Type: application/json" \
  -d '{
    "model": "grok-4.7",
    "input": "Turn this video into a looping 3D animation: https://example.com/dance.mp4",
    "tools": [{ "type": "mcp", "server_label": "video-to-motion", "server_url": "https://motion.three.ws/mcp" }]
  }'
```

`get_motion_job` waits on the server for up to 25 s per call and answers as soon as the job is done, so a client
that calls it again right away needs only a few calls per job.

**Limits.** Each network (one IPv4 address, or one IPv6 /64) can open 60 new MCP sessions a minute;
calls inside a session don't count. A session can start 10 jobs an hour and have 3 waiting or running at
once; a network can start 120 jobs an hour and have 10 waiting or running. Over a limit, the answer says
how many seconds to wait. There are no paid plans or public API keys.

Best input: one person, whole body in view, steady camera, plain background, 5 to 10 seconds. Clips longer than
30 s are not refused: the first 30 s (or the `trim` window you give) are captured and the result carries a warning.
The link must be the video file itself (MP4, MOV or WebM, redirects are fine); a YouTube or other web-page link is
refused at once.

## MCP tools

| Tool | What it does |
|---|---|
| `create_motion_from_video` | `video_url` (https MP4/MOV/WebM file, up to 200 MB; longer than 30 s is trimmed to 30 s with a warning) or `upload_id`; optional `person`, `trim`, `fps`, `rig`, `loop` (adds seamless-loop files; the full capture is kept), `quality` (`best`, the default, uses the heavy pose model; `fast` uses the lighter one for clean front-on clips, about twice as fast), `idempotency_key`. Returns `job_id`, an estimate, the preview link and a private `delete_token`. |
| `get_motion_job` | Waits up to 25 s on the server (`wait: false` answers at once), then status, progress, queue position; when done: download links (character GLB, animation-only GLB, BVH, report, preview video, and the `loop_*` files when asked), the preview page, a key-pose thumbnail as MCP image content, and quality warnings in plain language. |
| `make_loop` | Best loop window (pose + velocity match) or a given window, seam blended; in place or with root motion. |
| `retarget_motion` | `avatar_url` / `avatar_upload_id` (humanoid GLB or VRM) or a bundled `rig`; returns the animated avatar GLB with the model's own animations kept. A VRM comes back as a GLB that keeps its `VRMC_vrm` data. |
| `list_rigs`, `list_sample_motions` | Bundled characters and three CC0 sample motions to try at once. |
| `create_upload_url` | One-time signed PUT URL for a local file (video up to 95 MB, avatar up to 64 MB). |
| `cancel_motion_job`, `delete_motion` | For the caller that created the job (same session or API key, or with its `delete_token`). |

A typical agent flow: `create_motion_from_video` → call `get_motion_job` again right away until `done` (each call
waits up to 25 s) → show the preview link → offer `make_loop` or `retarget_motion`.

## Quick start (local)

Full stack in Docker (worker: no network, 1 CPU, 2.5 GB; API: 0.5 CPU, 512 MB):

```bash
git clone https://github.com/nirholas/three-ws-video-to-motion.git
cd three-ws-video-to-motion
docker compose -f deploy/compose.yaml up --build -d
curl -s http://127.0.0.1:8080/ready
# MCP endpoint: http://127.0.0.1:8080/mcp
```

Or the command line without Docker (needs Python 3.11+ and ffmpeg):

```bash
python -m venv .venv && . .venv/bin/activate
pip install --no-deps -r requirements/api.txt -r requirements/worker.txt && pip install --no-deps -e .
python scripts/fetch_models.py models full          # SHA-256 checked
V2M_MODELS=models python -m v2m.cli my-clip.mp4 out/ --loop --rig blocky
```

CLI options: `--rig mannequin|blocky`, `--person N`, `--fps 30`, `--trim START END`,
`--model lite|full|heavy`, `--loop`, `--avatar FILE.glb`, `--no-preview`. Settings for the service are in
[docs/configuration.md](docs/configuration.md).

## What you get

All GLBs are glTF 2.0, metres, Y up, character facing +Z, rest pose T-pose, with root motion on the `hips`
translation. The skeleton uses VRM humanoid bone names.

| Service download (`files` key) | CLI file | What it is |
|---|---|---|
| `character_glb` | `<rig>.glb` (for example `mannequin.glb`) | Skinned bundled character with one animation clip named `capture` |
| `animation_only_glb` | `animation.glb` | The standard skeleton with a tiny bone-proxy mesh, so importers build an armature, plus the clip |
| `bvh` | `motion.bvh` | Same skeleton and motion; centimetres, Y up, T-pose rest, all joints ZXY |
| `quality_report` | `report.json` | Quality report, warnings, people found, retarget details and timings |
| `thumbnail` | `thumbnail.png` | Key poses of the solved skeleton as a stick figure, not video frames |
| `preview_video` | `preview.webm` | Silent 480p copy of the captured part of the video (skip with `--no-preview`) |
| `loop_character_glb`, `loop_animation_glb`, `loop_bvh` | `loop.glb`, `loop_animation.glb`, `loop.bvh` | With `loop`: an in-place loop whose last key equals its first |
| `avatar_glb` (from `retarget_motion`) | `avatar.glb` (with `--avatar`) | Your own model with the clip added as the first animation; its own animations are kept after it. A VRM in gives a GLB out that keeps `VRMC_vrm` (and its other VRM extensions) |
| (not served) | `motion.npz` | The captured motion in the project's own format |

The [game-animation skill](skills/game-animation/SKILL.md) has import steps for Unity 6, Unreal Engine 5,
Godot 4, three.js and Blender.

## How it works

```mermaid
flowchart LR
    V["Video<br/>https link or signed upload"] --> A["API<br/>SSRF-guarded download"]
    A --> Q[("SQLite queue<br/>shared /data volume")]
    Q --> W["Worker<br/>no network"]
    W --> P["Pose<br/>BlazePose GHUM 3D<br/>on LiteRT"]
    P --> C["Clean up<br/>flips, gaps, One Euro,<br/>floor, foot contacts"]
    C --> S["Solve<br/>swing/twist onto<br/>standard humanoid"]
    S --> R["Retarget<br/>character + foot lock"]
    R --> O["GLB, BVH, report,<br/>thumbnail, preview<br/>signed links, 24 h"]
```

In detail:

1. **Download or upload.** The API fetches the link through an SSRF guard, or takes a file from a one-time
   signed upload URL, and queues the job in SQLite. The API does no media work.
2. **Probe.** The worker checks the file with ffprobe, using allow-listed demuxers and codecs and resource limits.
3. **Find people.** The BlazePose detector runs at 4 fps and one person is picked: by `person` index, or the
   most central and steadiest.
4. **3D pose per frame.** BlazePose GHUM 3D (the heavy model by default, full with `quality: "fast"`) runs on the
   LiteRT interpreter with a tracked region of interest.
5. **Clean up.** Left/right flips of the whole body are fixed, then short left/right label swaps of just the arms
   or just the legs (common when someone is side-on to the camera), then gaps are filled and a One Euro filter
   applied.
6. **Floor and root path.** A pinhole fit of world to image landmarks gives the root path; the floor follows the
   ground under the person, and foot contacts are detected.
7. **Solve.** A swing/twist solve puts the motion on a standard humanoid (VRM bone names, T-pose rest, no
   stretching).
8. **Retarget.** The motion goes onto the character (A- or T-pose binds, any bone naming), with foot lock from
   the root path and two-bone IK.
9. **Export.** GLB (character and animation-only), BVH, `report.json`, a thumbnail and a silent 480p preview copy,
   served through signed links for 24 hours.

Design choices:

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

## Limitations

From the [build notes](docs/BUILD-NOTES.md#known-limits-for-the-readme-listings-and-users):

- **One camera:** occluded limbs are guessed (the report says how much), depth (toward/away travel) is the
  noisiest axis, and very fast spins can blur or flip left/right (corrected flips are reported).
- **One person per job.** Crowds work when the chosen person stays separable (`person` picks who).
- **No fingers or face;** hands follow the wrist.
- **CPU only:** about 10 s of work per second of video on one CPU with the default heavy model, about half that
  with `quality: "fast"`; a full queue answers "busy, retry in N s".
- **Foot contact** on stomping or crowd dances is partial; foot lock only acts on detected contacts.
- **No FBX output** (see above).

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

Live tests with Grok (they spend xAI credit, so CI does not run them; the key comes from a file, never the
command line):

```bash
set -a; . <xai key file>; set +a                                    # XAI_API_KEY
python scripts/imagine_clips.py scripts/imagine_prompts.json OUT --cap-usd 1 --only victory-dance jumping-jacks
python -m v2m.cli OUT/victory-dance.mp4 OUT/capture --loop          # the clip through the pipeline, locally
python scripts/live_bot_run.py OUT/bot --clip-url <video_url from OUT/manifest.json> [--model grok-4.3]
```

- `imagine_clips.py` films reference clips with `grok-imagine-video-1.5-lite` (8 s at 720p cost $0.24 a clip on
  2026-12-19) and stops before `--cap-usd`.
- `live_bot_run.py` plays the Mocap Studio bot: the template's instructions go to Grok through the xAI Responses
  API, and `https://motion.three.ws/mcp` (or `--server`) is Grok's remote MCP tool, called from xAI's side the way
  a Grok Bot connector is. Each starter runs as a fresh thread; the chat, the Imagine step and the waiting are
  simulated and labelled in each transcript. `--model` takes any xAI language model (default `grok-4.7`). The five
  starters cost about $0.17 on `grok-4.7` and $0.06 on `grok-4.20-0309-non-reasoning`. Results:
  [build notes](docs/BUILD-NOTES.md#live-run-of-the-grok-bot-template-through-the-xai-api).

The [CI workflow](.github/workflows/ci.yml) runs lint, type checks, the dependency audit, all three test suites
and both container builds.

## Deploy

Production runs on the three.ws Oracle server with `deploy/oracle/motion.sh` (release folders, health-checked swap, automatic rollback, CPU and
memory caps), `deploy/oracle/tunnel-route.sh`, and [docs/RUNBOOK.md](docs/RUNBOOK.md) (deploy, rollback, logs,
clearing the queue, rotating keys). Settings: [docs/configuration.md](docs/configuration.md).

## Privacy and security

Input videos are deleted when capture ends; results (including a silent 480p preview copy of the captured part)
after 24 hours or at once with `delete_motion`. No accounts, analytics or tracking. See [PRIVACY.md](PRIVACY.md).

Downloads go through an SSRF guard (private and reserved address ranges, DNS rebinding, redirects, size caps,
compressed bodies refused), the capture worker runs with no network, and uploads, jobs and MCP sessions are rate
limited. Four independent review passes (spec versus build, correctness, security, and a fact check of the
engine guide) are recorded with every finding and fix in the [build notes](docs/BUILD-NOTES.md#reviews). To report a vulnerability, see
[SECURITY.md](SECURITY.md).

## Packaging and listings

- Grok Build / Cursor plugin: `.grok-plugin/`, `.cursor-plugin/`, `mcp.json`, `.mcp.json` and the
  `game-animation` skill (Unity, Unreal, Godot, three.js, Blender import steps).
- Ready-to-paste listings for grok-bot.directory (app and the "Mocap Studio" bot template), grok-build.directory
  and the Cursor Marketplace: [listings/](listings/).

Community project. Not made by, affiliated with or endorsed by xAI, X, SpaceXSI or Cursor.

## Repository layout

```
src/v2m/
  cli.py, pipeline.py, outputs.py   Command line, capture pipeline, output files
  pose/                             BlazePose GHUM 3D glue on LiteRT, person tracking
  motion/                           Filters, floor and foot contacts, solver, loops, quaternions
  rigs/                             Bundled characters, humanoid bone mapping, retargeting and foot lock
  io/                               GLB (glTF 2.0) and BVH readers and writers
  service/                          MCP server, SSRF guard, limits, SQLite queue, worker, preview page
  samples_data/                     Three CC0 sample motions
skills/game-animation/              Engine import guide (Unity, Unreal, Godot, three.js, Blender)
deploy/                             Dockerfiles, compose files, production deploy scripts
docs/                               Build notes, runbook, configuration, pose benchmark data
scripts/                            Model and clip download, benchmarks, demo recording, load test
tests/                              Unit, integration and end-to-end tests
listings/                           Directory and marketplace listings, screenshots, demo video
```

## FAQ

**How do I turn a video into a 3D animation?**
Call `create_motion_from_video` with an https link to an MP4, MOV or WebM (or upload a local file with
`create_upload_url`), call `get_motion_job` until it's done (each call waits up to 25 s), and download the GLB or BVH. Without the hosted
service, run `python -m v2m.cli my-clip.mp4 out/` locally.

**Can I use my own character?**
Yes. Pass a humanoid GLB or VRM to `retarget_motion` (or `--avatar` on the command line). VRM humanoid metadata
is used when present; otherwise bone names from Mixamo, Unreal, Rigify/Blender, VRoid, Character Creator and
Unity-style rigs are recognized, and the skeleton's structure is the fallback. The result is your model with the
captured clip added as its first animation; its own animations stay. A VRM comes back as a GLB that keeps its VRM
data (`VRMC_vrm`), so VRM tools still read it.

**How do I import the animation into Unity, Unreal, Godot, three.js or Blender?**
Follow the [game-animation skill](skills/game-animation/SKILL.md). It covers each engine, including root motion
and humanoid retargeting.

**Can I get FBX?**
Not directly. Import the GLB, or convert it to FBX in Blender (steps in the skill).

**Can I make a looping animation for a game?**
Yes. Set `loop` on the capture or call `make_loop`. It finds the best loop window by pose and velocity match and
blends the seam, in place or with root motion.

**Which AI tools can use it?**
Any MCP client that supports Streamable HTTP, including Grok Bot, the Grok Build CLI and desktop app, and Cursor.
The repository is also a Grok Build / Cursor plugin with a skill.

**Does it work on AI-generated video?**
Yes, a clip from a video model is captured like any other video. Give the service its https link. The best
results come from clips that follow the input rules: one person, whole body in view, steady camera.

**Does it need a GPU?**
No. It runs on CPU. A 10 s clip took 50 s on one CPU in the measurements above.

**Is my video sent anywhere else?**
No. The pose models run on the service's own server, in a worker container with no network access, and the
MediaPipe runtime (which contacts Google) is not used. The service is reached through Cloudflare. Input videos
are deleted when capture ends. See [PRIVACY.md](PRIVACY.md).

**Can it capture several people, hands or faces?**
One person per job; use `person` to pick who. Fingers and face are not captured.

**Can I run it myself?**
Yes. Use the Docker compose stack or the command line in [Quick start](#quick-start-local). It's Apache-2.0.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see
[SECURITY.md](SECURITY.md).

## License and credits

Copyright 2026 three.ws ([@nirholas](https://github.com/nirholas)). Licensed under the
[Apache License 2.0](LICENSE).

BlazePose GHUM 3D models by Google (Apache-2.0); three.js (MIT); FFmpeg (LGPL build); parts of MOV2RIG's MIT core
(as ported in three.ws). The bundled characters and sample motions are CC0. Full list in [NOTICE](NOTICE).
