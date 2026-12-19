# Build: "Video to Motion", a motion capture app for Grok Bot, Grok Build and Cursor

You are building one complete open-source contribution from start to finish. This file is self-contained. It does not depend on any other prompt, file, or earlier conversation. Read all of it before starting.

## The goal

Build a hosted **motion capture service exposed as a remote MCP server**, plus a ready-made **Grok Bot "Animator" bot**:

> Give it any video of a person moving: a phone clip, a dance, a sports move, or a clip Grok Imagine just made. You get back an animated 3D character as a GLB, motion data as BVH, a loopable game-ready clip, and a link to a preview page that plays the video and the 3D character side by side.

Grok Bot is xAI's AI teammate product (x.ai/bot). Bots work in Slack and Teams and gain tools through **apps**. An app is a remote MCP server URL or a GitHub plugin repo, listed on `grok-bot.directory`, an open directory where most listings appear within minutes.

Why this one:
- **Nothing like it exists**, as of 2026-12-18. Across 13,459 listings on grok-bot.directory there are **zero** for motion capture or "mocap". The Grok Build and Cursor catalogs have no motion or animation tools at all.
- **People want it.** The "3D Animation Bot" listing has 876 adds and "Animator" has about 2,500. Both make *videos*, not reusable 3D animation. Game studios, indie developers, VTubers, and marketing teams all need real animation data. Professional mocap costs thousands of dollars.
- Grok Bot can already make video with Imagine. Our app turns that video into 3D animation, so one bot can go from "make my character do a victory dance" to a file a game engine can use.

**Venues (prepare all of them; submitting is an owner action):** grok-bot.directory (the app, plus the bot template), grok-build.directory (as an MCP server), and the Cursor Marketplace (for game developers).

## Who you are working for

- The owner is GitHub user `nirholas`, who builds three.ws (a 3D and AI agent platform; repo `nirholas/three.ws`). This app is a three.ws product, so it may carry the three.ws name. The free tier must work without an account or payment.
- three.ws already has motion capture code you may reuse (it is the owner's code):
  - `src/group-mocap/` does browser capture with MediaPipe, identity tracking, foot lock, and MP4 export. It was ported from MOV2RIG's MIT-licensed core. Keep MOV2RIG's MIT notice. Never use MOV2RIG's GPL Blender adapter or its artwork.
  - There's also a `/video-to-motion` page, and a server-side worker that died when the GCP account closed. A bug in that worker was fixed: arms were wrong when the person turned, because the clavicles were missing from the parent map.
  - Read these through a **sparse, blobless clone**, because the repo is 3.1 GB: `git clone --depth 1 --filter=blob:none --no-checkout`, then a sparse checkout of only the paths you need.
  - Port what helps into the new repo. Don't build inside the three.ws repo.
- **Two different repos already exist and are NOT this project: `nirholas/three-ws-mocap` (the public @three-ws/mocap clip-store package) and `nirholas/three-ws-motion`.** Run `gh repo list nirholas --limit 1000` before creating anything. About `nirholas/three-ws-motion`: it is a zero-dependency library that compiles text or a "Motion Score" into a humanoid three.js AnimationClip, with IK and balance. Never write to it, and never mistake it for this build. You may *use* it as a dependency to add a `motion_from_text` tool ("a slow bow", "jumping jacks"). That gives agents motion with no video at all. Check its license and API first, and record the decision in the ledger.
- Commit identity is `nirholas <22895867+nirholas@users.noreply.github.com>`. Check `git config user.email` before every commit. Never use any other name or email.
- For repos the owner owns: commit to `main` and push after every working step. Run `git pull --rebase` first, and never force-push `main`. Work that doesn't build yet goes to a hidden ref (`git push -f origin HEAD:refs/wip/<name>`). Delete that ref once the work is on `main`.
- Never commit secrets. Keys live in mode-600 files under `~/.config/<project>/`.
- Build without asking. Pick the conventional default, write it down in the ledger, and keep going.
- Stop only for things that belong to the owner: their accounts, money, credentials, and anything public. That means making a repo public, opening PRs on others' repos, submitting to directories, publishing packages, **deploying to the live Oracle VM or changing DNS or tunnels**, and posting anywhere. Do everything up to that line, then list it under **Owner actions** at the very end.

## Environment (Google Cloud Shell)

- **Disk guard:** the root disk (where `/tmp` lives) is often above 95% full, and other builds share it. Check `df -h / /home` before any install, Docker build, or download over 200 MB. If less than 1.5 GB is free, don't start it. Push your work, write "paused: disk" in the ledger, and stop with a clear report. Share caches where possible (for example, one `PLAYWRIGHT_BROWSERS_PATH` for all builds) and delete your own large temporary files when you're done with them.
- `/home` is about 4.8 GB and shared with other sessions. Check `df -h /home` first. Put Docker build contexts, venvs, and `node_modules` in your session scratchpad (or `/tmp`).
- The machine can reboot without warning and wipe `/tmp` *and* all Docker state, so push after every chunk of work.
- Node is at `/usr/local/nvm/versions/node/v26.14.0/bin` and may be off PATH. Python 3.10 or newer is available. Docker is available.
- **There is no GPU, and production has no GPU either.** The production host is an Oracle VM (`three-ws-amd`: 2 OCPU, 16 GB) that already runs three.ws. So the capture pipeline must run on CPU in a time people will accept, and must not starve the main site: cap the worker container's CPU and memory.
- Headless WebGL works in Playwright Chromium with `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`. Read the canvas back (`preserveDrawingBuffer` plus `toDataURL`), because `page.screenshot()` can stall.
- MediaPipe sends Google usage statistics, and the browser build has no off switch. For the server, pick a pose runtime and check whether it phones home: MediaPipe Python Tasks, or an ONNX model such as RTMPose or RTMW (Apache-2.0) run with onnxruntime. Prefer one with no telemetry, and record the choice and why in the ledger.
- No xAI key is required. This service calls no model API.

## Public wording rules

- Never say or imply that xAI/SpaceXSI, Cursor, or X partners with, endorses, sponsors, or uses three.ws or this app. Grok Bot listings carry the directory's own "community app, not made by the Grok Bot team" label; respect it.
- No Elon Musk, Tesla, SpaceX, or Starship themes, names, or imagery. No celebrity likenesses in samples.
- **No crypto, tokens, wallets, or x402 payments.** If paid tiers come later, that's a separate owner decision.

## Resumability: this prompt may run more than once

1. Run `gh repo view nirholas/three-ws-video-to-motion`. If it exists, read its `LEDGER.md` and continue from where it stops.
2. If it doesn't exist, create it **private**.
3. Keep a `LEDGER.md` in the repo: decisions and why, phase status, evidence, benchmark tables, and open items. Update it and push after each phase.
4. Before building, re-verify the gap: search grok-bot.directory's sitemap (`https://grok-bot.directory/sitemap.xml`) for mocap, motion, animation, BVH, and retarget. Check the Grok Build and Cursor catalogs too. If a competitor has shipped, study it and make sure ours is clearly better.

## Study first (required)

- **How grok-bot.directory checks a submitted app:** clone `cursor/community-plugins` and read `apps/grok-bot/src/actions/submit-app.ts` and the `@directories/plugins/mcp-inspect` package. Our server must pass `inspectMcpServer`. Also read its listing rules at `https://grok-bot.directory/about`.
- **How Grok Bot bots and apps work:** read the guides at `https://x.ai/bot/guides` and listings at `https://x.ai/bot/marketplace`. Then look at popular listings on grok-bot.directory to see what a strong app page includes (skills bundled next to the MCP server, a description, and screenshots).
- **Grok Build plugin format:** `xai-org/plugin-marketplace` README.
- **Cursor plugin format:** `cursor/plugin-template`.
- The three.ws capture code listed above.

## What to build

### 1. The capture worker (Python or Node; your choice, justified in the ledger)

**Input:**
- An https video URL, or a file upload through a signed upload URL.
- MP4, MOV, or WebM; at most 30 s and at most 1080p (downscale before processing); at most 200 MB.
- Sniff the content type. Probe with `ffprobe`, passing arguments as an array, never a shell string.

**Pipeline:**
1. Detect people. If there's more than one, the user picks a person by index, or the most central, steadiest person is chosen by default.
2. 3D pose for every frame.
3. Fill gaps, then smooth with One Euro filtering.
4. Estimate the ground plane, and lock feet to stop sliding.
5. Extract root motion.
6. Solve the skeleton into bone rotations on a standard humanoid rig (swing and twist; no stretching).
7. Optionally: hand and finger pose if the runtime supports it, and face blendshapes out of scope unless they come for free.

**Loop maker:** find the best loop window (pose and velocity match), and blend it into a seamless game-ready loop on request.

**Retargeting:** onto bundled rigs (at least two humanoid characters with licenses that allow redistribution and commercial use, CC0 preferred, with sources in `NOTICE`), and onto a user-supplied GLB or VRM humanoid.

**Outputs:**
- An animated GLB on the chosen character.
- A GLB with the animation alone, for engine import.
- BVH.
- FBX only if a permissive converter does it correctly. Otherwise say plainly that it isn't supported.
- A JSON quality report: share of frames tracked, jitter, foot sliding, and frames where confidence was low.

**Performance:** benchmark CPU time per second of video at 720p, on this machine *and* with the container limited to 1 CPU. Put the table in the ledger. If it's too slow, cut the frame rate, model size, or resolution, and document the quality tradeoff with numbers.

### 2. The remote MCP server (Streamable HTTP, MCP 2025-06-18; TypeScript or Python)

**Tools,** each with a precise schema and a description written for agents:

| Tool | What it does |
|---|---|
| `create_motion_from_video` | `video_url`, plus optional `person`, `trim`, `fps`, `rig`, `loop`. Returns a `job_id`, the estimated time, and a link to the preview page. |
| `get_motion_job` | Returns status, progress, and when done: output URLs (GLB, BVH, report), the preview page URL, a thumbnail image as MCP image content, and quality warnings in plain language. |
| `retarget_motion` | `motion_id` plus `avatar_url` (GLB or VRM). Returns the animated avatar GLB. |
| `make_loop` | `motion_id` plus an optional window. Returns a looping clip. |
| `list_rigs` and `list_sample_motions` | Bundled characters and a few CC0 sample motions, so an agent can show results right away. |

**The job model:**
- A durable queue with limited concurrency. Default to 1 worker on production; make it configurable.
- Idempotency keys, retries with backoff, and cancellation.
- Results stored with a **time limit (default 24 h)** and then deleted automatically. Input videos are deleted the moment capture finishes.
- These are videos of people, so this is required. Document it in a privacy section.

**Preview page:**
- Static HTML and three.js.
- Shows the source video and the 3D character side by side, synced, with scrubbing and orbit controls, a download button for each output, and the quality report.
- Keyboard accessible, AA contrast, and usable at a phone width of 400 px.

**Protection:**
- An SSRF guard on `video_url`: no private, loopback, link-local, or metadata IPs, checked after DNS resolution, a redirect cap, and a size cap while streaming.
- Rate limits keyed on the MCP session or token, not per IP alone. Agent platforms call from shared IPs, so per-IP limits must be generous.
- A global queue cap, with a clear "busy, retry in N s" answer.
- Optional API keys for higher limits. An open free tier with low limits.
- Structured logs with no video URLs or user content stored past the job's time limit.

**Health and metrics:** `/health`, `/ready`, and Prometheus-style counters for jobs, failures, and time per job.

### 3. The Grok Bot "Animator" bot template

Grok Bot bots are made in the Grok Bot app and shared as public templates. Creating one is an owner action. Write the exact assets for it:
- The name, a one-line description (written for people, not as instructions to the bot), and a category.
- The full bot instructions. The bot:
  1. Asks what move and which character.
  2. Uses Grok Bot's built-in Imagine to film a reference clip with capture-friendly direction (one person, full body, static camera, plain background, 5 to 8 s).
  3. Calls our app.
  4. Reports progress.
  5. Returns the preview link and files.
  6. Offers to make the clip loop or to retarget it to the team's own character.
  7. Explains failures honestly.
- The required app (our MCP URL) and 5 sample conversation starters.
- Check every rule on `grok-bot.directory/about`: no real people's names, no other company's product names as our own, and an honest description.

### 4. Packaging for the other venues

- A Grok Build and Cursor plugin folder (manifests plus a short `game-animation` skill that explains how to bring the BVH or GLB into Unity, Unreal, Godot, and three.js, checked against each engine's current docs), pointing at the remote MCP URL.
- A `listings/` folder with ready-to-paste text and image assets for grok-bot.directory (the app and the bot), grok-build.directory, and the Cursor Marketplace form.

### 5. Deployment, prepared but not run

- A `Dockerfile` for each service, and a compose file.
- A deploy script modeled on `deploy/oracle/*.sh` in `nirholas/three.ws`: release folders, a health-checked swap, automatic rollback, and container CPU and memory caps so three.ws stays fast.
- A Cloudflare tunnel route for a hostname such as `motion.three.ws`.
- A runbook covering deploy, rollback, logs, clearing the queue, and rotating keys.
- Before any deploy, the runbook says to run `sudo docker ps` on the VM and leave the existing three.ws containers (app, multiplayer, usd-export) untouched.

## Phases (push and update the ledger after each)

1. Choose the pose runtime and run the CPU benchmark on 10 or more clips with licenses that allow testing (for example, CC-licensed Wikimedia Commons dance and sport clips, with sources in the ledger). Write down the quality numbers. **This gate decides the defaults.**
2. The capture core: pose, filters, foot lock, the skeleton solve, and GLB and BVH output. Unit tests with known poses.
3. Loop maker and retargeting (bundled rigs and user rigs).
4. Job queue, storage with time limits, SSRF guard, and rate limits.
5. The MCP server: pass the MCP inspector and the grok-bot.directory `inspectMcpServer` check, run locally against our server.
6. The preview page.
7. The bot template, plugin packaging, and listings.
8. Docker, the deploy script, and the runbook. Run the full stack locally in Docker with the CPU limit and test it from start to finish.
9. Tests and audit, docs, and the demo.
10. Independent review and fixes. Then the final report.

## Quality bar (definition of done)

**No shortcuts.** No stubs, TODOs, fake jobs, canned outputs, or tools that "succeed" without doing the work. Every README claim is backed by a command you ran.

**Tests:**
- Unit tests: filters, foot lock, the skeleton solve (known pose in, known rotations out), the loop maker, BVH and GLB writers (re-import and check tracks), the SSRF guard (including DNS rebinding), and rate limits.
- Integration tests: real clips through the whole pipeline.
- End-to-end tests: an MCP client creates a job, polls it, and downloads the outputs. Playwright drives the preview page.
- A load test: 20 jobs queued against 1 worker with the CPU limit, with no crashes and correct "busy" answers.
- A type check, lint, and a GitHub Actions workflow. Actions may be billing-locked on the owner's account, so also run everything locally and paste the results into the ledger.

**Security and privacy audit, written up in `SECURITY-REVIEW.md` and `PRIVACY.md`:**
- A threat model.
- Hostile media files: malformed containers, huge dimensions, very long durations, ffmpeg exploits. Use a pinned ffmpeg and run it with resource limits.
- SSRF, path traversal, and enumeration of the storage URLs (use unguessable IDs and signed URLs).
- Job abuse and resource exhaustion.
- Data retention, which must match the code exactly.
- `npm audit` or `pip-audit` shows zero high or critical issues.
- A license audit of every dependency, model weight, rig, and sample: no GPL in the service, and no NC weights. Check pose model licenses closely, because some are research-only.

**Measurements:** CPU time per second of video, total wait for a 10 s clip with 1 CPU, and quality metrics on the test clips. Use these in the README and listings, stated honestly.

**Review:**
- Run the `code-review` skill at high effort, and the `security-review` skill if available.
- Then start a fresh subagent with none of your context. Give it this spec and the repo, and ask it to find bugs and gaps between the spec and the build.
- Fix every verified finding, and record the findings and their fixes in the ledger.

**Demo:** a 45 to 60 s MP4 from the real local stack. A clip goes in, the job runs, the preview page shows the video and the character dancing in sync, the loop is made, and the motion is retargeted to a second character. Also produce 4 PNG screenshots of at least 1000 px for the listings.

## Final report (your last message)

1. What was built, with the private repo URL and the final commit.
2. Evidence: test counts and the commands to reproduce them, the benchmark and quality tables, and the results of the inspector and the `inspectMcpServer` check.
3. Known limits: occlusion, fast spins, multiple people, finger quality, and CPU wait times.
4. The review findings and how each was fixed.
5. **Owner actions**: write this section only after everything above is complete. Number each item and give the exact command or text. Expected items:
   - Approve and run the deploy to the Oracle VM (the exact `systemd-run` command), or provide a separate host.
   - Create the Cloudflare tunnel route and hostname.
   - Make the repo public.
   - Submit the app to grok-bot.directory (sign in with X, GitHub, or Google; paste the MCP URL).
   - Create the Animator bot in Grok Bot from the prepared text, share it as a public template, and submit it.
   - Submit to grok-build.directory and the Cursor Marketplace.
   - Optional: record a real demo from inside Grok Bot once the app is live.

If you have a persistent memory system, save one project memory with the repo, its state, and the open owner actions.
