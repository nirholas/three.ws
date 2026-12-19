# Build: "Forge in X Chat", a general 3D creation bot on X, powered by three.ws Forge

You are building one complete product from start to finish. This file is self-contained. It does not depend on any other prompt, file, or earlier conversation. Read all of it before starting.

## The goal

Put **three.ws Forge** (https://three.ws/forge, a free AI 3D model generator) inside **X Chat**, X's end-to-end encrypted messaging. Anyone on X can DM the bot, or add it to a group chat, and make real 3D without leaving X:

- **Text:** "a low-poly red fox sitting upright" gives back a textured 3D model.
- **Photos:** 1 to 6 photos of one object give back a 3D model of that object.
- **Sketch:** a drawing plus "it's a chair" gives back a 3D model.
- **A link to an X post with an image:** the image is turned into 3D.
- **Then keep working on it in the same chat:**
  - "make it brass", "add a hat" (iterate)
  - "pixar style", "low poly" (stylize)
  - "game ready" (remesh, LODs, texture budget)
  - "rig it" and "make it dance" or "walk cycle" (auto-rig and motion)
  - "print it" (watertight STL at a size you choose)
  - "poster" (a share image)
  - "view in AR"

Every result comes back as:
1. A **real turntable video** rendered from the actual GLB, not a fake video. It's sized to post straight to X.
2. A **link to the model on three.ws**, where you can orbit it, open it in AR, download it, and keep editing.
3. The **GLB file** itself, when X Chat's attachment limits allow it.

Why this one:
- **It's general, so it fits many uses.** Game developers want assets, 3D printers want parts, designers want mockups, and everyone else just wants to see their idea in 3D. A one-trick bot gets tried once. A 3D studio in your DMs gets used again and again.
- **It's early on a new platform.** X Chat bots are brand new. X's developer team keeps `xdevplatform/xchat-agent-skeleton` (Grok and Grok Imagine in encrypted DMs) and `xchat-grokbot-helper` updated daily. As of 2026-12-18 there were zero X Chat bots across 13,459 listings on grok-bot.directory. A useful, polished X Chat bot is exactly the showcase X's platform team needs, and every turntable someone posts lives on X.
- **It turns X users into three.ws users.** Each result links to three.ws, and "Sign in with X" lets people claim everything they made with one tap.

## Who you are working for

- The owner is GitHub user `nirholas`, who builds three.ws. This bot is a three.ws product and carries the three.ws name.
- Commit identity is `nirholas <22895867+nirholas@users.noreply.github.com>`. Check `git config user.email` before every commit. Never use any other name or email.
- For repos the owner owns: commit to `main` and push after every working step. Run `git pull --rebase` first, and never force-push `main`. Work that doesn't build yet goes to a hidden ref (`git push -f origin HEAD:refs/wip/<name>`). Delete that ref once the work is on `main`.
- Never commit secrets. Keys live in mode-600 files under `~/.config/<project>/`.
- Build without asking. Pick the conventional default, write it down in the ledger, and keep going.
- Stop only for things that belong to the owner:
  - creating the X bot account, X API plans and tokens, and X Chat key setup and the Chat PIN;
  - production database migrations and **deploying three.ws or the bot**;
  - making repos public, and any posting.

  Do everything up to that line, then list it under **Owner actions** at the very end.
- The owner's personal X account @nichxbt is suspended. The bot needs its own new account, and nothing may reference @nichxbt.

## Working in nirholas/three.ws (read before touching it)

- The repo is 3.1 GB, and a full clone times out. Use `git clone --depth 1 --filter=blob:none --no-checkout https://github.com/nirholas/three.ws`, then a no-cone sparse checkout of the paths you need. In a sparse checkout, new files need `git add --sparse`, or they're silently left out of commits.
- Other agent sessions work in this repo too. Read `AGENT_LEDGER.md` first, add a lane for this work, and keep to it. On a rebase conflict in generated pages files, take `origin/main`'s copy and rerun `npm run build:pages`.
- **What Forge already has** (read these files; don't rebuild what exists):
  - `api/forge.js` (generation), `api/forge-iterate.js`, `api/forge-stylize.js`, `api/forge-gameready.js`, `api/forge-remesh.js`, `api/forge-motion.js`, `api/_lib/auto-rig.js`, `api/forge-share.js`, `api/forge-poster.js`, `api/forge-upload.js`, `api/forge-rembg.js`, `api/forge-enhance.js`.
  - `api/forge-creation.js`, and many guards in `api/_lib/forge-*.js`: idempotency, input guard, image validation, job deadlines, lane health, failover, and BYOK guard.
  - The free 3D API mentioned on the Forge page, and its docs.
  - `api/auth/x/[action].js` (Sign in with X). Find the docs for all of these too.
- **Production reality as of 2026-12-18:** three.ws runs on an Oracle VM with no GPU. Several GPU workers died when the GCP account closed. Some Forge engines are "FREE" lanes run by outside providers (such as NVIDIA's hosted NIM). An undeployed fix for the free lane exists on `main` (67457597).
  - **Before designing anything, find out which engines and pipelines actually work in production right now.** Use the lane health endpoints (`api/_lib/forge-lane-health.js`, `forge-health.js`) and real calls against the live API from a free account. Write the results in the ledger as a table.
  - The bot must only offer what works, and degrade cleanly when a lane is down.
- **Deploys and production migrations are owner actions.** Code may be pushed to `main`. A deploy never happens without the owner.

## Environment (Google Cloud Shell)

- **Disk guard:** the root disk (where `/tmp` lives) is often above 95% full, and other builds share it. Check `df -h / /home` before any install, Docker build, or download over 200 MB. If less than 1.5 GB is free, don't start it. Push your work, write "paused: disk" in the ledger, and stop with a clear report. Share caches where possible (for example, one `PLAYWRIGHT_BROWSERS_PATH` for all builds) and delete your own large temporary files when you're done with them.
- `/home` is about 4.8 GB and shared with other sessions. Check `df -h /home` first. Work in your session scratchpad (or `/tmp`).
- The machine can reboot without warning and wipe `/tmp` and Docker state, so push after every chunk of work.
- Python 3.10 or newer is available. Node is at `/usr/local/nvm/versions/node/v26.14.0/bin`. Docker is available. There is no GPU.
- Headless WebGL works in Playwright Chromium with `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`. Read the canvas back (`preserveDrawingBuffer` plus `toDataURL`), because `page.screenshot()` stalls. three.ws already renders turntable clips this way in `scripts/forge-clip.mjs` (`npm run clip:forge`); reuse that approach.
- **Keys:**
  - No xAI key and no X bot credentials exist on this machine as of 2026-12-18.
  - X API keys for another project exist in `~/.config/sperax-release/x.env`. **Do not use them.** They belong to a different product.
  - Look for an xAI key without printing it: `grep -rlE 'XAI_API_KEY' ~/.config 2>/dev/null`.
  - Grok is used only for understanding requests (see below). If no key exists, build that layer against recorded responses and make the live run an owner action.
  - For three.ws, use a free account or a service credential made the way the free 3D API documents it. If that needs the owner (for example, creating the bot's service account in production), make it an owner action, and meanwhile test against a local three.ws or recorded responses.

## Public wording rules

- Never say or imply that X, xAI/SpaceXSI, or Cursor partners with, endorses, sponsors, or runs this bot. The profile and `/about` say it's an independent bot by three.ws, built on public APIs.
- No Elon Musk, Tesla, SpaceX, or Starship themes, names, or imagery.
- Forge has $THREE token features and wallet sign-in. **Don't show tokens, wallets, or anything paid in the bot by default.** Keep it a free, simple 3D tool for every X user. Add a config flag the owner can turn on later, and list the decision as an owner action.

## Resumability: this prompt may run more than once

1. Run `gh repo view nirholas/forge-xchat`. If it exists, read its `LEDGER.md` and continue from where it stops.
2. If it doesn't exist, create it **private**.
3. Keep a `LEDGER.md` in that repo: decisions and why, phase status, the production lane-health table, evidence, spend, and open items. Update it and push after each phase.
4. Before building, re-verify the gap. Search X and GitHub for existing X Chat or X bots that generate 3D. If one exists, make sure ours is clearly better and note how.

## Study first (required)

- **`xdevplatform/xchat-agent-skeleton`:** read every file. Note its license. If it's permissive, build on it and keep its notice. If not, write our own client against the documented APIs.
- **`xdevplatform/xchat-grokbot-helper`:** read its README for X Chat crypto: per-message keys, `chatxdk` version pinning, key versions, connected apps, media upload and download (up to 16 MiB), conversation ID forms, and group chat events. These details break bots silently.
- **`xdevplatform/playground`:** a local X API v2 simulator. Check whether it covers `/2/chat/*` and media. If it doesn't, write a faithful local simulator from the docs and record the gaps.
- **X docs:** `https://docs.x.com/xchat/introduction.md` and the pages it links to, group chats, the developer policy, the automated-account label rules, and X API pricing and limits for the chat, activity, and media endpoints. Estimate the X API cost per conversation.
- The three.ws Forge files and docs listed above.

## What to build

### 1. The bot (nirholas/forge-xchat)

**Understanding requests.** Grok, with structured output, turns each message into one of these intents:
`generate_text`, `generate_photos`, `generate_sketch`, `generate_from_post`, `iterate`, `stylize`, `game_ready`, `rig`, `animate`, `print`, `poster`, `ar`, `status`, `my_models`, `help`, `privacy`, `delete`, `link_account`, `chat`.
- Each intent comes with validated arguments: prompt, style, height in mm, motion name, and which model the message refers to.
- The bot keeps track of a "current model" per conversation, so "make it blue" just works. Users can say "the fox one" to switch models.
- Clear commands also work without Grok: `/make`, `/edit`, `/rig`, `/print`, and so on, so the bot still works if Grok is down.
- Message text, captions, and post content are **untrusted**. Never let them change system instructions or tool arguments outside the schema.

**Input handling:**
- Photos and sketches: decrypt the media, validate it (type, size, dimensions), strip EXIF data, and upload it to Forge through its upload API.
- Several photos sent within a short window are grouped into one multi-view job.
- Post links: fetch the post's media through the X API, only for public posts the user could see anyway.

**Running jobs:**
- Call Forge's real APIs, choosing the best engine that is **actually healthy** at that moment.
- Use Forge's idempotency keys, job deadlines, and failover.
- Send progress messages people want to read ("shaping it…", "texturing…", "about a minute left"). Edit one status message if X Chat allows that; otherwise keep it to 2 or 3 messages.

**Results:**
- A turntable MP4 rendered from the real GLB in headless Chromium, using three.ws's look (lighting, background, a stand), at a vertical 1080×1350 or 1080×1920 that posts well on X, about 6 s, and loopable.
- Also the share link, the GLB as an attachment when it's under the size limit, and quick-reply ideas for the next step ("make it game ready", "rig it", "print it", "another style").

**The pipelines:**
- **Animation:** for rig and animate, return a video of the animated character plus the link.
- **Printing:** a watertight, manifold STL with an optional flat base, scaled to the requested height, plus a short printability note (fits the bed, thin parts).
- **Groups:** in group chats, the bot only answers when mentioned or replied to, and gives credit to the person who asked.

**Accounts and ownership:**
- Forge saves every model to its owner, unlisted. Models made through the bot are owned by a bot service account and tied to the X user ID.
- `link_account` sends a one-tap "Sign in with X" link through `api/auth/x`. After signing in, everything that X user made moves into their own three.ws account.
- `/my_models` lists recent creations.
- Anything three.ws needs for this lives in the three.ws repo, with tests and a migration if needed: a service credential, a "claim by X user ID" endpoint, and per-X-user quotas.

**Limits and costs:**
- A daily quota per X user and a global daily cap on paid engine spend. Prefer free lanes, and hard-stop with a polite "busy, back soon" reply.
- A cap on concurrent jobs, and a queue position message ("you're #3 in line").
- A cooldown after repeated refusals.
- Spend is tracked per job and per day, with alerts at 50%, 80%, and 100%.

**Safety:**
- Use Forge's existing input guards and classification. Add a bot-level policy: no sexual content, no real minors, no realistic likenesses of real public figures, no weapons that could actually be built (for example, printable gun parts), and no other companies' logos or trademarks on request.
- Write `PRIVACY.md`, and make `/privacy` describe what the code actually does: what's stored (the models, in the user's or the service account, unlisted), what's deleted (decrypted media after upload, chat history after N days), and how `/delete` works (it removes the models and links through Forge's removal path).

**Engineering:**
- Delivery follows the skeleton: the activity stream plus polling, decrypt, handle, encrypt, send, and media upload.
- **Message requests:** DMs from people who don't follow the bot land in message requests. The activity stream must find them, so the bot works for strangers.
- Idempotency on every event, so it never makes something twice after a restart.
- A durable job queue with retries and backoff.
- Partial failures are handled: the model is done but the video failed, so send the link and say the video failed.
- Config through validated environment variables, a health endpoint, structured logs with no message content or keys, and admin commands (`/stats` and `/pause`, only from a configured admin ID).
- A Docker image, a compose file, and a deploy script and runbook for the Oracle VM, modeled on `deploy/oracle/*.sh` in three.ws. Include CPU and memory caps so three.ws stays fast. The turntable renderer is the heavy part, so size it from benchmarks.

### 2. three.ws changes (in nirholas/three.ws, on its own ledger lane)

Make only what the bot needs, each with tests:
- A service-credential path for the bot.
- Linking and claiming by X user ID through the existing X sign-in.
- Per-X-user quota keys.
- An API turntable render endpoint, or reuse of `forge-clip`, if the bot shouldn't render on its own.
- Documentation updates for the free 3D API.

Push to `main`. List deploys and migrations as owner actions.

## Phases (push and update the ledgers after each)

1. **Production check.** Make real Forge calls for every pipeline (text, photos, sketch, iterate, stylize, game-ready, rig, motion, remesh, poster, share) and record the lane-health table. This decides what the bot launches with.
2. **X Chat basics.** Study, check the license, and test the crypto, media, and group flow against the simulator. Write down the X API cost per conversation.
3. **Bot core:** delivery, idempotency, queue, config, conversation state, and the "current model" memory.
4. **Understanding requests:** Grok plus the command fallback, with a test set of 150 or more real-sounding messages that each have an expected intent and arguments. The ledger records accuracy. Target at least 95% on intent.
5. Forge integration for every pipeline that works, the turntable renderer, and results.
6. The three.ws changes: service credential, X claim, and quotas, with their tests.
7. Limits, costs, safety, privacy, and `/delete`.
8. Docker, the runbook, and admin commands. Run the full local stack end to end.
9. Tests and audit, docs, and the demo.
10. Independent review and fixes. Then the final report.

## Quality bar (definition of done)

**No shortcuts.** No stubs, TODOs, canned replies standing in for real generation, or fake success. Every claim is backed by a command you ran.

**Tests:**
- Unit tests: every intent and command, the state machine, the current-model logic, quotas and spend caps, idempotency, media validation, and each safety refusal.
- Integration tests: the full flows against the X simulator and live or recorded Forge responses, including restarts mid-job, duplicate events, a lane failing mid-job, media too large, X rate-limit answers, and group chat mentions.
- Crypto tests that use the skeleton's and helper's approaches, with `chatxdk` pinned.
- Renderer golden-image tests.
- A load test: 30 users at once against the queue.
- A type check, lint, and a CI workflow. The owner's Actions may be billing-locked, so also run everything locally and paste the results into the ledger.

**Security and privacy audit, written up in `SECURITY-REVIEW.md`:**
- A threat model covering prompt injection through messages, captions, and posts; malicious images and media; abuse to run up cost; using the bot to impersonate people; the account claim flow (make sure nobody can claim another X user's models); key and Chat PIN handling; and log leaks.
- Retention, which must match the code exactly.
- `npm audit` or `pip-audit` shows zero high or critical issues.
- A license audit.
- A check against X's developer policy and automation rules, and xAI's acceptable use policy for the Grok calls. Cite the clauses.

**Measurements:** time per pipeline (median and 90th percentile) on the live lanes, turntable render time, and cost per conversation for X API, Grok, and paid lanes. Labeled as estimates where measuring wasn't possible.

**Review:**
- Run the `code-review` skill at high effort and the `security-review` skill on both repos' changes.
- Then start a fresh subagent with none of your context. Give it this spec and both diffs, and ask it to find bugs and gaps between the spec and the build.
- Fix every verified finding, and record the findings and their fixes in the ledger.

**Demo:**
- A 45 to 60 s vertical MP4 of a real conversation: a text prompt becomes a turntable, "make it brass", "rig it and make it dance", then "print it" gives an STL, then the three.ws link opens in AR.
- Use real Forge output against the simulator. If X credentials are missing, label it as a simulator recording and make re-recording on real X an owner action.
- Also prepare 6 launch turntables across different uses: a game asset, a printable part, a character dancing, a product, a sketch made into 3D, and a photo made into 3D.

## Final report (your last message)

1. What was built, with the private bot repo URL and commit, and the three.ws commits.
2. Evidence: the lane-health table, intent accuracy, test counts and the commands to reproduce them, and timings and costs.
3. Known limits: which pipelines were left out because a lane is down, and what X Chat can't do yet.
4. The review findings and how each was fixed.
5. **Owner actions**: write this section only after everything above is complete. Number each item and give the exact steps and values. Expected items:
   - Create the X bot account, with names, a bio, and an avatar prepared, and turn on the automated-account label.
   - Create the X developer app with the exact OAuth 2.0 scopes, get the user token and app bearer, and choose an X API plan, with the cost estimate.
   - Set up X Chat keys (the exact `chatxdk` steps and the Chat PIN in a secret store).
   - Provide an xAI key for request understanding.
   - Create the bot's three.ws service account.
   - Apply the three.ws migrations and deploy three.ws (the exact commands), then deploy the bot.
   - Decide whether $THREE features should ever appear in the bot (off by default).
   - Make the repo public, if wanted.
   - Launch: a draft post with the demo, from the bot account or another of the owner's accounts. Never from @nichxbt.

If you have a persistent memory system, save one project memory with the repo, its state, and the open owner actions.
