# Build notes: three.ws Video to Motion

How this service was built and measured: the decisions and why they were made, the benchmarks, the test results with
the commands that produced them, the protocol checks, the reviews and the live results. Dates are UTC.

## Decisions

### D1. A separate repository, not part of `three-ws-motion`
`nirholas/three-ws-motion` is a different product (text or a Motion Score to a three.js AnimationClip), and
`nirholas/three-ws-mocap` is a clip-store package. Building inside either would mix products, so the service has its
own repository, `nirholas/three-ws-video-to-motion`, created on 2026-12-18.

### D2. Pose runtime: BlazePose GHUM 3D models on the LiteRT interpreter, our own glue (no MediaPipe runtime)
Evidence (2026-12-18, on the build machine):
- `mediapipe==1.3.0` (Python Tasks API, newest release older than two weeks): running PoseLandmarker on
  random frames under `strace -f -e trace=socket,connect,sendmmsg` shows a DNS query for
  `play.googleapis.com` and HTTPS (port 443) connects to `2001:4860:4847:400::` and
  `2001:4860:4842:400::`. `libmediapipe.so` embeds `third_party/mediapipe/util/analytics/*.proto` and
  `CLEARCUT_*` strings. No documented or discoverable off switch. **It phones home.**
- `ai-edge-litert==2.4.1` (Google's TFLite/LiteRT interpreter) running the same two `.tflite` models
  (`pose_detector.tflite`, `pose_landmarks_detector.tflite`, unzipped from the `.task` bundle) for 40
  invocations: **0** AF_INET/AF_INET6 sockets, 0 DNS, and no analytics/clearcut strings in its `.so` files.
- So `src/v2m/pose/blazepose.py` re-implements the runtime glue: SSD anchors (2254, strides 8/16/32x3),
  sigmoid scores, weighted NMS (IoU 0.3), keypoint-aligned rotated ROI (x1.25), 256x256 crop, landmark
  decode, 7x7 heatmap refinement, ROI projection and world-landmark rotation, ROI tracking from aux
  landmarks 33/34. Verified visually against a real clip (skeleton overlay lines up).
- Defense in depth: in production the capture worker container runs with **no network at all**.
- Rejected: RTMPose/RTMW (2D only, needs a 3D lifter; the common lifters (VideoPose3D, MotionBERT) are
  trained on Human3.6M, which is research-only / non-commercial). MediaPipe runtime (telemetry, above).
- Model license: BlazePose GHUM 3D model card (Apache-2.0), confirmed in the license audit (`NOTICE`).
- Models pinned by SHA-256 in `scripts/fetch_models.py`.

### D3. Language: Python for the worker and the MCP server
The pose glue and solver are NumPy; one language for worker + server keeps one dependency audit,
one container base, and lets the server import the same job/storage code. MCP via the official
`mcp` Python SDK (2.3.0, `MCPServer`, Streamable HTTP).
Dependency versions are the newest releases at least two weeks old on 2026-12-18:
numpy 2.5.5, ai-edge-litert 2.4.1, mcp 2.3.0, starlette 1.10.0, uvicorn 0.55.0, httpx 0.29.0, pydantic 2.14.4.

### D4. Standard rig: VRM humanoid bone names, T-pose rest with identity local rotations
`src/v2m/motion/skeleton.py`. Y up, facing +Z, character's left on +X, metres, 1.70 m figure.
Identity rest rotations mean a bone's animated world rotation *is* its delta from T-pose, which is
exactly what retargeting applies to other rigs.

### D5. License: Apache-2.0 (matches `nirholas/three-ws-mocap` and `nirholas/three-ws-motion`)

### D6. Filtering: One Euro on world landmarks (min_cutoff 1.5 Hz, beta 5) and on image landmarks (beta 15)
Measured on synthetic limb swings with 1 cm landmark noise (20 seeds each), RMS error vs the clean signal:
-42% at 0.5 Hz, -34% at 1 Hz, -17% at 2 Hz, break-even at 3 Hz; the zero-phase version lags less than a causal
one (`tests/unit/test_motion.py::test_one_euro_removes_jitter_without_lag`).

### D7. Default pose model `full` at 30 fps
`heavy` costs 2x the CPU of `full` for a modest change in output; `lite` saves only ~13% CPU over `full` and is
noisier (+10% jitter). 15 fps halves the cost but loses the fast motion the service is for (spins, kicks). So:
`V2M_MODEL=full`, capture at the video's rate capped at 30 fps, frames processed at up to 1280 px on the long
side. See [Pose benchmark](#pose-benchmark).

**Update 2026-12-20: default is now `heavy`, with `quality: "fast"` for `full`.** A user clip on
motion.three.ws (two people, side-on runner, handheld phone, a caption over the body, the head often cut off by the
top of the frame) came out unusable on `full`: with the head out of frame the model shrank the whole skeleton to
fit, placing the wrists at the real shoulders with visibility above 0.9, so 49 of 364 frames had a hand above the
head and one frame sprawled backwards. `heavy` on the same clip: 15 such frames, peak turn speed 806 deg/s instead
of 1,601, and the poses match the video at every checked instant. On the 14 Commons clips `heavy` is not uniformly
better by the jitter metric (lower on 7, higher on 5, e.g. Mayan deer dance 29.8 -> 47.6 mm, swing poi 20.5 -> 27.3
mm), and hand-above-head frames on the DDR clip fall from 277 to 87. The service is for real-world clips, where the
failures `full` makes are the visible ones, so `best` (heavy) is the default and `fast` keeps `full` for clean
front-on clips at half the CPU.

**Per-limb left/right swaps** (`pipeline.fix_limb_swaps`, after `fix_flips`): seen side-on, the model swaps the
labels of just the arms or just the legs for 1 to 3 frames while the hips keep theirs, which the hip-line check in
`fix_flips` cannot see. A two-state Viterbi per limb pair (elbow down, knee down; never shoulders or hips, which
steer the torso) over the whole clip minimises image (torso lengths) plus 3D (half metres) landmark motion between
tracked frames, with a 0.15 cost per swapped frame. On the six Commons clips checked it never increased jitter
(e.g. heavy on the assemble clip: 35.1 -> 24.9 mm) and found no swaps on clean front-on clips.

### D8. Bot template name "Mocap Studio", not "Animator"
"Animator" is already taken twice on grok-bot.directory (one with about 2,500 adds), and a second "Animator" would
break the directory's "not a copy of an existing bot" rule. The template's behaviour is the planned
Animator bot (`listings/grok-bot-bot-template.md`).

### D9. `motion_from_text` not added
`nirholas/three-ws-motion` is Apache-2.0 but JavaScript; using it would put Node into the hardened Python images
and a second dependency audit into this service. It was optional and is left for later.

### D10. FBX not produced
No permissively licensed converter writes correct skinned FBX animation from Python (Autodesk's FBX SDK is not
open source; Blender is GPL and would have to run as a separate program). The README, the tool text and the `game-animation`
skill say plainly that FBX is not supported and give the Blender route.

### D11. Uploads 95 MB, links 200 MB
Cloudflare Free/Pro reject request bodies over 100 MB, so PUT uploads are capped at 95 MB (`V2M_MAX_UPLOAD_MB`);
links fetched by the service keep the 200 MB limit.

### D12. Sample motions
Three CC0 samples (`src/v2m/samples_data/`, built by `scripts/build_samples.py` from CC0 Wikimedia clips): an
in-place Igbo dance loop, the same dance with root motion (on Blocky), and a poi-swinging clip kept on purpose to
show what low light and hidden legs do to the quality report.

### D13. Feet against the local floor
A slightly tilted camera turns walking toward it into a slope and monocular depth drifts, so planted feet were
read as airborne (Igbo clip: 0% contacts, 90% "airborne"). The stage now follows the floor under the person (10th
percentile of the lowest foot over 1.5 s) and uses a clip-adaptive speed limit for planted feet. 2-step clip:
contacts 16% → 41%, airborne 68% → 20%; Igbo clip: airborne 90% → 53% (a stomping dance; the rest are real lifts
or noise). Test: `test_local_floor_follows_a_sloped_walk`.

## Pose benchmark

`python scripts/benchmark_pose.py tests/clips.json $MODELS bench.json --clip-dir $CLIPS` (2026-12-19, 02:56 to
04:45 UTC), raw rows in `docs/benchmarks/pose-2026-12-19.json`, tables by `scripts/summarize_benchmark.py`.
Machine: a shared cloud VM, 4 x Intel Xeon 2.20 GHz, busy with other builds (load average 7 to 29,
recorded per row as `load1`). One thread per run; CPU time = process + ffmpeg child CPU seconds, divided by the
processed clip length (at most 12 s). Frames at most 1280 px on the long side (720 px for portrait clips).
"Tracked" counts every frame including title cards (the ballet tutorials open with several seconds of text,
hence their low share and low CPU). "Jitter" is raw landmark noise before our filters. "vs heavy" is the mean
per-joint distance from the heavy model's hip-relative world landmarks at the same instants.

Clips: 14 CC BY / CC BY-SA / CC0 videos from Wikimedia Commons, authors and licenses in `tests/clips.json`
(not redistributed; `scripts/fetch_test_clips.py` downloads them with SHA-256 checks).

| Model | fps | Clips | CPU s per video s (median) | min to max | Tracked | Low-confidence | Jitter mm | vs heavy@30 mm |
|---|---|---|---|---|---|---|---|---|
| heavy | 30 | 14 | 6.65 | 2.52 to 9.01 | 98% | 1.0% | 48.5 | reference |
| full | 30 | 14 | 3.32 | 1.38 to 5.24 | 96% | 0.0% | 49.05 | 109.85 |
| lite | 30 | 14 | 2.88 | 1.2 to 4.94 | 98% | 0.0% | 54.05 | 122.05 |
| heavy | 15 | 14 | 3.58 | 1.54 to 5.91 | 98% | 4.0% | 28.1 | 35.65 |
| full | 15 | 14 | 1.94 | 0.89 to 3.87 | 96% | 0.0% | 34.4 | 116.3 |

| Clip | Size | People | full@30 CPU s/s | full@30 tracked | full@30 jitter mm | lite@30 CPU s/s | heavy@30 CPU s/s | load1 |
|---|---|---|---|---|---|---|---|---|
| 2000-powermove.webm | 1280x720 | 2 | 3.08 | 100% | 63.4 | 2.77 | 5.99 | 7.0 |
| 6-step-example.webm | 640x360 | 1 | 2.97 | 100% | 53.9 | 2.51 | 6.68 | 25.5 |
| airflare.webm | 1280x720 | 2 | 3.85 | 92% | 153.5 | 3.28 | 7.4 | 28.9 |
| assembl-dance-technique-1080p.webm | 960x540 | 1 | 1.4 | 28% | 44.2 | 1.25 | 2.52 | 12.6 |
| balanc-ballet-technique-tutorial.webm | 960x540 | 1 | 1.74 | 40% | 66.9 | 1.62 | 3.17 | 15.9 |
| beautiful-igbo-cultural-dancers.webm | 404x720 | 2 | 5.24 | 100% | 36.5 | 4.89 | 9.01 | 14.9 |
| chass-ballet-technique-tutorial.webm | 960x540 | 1 | 1.5 | 33% | 70.5 | 1.34 | 2.81 | 14.3 |
| demonstration-of-a-2-step.webm | 1280x720 | 1 | 4.33 | 100% | 34.1 | 3.55 | 7.84 | 12.5 |
| juggling-with-swing-poi.webm | 404x720 | 1 | 3.77 | 100% | 34.3 | 3.3 | 7.51 | 14.1 |
| man-playing-dance-dance-revolution.webm | 356x720 | 1 | 3.75 | 100% | 43.7 | 3.17 | 7.36 | 17.7 |
| performance-of-mayan-deer-dance-in-coban.webm | 1280x720 | 2 | 4.92 | 35% | 86.1 | 4.94 | 6.62 | 13.5 |
| pli-ballet-technique-tutorial.webm | 960x540 | 1 | 1.65 | 46% | 29.0 | 1.43 | 3.4 | 16.8 |
| relev-ballet-technique-tutorial.webm | 960x540 | 1 | 1.38 | 35% | 69.0 | 1.2 | 2.62 | 10.1 |
| salto-a-la-comba.webm | 1280x720 | 1 | 3.56 | 100% | 31.4 | 2.99 | 7.26 | 12.3 |

Reading: `full` at 30 fps costs a median 3.3 CPU s per second of video on this shared machine (1.4 to 5.2).
Decision D7.

## One CPU (production limits)

Full stack in Docker (`deploy/compose.yaml` + `deploy/compose.test.yaml`), worker capped at `cpus: 1.0`,
2560 MB; API 0.5 CPU, 512 MB. Single job via MCP (create, poll every 1 s, read the
worker's cgroup `cpu.stat` before and after; `scripts/time_one_job.py`), host load average 16 to 18 from other
builds:

| Clip (made with ffmpeg from a Commons clip) | Motion captured | Wall time, request to done | Worker CPU | CPU s per video s |
|---|---|---|---|---|
| poi juggling, 10.0 s, 720x1280 H.264 | 9.97 s | **50.3 s** | 46.6 s | 4.7 |
| deer dance, 10.0 s, 1280x720 (crowd; person visible 4.5 s) | 4.5 s | 43.8 s | 40.8 s | 4.1 per decoded s |

So a 10 s clip with one CPU waits about 50 s when the queue is empty. `DEFAULT_RATE = 5.0` in `app.py` and the
listings ("about a minute") use this number; after the first jobs the service uses its own measured rate.

## Docker stack, inspector checks, load test

- Images: `docker build -f deploy/api.Dockerfile` (340 MB) and `-f deploy/worker.Dockerfile` (509 MB). The worker
  build compiles FFmpeg 7.1.6 from the SHA-256-pinned tarball and **fails unless** `ffmpeg -L` reports the LGPL
  and `-buildconf` has no `--enable-gpl`/`--enable-nonfree` (this gate was broken before: the licence text wraps
  across lines; fixed in `23931e2`).
- `docker compose -f deploy/compose.yaml -f deploy/compose.test.yaml up -d` → `/ready` `{"ready":true}`.
- **MCP client end to end** (`tests/e2e/mcp_flow.py` against the stack, 6.1 s 1080p 2-step clip by link,
  user avatar with Unreal bone names): initialize, 9 tools, capture done in ~36 s, thumbnail image content, all
  6 downloads type-checked, loop seam 0.66° (typical step 0.89°), retarget `mapping_source: names`. Exit 0.
- **grok-bot.directory check** (`node tests/e2e/inspect-public.mjs http://127.0.0.1:8080/mcp --local`, the
  directory's own `inspectMcpServer` from `cursor/community-plugins@3fc94aa`, with only its https/public-host
  checks relaxed for localhost): `PASS: ok, auth none, 9 tools (local mode)`; website name, description read.
- **MCP Inspector** (`@modelcontextprotocol/inspector@2.17.0 --cli http://127.0.0.1:8080/mcp`): `tools/list` → 9
  tools; `tools/call list_rigs` → 2 rigs; `tools/call create_motion_from_video video_url=http://10.0.0.1/x.mp4`
  → `isError: true`, `bad_url`.
- **Load test** (`scripts/load_test.py … --jobs 25 --trim 3`, each job from its own MCP session, upload path,
  queue cap 20, one worker at 1 CPU), final images:
  `accepted 20, busy_answers 5 (retry_after_s 50), statuses {done: 20}, failure_codes [], total 285.8 s`;
  worker and API `RestartCount=0`, `OOMKilled=false`; `/ready` true afterwards. The last job's estimate at
  creation was 296 s; it finished after 266 s (before the estimate fix in `885c76b` the same run estimated
  1021 s). Earlier runs on earlier images: 21 accepted / 4 busy / 21 done, twice.

## Test results

All on the build machine, 2026-12-19 (rerun after the live-run fix below), with `V2M_MODELS`, `V2M_CLIPS` and `PLAYWRIGHT_BROWSERS_PATH` set:

| Command | Result |
|---|---|
| `ruff check src tests scripts` | All checks passed |
| `mypy src` | Success: no issues found in 35 source files |
| `pytest tests -q` | **154 passed, 0 skipped** in 341 s (unit 117, integration 18, e2e 19) |
| `pip-audit -r requirements/api.txt --no-deps --disable-pip` | No known vulnerabilities found |
| `pip-audit -r requirements/worker.txt --no-deps --disable-pip` | No known vulnerabilities found |

- Unit: filters, solver (known pose in, known rotations out), loop maker, BVH/GLB round trips, GLB parser
  hardening, humanoid mapping, retarget and foot lock, local floor, SSRF (19 address classes, DNS rebinding,
  redirects, size cap, compression), rate limits, sessions, signing, queue, leases, retention, uploads, ownership.
- Integration: 3 real clips through the whole pipeline to files (re-parsed), loop + retarget on a real capture,
  a clip with no person, 12 hostile-media cases, the command line with `--loop`.
- E2E: MCP client against real API + worker processes (11 tests), preview page in Chromium (7 tests).

## Demo

`listings/images/demo.mp4`: 52 s, 1280x800 H.264, recorded by `scripts/record_demo.py` from the Docker stack
(real MCP calls; the 61 s wait for the capture is shown 10x faster and labelled "sped up"; everything else is
real time). It shows: the create call and response, live job progress, the capture's preview page with the video
and the Mannequin in sync, `make_loop` (seam 9.8°, typical step 6.4°) and its loop playing, and `retarget_motion`
onto Blocky playing. Screenshots: `listings/images/01-preview-side-by-side.png`, `02-loop.png`,
`03-retarget.png`, `04-landing.png` (1600x1000). Source video CC0 (`listings/images/CREDITS.md`).

## Live run with a public link

`python scripts/live_flow.py http://127.0.0.1:8080/mcp MANIFEST OUT --avatar-url http://files:8000/hero.glb` against
the Docker stack (worker at 1 CPU), 2026-12-19. The video was given as its public `https://upload.wikimedia.org/...`
link, so the API fetched it over the internet through the SSRF guard, the way a link from a video generator reaches
the service. The script does what the Grok Bot template tells the bot to do: capture with `rig = mannequin` and
`loop = true`, poll, download every file, `make_loop`, then retarget onto Blocky and onto a user GLB with Unreal
bone names.

| Step | Result |
|---|---|
| Capture, 6.1 s 1080p clip | done in 35.6 s from the call (estimate 47 s); tracked 100%, jitter 23.3 mm, foot slip 0.8 mm/s |
| Warnings passed on | "very fast turns ... can be smoothed or come out with the wrong direction"; "Left and right were swapped by the tracker 1 time(s) and corrected" |
| Downloads | 9 files, every one type-checked: character GLB, animation-only GLB, BVH, report, thumbnail, preview video, and the three loop files |
| Loop (`loop = true`) | 0.83 s window, seam 0.66° against a typical 0.82° frame step |
| `make_loop`, retarget onto Blocky, retarget onto the user GLB | all done; both retargets mapped by bone names |

**Bug it found, fixed:** with `loop = true`, the capture's GLB, BVH and motion were *replaced* by the 0.83 s loop,
although the tool says "Also make ... a seamless loop". Someone asking for a dance lost the whole performance, and
retargeting that motion moved only the loop. Now the loop comes as extra `loop_character_glb`, `loop_animation_glb`
and `loop_bvh` files, while the main files, `motion_id` and the preview keep the whole capture (6.09 s here). The
command line's `--loop` had the same behaviour and was changed the same way. Tests:
`test_capture_with_loop_keeps_the_whole_performance` (e2e) and `test_cli_loop_adds_loop_files_and_keeps_the_capture`
(integration).

## Live run of the Grok Bot template through the xAI API

2026-12-19, evening. Two parts, each with the commands in the README's Tests section.

**Imagine clips through the pipeline.** `scripts/imagine_clips.py` made three 8 s, 720p clips with
`grok-imagine-video-1.5-lite`, using the template's own directing prompt: `victory-dance` and `jumping-jacks` at
16:9, and `victory-dance` again at 9:16. Each took 22 to 32 s to generate and xAI reported $0.24 per clip ($0.72 in
all; this is the price `PRICE_PER_SECOND_USD` plans with). `python -m v2m.cli CLIP OUT --rig mannequin --loop
--model full` ran each locally in 16 to 17 s, and every GLB it wrote (character, animation-only, loop, loop
animation-only) passed the Khronos glTF validator with 0 errors (the character files carry the bundled rig's
680 `ACCESSOR_JOINTS_USED_ZERO_WEIGHT` warnings, the same as the shipped samples).

| Clip | Tracked | Warnings in the report |
|---|---|---|
| victory-dance, 16:9 | 100% | legs out of view or hidden in 93% of frames |
| jumping-jacks, 16:9 | 100% | legs out of view or hidden in 39% of frames |
| victory-dance, 9:16 | 100% | fast turns; left and right swapped 16 times (corrected); 35 mm jitter |

Despite "whole body visible from head to feet the entire time", both 16:9 clips cut off the feet for much of the
clip (in the dance, the lower legs too). The 9:16 clip kept the feet in frame but came out as a backlit silhouette, which is
what the swaps and the jitter come from. Three clips are too few to change the directing prompt on; the report's
warnings described each problem correctly.

**The bot.** `scripts/live_bot_run.py` gives Grok the template's instructions and `https://motion.three.ws/mcp` as
a remote MCP tool, so xAI's servers call the production service the way a Grok Bot connector does. The thread is
simulated: starter 1 starts after a bot message with the 16:9 victory-dance clip's Imagine link, starter 2 links a
4 s Wikimedia Commons clip from `tests/clips.json`, starter 4's placeholder link is three.js's Xbot sample GLB, and
a capture still running at the end of a reply gets "(a minute later) Any update?" after 45 s.

| Starter | `grok-4.7` | `grok-4.20-0309-non-reasoning` |
|---|---|---|
| 1. victory dance loop for Unity | captured, polled to done, passed on the 93% legs warning, every file link with its signature; but see below | captured and delivered the loop files with the legs warning |
| 2. video link | captured and delivered | captured, but posted the preview link without its `exp` and `sig`, which answers 403 |
| 3. idle and wave for a VTuber | asked for a video and a model link, offered the bundled characters | asked for a video and a model link |
| 4. sample onto my character | `retarget_motion` of `sample_igbo_dance` onto Xbot, bone names mapped, delivered | the same |
| 5. what video works best | the template's capture advice, no tools | the same |

Cost: $0.17 on `grok-4.7` and $0.06 on `grok-4.20-0309-non-reasoning` for the five starters (xAI-reported),
plus $0.10 for a first round whose status check was broken (below).

Found and fixed:

- **Starter 4 asked for a "squat-jump" sample that the service has never had** (the samples are the Igbo dance
  loop, the Igbo dance with travel, and swing poi). Both models called `list_sample_motions` and said there was
  no such sample. The starter now asks for the Igbo dance loop; `tests/unit/test_live_bot_run.py` checks that
  every sample a starter names exists and that the template lists exactly the server's nine tools.
- The harness read the job status from the wrong level of the MCP result xAI passes through, so it never waited
  for a capture to finish; a reply that drops a signed link's query string now fails the link check.

Seen, not fixed:

- In one thread xAI's first call to the server failed with "MCP server unavailable: Failed to connect to MCP
  server" during `initialize`; the next call in the same reply worked. One failure in about 45 calls.
- `grok-4.7` linked Unity's glTFast manual page, which is a real page but came from neither the thread nor a tool.
- Both models pass `loop` and `root_motion` as the strings `"true"` and `"false"`; the server's pydantic
  arguments coerce them correctly.
- Grok Bot's Imagine step itself (filming inside the chat, the 480p default the template warns about) cannot be
  run through the API and is untested.

## Newcomer test fixes, checked live (2026-12-20)

Production at 8503d67, `V2M_MODEL=heavy`. Calls made with the `mcp` Python client against
`https://motion.three.ws/mcp`, and one fresh `claude -p` session (`--mcp-config`, `--strict-mcp-config`,
`--permission-mode default`).

| Check | Before | After |
|---|---|---|
| `get_motion_job` calls per job, client calling again at once (as Grok did) | 21, 77 and 65 in three grok-4.7 runs | 3 (8 s dance clip with `loop`: held 1.1 s, 25.1 s, 21.2 s; 48 s create to done) |
| Same, fresh `claude -p` ("looping walk cycle I can use in Blender", CC0 walk clip) | | 3 calls, 68 s, $0.27 |
| `stage` of a finished job | last working stage ("writing files") | `done` |
| loop.bvh seam (first vs closing frame) | 0.2 degrees, 2.3 cm (walk) | 0.0 degrees, 0.0 cm (walk); loop GLBs equal too |
| glTF validator on a capture's four GLBs (npm `gltf-validator` 2.0.0-dev.3.10, JS API) | character GLB: 680 ACCESSOR_JOINTS_USED_ZERO_WEIGHT | 0 errors, 0 warnings, 0 infos on all four |
| Retarget onto Xbot.glb (7 clips) | 1 clip, 1415 UNUSED_OBJECT | 8 clips (capture first), same 2 infos as the original file |
| YouTube link to `create_motion_from_video` | `created: true`, failed after polling | `unsupported_format` in 0.21 s; a Commons file page in 0.62 s; a redirecting `Special:FilePath` media link accepted |

## Known limits (for the README, listings and users)

- One camera: occluded limbs are guessed (the report says how much), depth (toward/away travel) is the noisiest
  axis, very fast spins can blur or flip left/right (corrected flips are reported).
- One person per job; crowds work when the chosen person stays separable (`person` picks who).
- No fingers or face; hands follow the wrist.
- CPU only: about 5 s of work per second of video on one CPU; a full queue answers "busy, retry in N s".
- Foot contact on stomping or crowd dances is partial (see D13); foot lock only acts on detected contacts.

## Reviews

Four independent passes on 2026-12-19, each by a reviewer that had not written the code. Every finding below was
checked against the code; "fixed" means a code change plus a test where one is practical.

### R1. Spec versus build (a reviewer given only the requirements and the repository)

| # | Finding | Fix |
|---|---|---|
| 1 | A body-read error (stalled server) or an over-long IDNA label escaped `fetch_one` and killed the fetcher task for good; `/ready` stayed green | body errors mapped to `FetchError`; `UnicodeError` → `bad_url`; fetcher loop survives any exception; `/ready` reports dead fetchers (`23931e2`; tests `test_body_read_errors_become_fetch_errors`, `test_overlong_idna_label_is_bad_url`) |
| 2 | Cancelling during a download left the job `queued` with the cancel flag set, unclaimable, holding a queue slot for 24 h | the heartbeat cancels the download task; `finish_fetch` queues or cancels atomically; janitor cancels any queued+flagged job (`test_cancel_during_download_never_queues`, `test_queued_with_cancel_flag_is_cleaned_up`) |
| 3 | GLB parser: negative/odd `byteStride` passed the range check and `as_strided` read memory outside the buffer | stride/count/offset validated, plain slicing instead of `as_strided` (`test_accessor_rejects_bad_stride_and_count`, `test_accessor_strided_read_is_exact`) |
| 4 | Uploads: no rate limit, no disk cap, interrupted uploads left `.part` files forever | per-client and per-IP upload limits, open-upload cap, free-disk check, any exception cleans up, sweep removes partial/stray files, one PUT per link (`test_upload_one_put_and_partial_files_swept`, `test_upload_urls_rate_limited`) |
| 5 | Anyone with a shared preview link could cancel or delete the job | owner-only (same session/API key) or the private `delete_token` returned at creation (e2e `test_delete_motion_needs_owner_or_token`) |
| 6 | Idempotent replays were checked after rate limits and upload checks | replay lookup first, before admission |
| 7 | Loop/retarget jobs kept the video copy for a fresh 24 h (repeatable forever) | derived jobs expire no later than their source (`test_derived_job_expires_with_its_source`) |
| 8 | Deploy probe accepted the old worker's `worker.alive`; a crash-looping new worker passed | `worker.alive` removed before the new worker starts; probe also requires both containers running with 0 restarts after 15 s |
| 9 | Production env did not set `V2M_WORKER_MEM_MB`, so the child limit equalled the container cap | `V2M_WORKER_MEM_MB=2048` in the default `motion.env` |
| 10 | ffmpeg stderr on a pipe read only at the end could deadlock on a noisy corrupt stream | stderr goes to a temp file (1 MB `RLIMIT_FSIZE`) |
| 11 | Uploads over 100 MB fail through Cloudflare Free/Pro | uploads capped at 95 MB (`V2M_MAX_UPLOAD_MB`); links still allow 200 MB; tool text and docs say so |
| 12 | Rate-limit memory kept IPs and session ids until restart, not "one hour" as PRIVACY.md said | pruned every minute by the janitor (`test_rate_limit_memory_forgets_after_an_hour`) |
| 13 | Input deleted before a retryable error, so retries could never succeed; failed avatar `consume_upload` queued a job without an avatar | inputs deleted only on terminal outcomes or after outputs are written; failed consume fails the job |
| 14 | Upload/sweep races could lose an input | jobs from uploads start in a non-claimable `pending_input` state; sweep lists files before reading live jobs and leaves files of existing upload rows alone |
| 15 | Two processes starting together could read an empty signing key | key written to a temp file and linked into place; keys under 32 bytes refused (`test_signing_secret_never_short`) |
| 16 | Minor: `/metrics` public; landing CSP lacked `frame-ancestors`; `delete_motion` ran a full sweep on the event loop; `drain` kept URLs; lease recovery could double-count | `/metrics` only from inside the container unless `V2M_METRICS_PUBLIC=1`; CSP added; single-job delete in a thread; `drain` uses `request_cancel`; recovery takes each job atomically (`test_lease_recovery_is_taken_once`) |

### R2. Correctness review of `src/v2m`

| # | Finding | Fix |
|---|---|---|
| 1 | `make_loop` with a 1-frame window raised `IndexError` (retried as internal) | windows under 0.3 s rejected as `bad_window` (`test_loop_window_too_short_is_a_value_error`) |
| 2 | Inputs were deleted before outputs were written (retry impossible after a late error) | deletion moved after the outputs |
| 3 | Sweep could delete a just-consumed upload before it was moved; job stuck in `pending_input` | sweep no longer deletes files of existing upload rows; a missing file fails the job (`adopt_upload`) |
| 4 | Loop "tail_hold" blended toward the wrong heading (seam snap on turning motions) | tail eases into the start pose turned to the end heading (`test_loop_tail_hold_keeps_heading_at_the_seam`) |
| 5 | Wait estimates counted download and queue time as capture time | `started_at` reset when the download finishes; rate = run time per processed second (`test_capture_rate_scales_with_clip_length`); estimates sum the actual jobs ahead |
| 6 | Slow uploads near the end of the window were swept mid-stream or unusable | a finished upload gets a fresh window; streaming uploads get a 1 h grace (`test_finished_upload_gets_a_fresh_window`) |
| 7 | Retargeting a sample lost its preview (hard link across volumes) | link, else copy |
| 8 | Malformed avatar JSON raised `AttributeError` (retried as internal) | mapped to `bad_avatar` |
| 9 | Deep node chains raised `RecursionError` (retried as internal) | mapped to `bad_avatar` |
| 10 | With `V2M_TRUST_PROXY=1`, `X-Forwarded-For` was trusted | only `CF-Connecting-IP` (set by Cloudflare) is used |

### R3. Security review

A security-focused review of `git diff 6c7af78..HEAD` and the service code, by a reviewer that had not written it:

| # | Finding | Fix |
|---|---|---|
| 1 | A doubly gzip-encoded download (590 bytes → 256 MB) would be inflated in memory by httpx before the size cap: OOM of the API from one link | `Accept-Encoding: identity`, raw reads, any content coding refused (`test_compressed_bodies_are_refused_not_inflated`) |
| 2 | 10,000 anonymous `initialize` calls would use up every MCP session slot for 30 min | new sessions limited per IP (60/min), `max_sessions` 2000, idle timeout 600 s (`test_new_mcp_sessions_limited_per_ip`) |
| 3 | One IP could fill the queue (new sessions bypass the per-session limit; slow-drip URLs retried) | at most 3 unfinished jobs per session and 10 per IP (IPv6 per /64; `test_ipv6_clients_grouped_by_64`, `test_active_jobs_capped_per_client`); slow-drip timeouts not retried |
| 4 | Disk could be filled (finished uploads not counted; fetches never checked free space) | finished uploads counted; free disk checked before accepting a link and before each download |
| 5 | `delete_motion` left the video copy in loops/retargets made from the capture | delete cascades to derived jobs (`test_delete_cascades_to_derived_jobs`) |
| H1 | `motion-api` shares the `three-ws` Docker network with the site's containers | accepted for now (cloudflared must reach the API); a dedicated network is planned |
| H2 | Users sharing one API key share a client tag (idempotency keys, uploads) | documented: issue one key per integrator, not per end-user platform; free-tier sessions are unaffected |

### R4. Fact check of the engine-import guide against current official docs

Nine corrections applied to `skills/game-animation/SKILL.md`: the three.js BVH snippet never updated its mixer and
scaled the root bone (root motion 100x); `SkeletonUtils` import and `retargetClip` target type; Godot's humanoid
profile has 56 slots incl. fingers/face and PascalCase names; Unity 6 menu is "Install package by name"; glTFast
clips need an Animator Controller; Unreal's "Import Into Level" claim removed, "Import to…" path and "Target
Preview Mesh" field; Blender FBX "Limit to > Selected Objects". 13 other claims confirmed with sources.


## Not built

- `motion_from_text` (D9) and FBX export (D10).
- The GitHub Actions workflow (`.github/workflows/ci.yml`) mirrors the local runs above; its jobs were run locally.
- The unmodified directory check against the production URL can only run once the service is deployed.
