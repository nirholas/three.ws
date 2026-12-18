# 019 studio Grok: Exact lip sync from Grok text to speech timestamps

**How to run:** paste this whole file into a fresh Claude Code chat opened at the root of `nirholas/three.ws` (or say "run prompts/incomplete/019-studio-grok-exact-lip-sync.md"). It is self-contained, depends on no other order, and is safe to run alone, in any order, and in parallel with every other order.

**Priority:** P1 (Now) · **Area:** voice, avatars, Grok · **Size:** S · **Dev port:** 5019 · **Written:** 2026-12-18 · **Source:** `docs/3d-studio-roadmap.md`, section "Grok build queue (2026-12-18)", item "Exact lip sync: Grok text to speech with per-character timestamps drives avatar visemes (Small)"; `docs/grok-sdk.md` row "Text to speech with speech tags and per-character timestamps" ("Not used. The timestamps could drive avatar visemes exactly").

The goal: when an avatar speaks with a Grok voice, its mouth follows the exact time each character is spoken, taken from xAI's per-character timestamps, instead of guessing from loudness or from an estimated reading speed. Every surface that already makes an avatar speak from text can pick this lane; without a Grok key the same surfaces keep working on today's lanes and say which lane is speaking.

## Operating clause (binding)

- Read `CLAUDE.md` (and `AGENTS.md` if present) at the repo root first. It overrides this file where they disagree, except the push rule below, which is the owner's direct instruction.
- Finish 100% in this session. Never end with a question, an option list, a plan you did not execute, or "next steps" an agent could have done. Make the judgment call and note it in one line in the report.
- One task. Stay inside it. Bugs outside scope go in the report under "Found, not fixed".
- **Commit and push to `main` after every verified piece** (owner instruction 2026-12-18; the workspace can be wiped at any moment). `git pull --rebase` first, then `git push threews main` (in a fresh clone the remote is `origin`, same URL `https://github.com/nirholas/three.ws`; no other remote). Never force-push, never open a PR or a branch. Work that does not build yet: push a snapshot to the hidden ref `git push threews HEAD:refs/wip/studio-019` (not a branch) and delete it (`git push threews :refs/wip/studio-019`) once the work is on `main`. This order is the owner's approval to push; it is NOT approval to deploy, publish or post.
- Commit identity: `nirholas <22895867+nirholas@users.noreply.github.com>` only. Check `git config user.email` before the first commit; never commit as `nich` or any other email.
- Stage explicit paths only (never `git add -A` / `git add .`); concurrent agents share this worktree, so commit your own finished work promptly. Never `git stash`, reset or revert files you did not change. Re-read a file right before editing it. Commit messages describe the diff: `type(scope): what changed and why`.
- Real implementations only: no mocks or fake data in product code, no placeholders, no TODO comments, no stubs, no commented-out code, no fake loading. Bug fixes are test-first.
- Never write the em-dash or en-dash characters anywhere (code, docs, UI, commits).
- Stop-and-ask gates (do everything else around them, batch every ask into ONE message at the end): production deploys, publishing packages/extensions/listings, posting to X or any outside channel, opening PRs or issues on repos the owner does not own, spending or moving real funds, signing mainnet transactions, paying an x402 endpoint, creating accounts, destroying data that cannot be regenerated. Testnets, forks and local validators are fine.
- Secrets never go into git. Keys live in mode-600 files under `~/.config/<project>/`.
- Disk: `/home` is usually full on this machine. Work in a worktree or a `--filter=blob:none` clone under `/tmp`, pass `--cache /tmp/npm-cache` to npm, and push often because `/tmp` is wiped on restart.
- Don't onboard a new paid third-party API without the owner's yes. Prefer owning the stack.
- Public copy and policy promise only what the law requires and what the product really does. Every nirholas website honors Global Privacy Control.
- Never call Coinbase or xAI a "partner" (one engineer at each, a program membership).
- The xAI key is held on purpose: build Grok features key-ready, prove them without a key using the no-key rules in `prompts/finish/_context/grok-startups-00-CONTEXT.md`, and never list the key as a blocker or owner action. Do not look for or install one.
- Forge protected lanes: measure first per `docs/ops/forge-protected-lanes.md`; never change a working lane (`trellis_selfhost` by name); a bug inside one needs a failing test and the owner's yes before the fix is committed.
- Production runs on the Oracle server `three-ws-amd` (deploy only via `deploy/oracle/up.sh` per `docs/ops/oracle-production.md`, owner-gated). Nothing you push is live until the owner deploys: say so in the report. `curl -s https://three.ws/api/version` shows what is live.
- `npm run db:migrate` APPLIES migrations immediately: never run it against production. Prove a migration on an isolated database (`scripts/lib/isolated-db.mjs`).
- No GitHub Actions. Any commit referencing a crypto project other than $THREE is a stop-and-ask.
- Load `.claude/skills/engineering-standards/SKILL.md` before building and `.claude/skills/changelog-and-docs/SKILL.md` before claiming done (`data/changelog.json` + docs).
- Start a dev server only on this order's port: `npx vite --port 5019 --strictPort` (never 3000, never another order's port).
- When every definition-of-done line is verified, `git mv` this order to `prompts/archive/` in its own closing commit and push. If only an owner step remains, leave it here and add a dated `**Status (YYYY-MM-DD):**` line under the title naming that step.
- Append a dated entry to `prompts/finish/_context/studio-PROGRESS.md` when you stop, finished or not: order 019, what shipped (commit hashes), what you measured, what is left. Re-read the log right before appending; never edit an earlier entry.

## Step 0: re-derive the current state

```bash
git pull --rebase
df -h /home /tmp
git log --oneline -8
grep -n "019" prompts/finish/_context/studio-PROGRESS.md | tail -5   # did an earlier run of this order log anything?
curl -s https://three.ws/api/version
```

```bash
git log --oneline -10 -- src/voice/ api/tts/ api/_lib/tts-* api/_lib/voice-providers.js api/_lib/chat-models.js
ls api/_lib/xai-tts.js api/tts/grok.js src/voice/timed-visemes.js 2>&1       # built already?
grep -n "tts\|TTS" api/_lib/chat-models.js | head
grep -rn "with_timestamps\|graph_times\|audio_timestamps" api/ src/ docs/ | head
grep -rln "/api/tts/speak" src/ public/ | head -20       # every surface that speaks from text today
grep -n "^export" src/voice/viseme-fallback.js src/embodiment/text-visemes.js src/voice/lipsync-driver.js
npx vitest run tests/stream-speech-player-lipsync-offset.test.js tests/lipsync-driver.test.js tests/lipsync-text-lane.test.js tests/embodiment-text-visemes.test.js tests/xai-image.test.js
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://api.x.ai/v1/tts -H 'content-type: application/json' -d '{"text":"hi","language":"en"}'
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://api.grok.com/v1/tts -H 'content-type: application/json' -d '{"text":"hi","language":"en"}'
```

The two curl lines tell you which API host answers today (both should give the documented 401 with no key). xAI's docs moved examples to `api.grok.com` while `XAI_API_BASE` in `api/_lib/chat-models.js` is `https://api.x.ai/v1`; use the host the rest of the repo uses unless it stops answering, and note the finding in the doc.

## What is known (re-verify)

- **xAI text to speech** (docs: `https://docs.grok.com/developers/model-capabilities/audio/text-to-speech.md`, read 2026-12-18; also `docs.x.ai`): `POST /v1/tts` with `{ text (max 60,000 chars), voice_id (default "eve", case-insensitive), language (required, BCP-47 or "auto"), output_format { codec, sample_rate, bit_rate } (default MP3 24 kHz 128 kbps), speed 0.7 to 1.5, text_normalization, with_timestamps }`. With `with_timestamps: true` the response is JSON: `{ audio: <base64>, audio_timestamps: { graph_chars: [..], graph_times: [[start, end], ..] }, duration }`. Voices: `GET /v1/tts/voices` (already `GROK_VOICE_VOICES_URL` in `api/_lib/chat-models.js`). The SDK call is `client.voice.speak({ with_timestamps })`. The cookbook "Article to Read-Along" uses the same timestamps. Copy the documented example response into the test fixture with its source URL.
- **Speech tags**: `docs/grok-sdk.md` warns that model-written text can contain invented tags that get read aloud; run `stripInvalidSpeechTags()` (the SDK helper) or an equivalent allowlist before synthesis.
- **Repo**: model and endpoint ids live only in `api/_lib/chat-models.js` (`tests/grok-model-literals.test.js` fails on an id typed elsewhere); media prices in `XAI_MEDIA_MODELS` there, metered through `api/_lib/xai-pricing.js` and `recordXaiUsage` in `api/_lib/xai-usage.js` (lane `voice`). The error and no-key pattern to copy is `api/_lib/xai-image.js` (`XaiImageError` with `kind` `no_key`, `auth`, and so on). Key read through `api/_lib/env.js` (`GROK_API_KEY`, falling back to `XAI_API_KEY`).
- **Lip sync today**: `src/voice/stream-speech-player.js` (`StreamSpeechPlayer`, `SegmentClock`: A2F frames on the turn clock, analyser amplitude fallback via `computeShape` from `src/voice/lipsync-driver.js`); `src/voice/viseme-fallback.js` (`textToVisemes`, `sampleVisemes`, `timeAtChar`, `speakWithVisemes`: letter classes to `{ open, wide, round }` mouth shapes on an estimated clock re-anchored at word boundaries); `src/embodiment/text-visemes.js` (`TextVisemeEnvelope`); mouth target `src/voice/avatar-morph-target.js`. `POST /api/tts/speak` (`api/tts/speak.js`) returns audio only (NVIDIA Magpie first, OpenAI backstop). Voice providers: `api/_lib/voice-providers.js` (no Grok provider yet). Demo: `/demos/lipsync-tts` (`public/demos/lipsync-tts.html`, wawa-lipsync analyser).
- `api/_lib/xai-tts.js`, `api/tts/grok.js` and `src/voice/timed-visemes.js` do not exist yet (checked 2026-12-18).

## Tasks

1. **Ids** in `api/_lib/chat-models.js` (hot file, edit last in its own small commit): `XAI_TTS_URL`, a TTS entry in `XAI_MEDIA_MODELS` with the documented unit and price (read the pricing page; if the price is not published, write the source you checked and leave the price out of any user-facing copy).
2. **Server client** `api/_lib/xai-tts.js`: `synthesizeXaiSpeech({ text, voiceId, language, speed, withTimestamps, timeoutMs, track })` returns `{ bytes, mime, chars, times, duration, model, costUsd, latencyMs }`; throws `XaiTtsError` with `kind` `no_key` (no request made), `auth`, `bad_request`, `rate_limited`, `upstream`, `timeout`, matching the image module. Strips invalid speech tags first. Records usage on the platform key only.
3. **Route** `POST /api/tts/grok` (`api/tts/grok.js`, registered like the other `api/tts/*` handlers in `vercel.json` routes if they are listed there): body `{ text, voice?, language?, speed? }`, validated with zod, rate-limited with the TTS limits, returns JSON `{ audio_b64, mime, timing: { chars, times }, duration, lane: "grok" }`. With no key it answers `503 { error: "grok_tts_unavailable", fallback: "/api/tts/speak" }`, never fake audio. Add Grok as a provider row in `api/_lib/voice-providers.js` (availability false without a key) so `/api/tts/voices` and the voice pickers list it honestly.
4. **Client timeline** `src/voice/timed-visemes.js`: `visemesFromTimestamps(chars, times)` builds the same timeline shape `sampleVisemes` in `viseme-fallback.js` reads (reuse its letter classes by exporting them; do not fork the table), merges runs, inserts rests in gaps over 80 ms, and handles multi-byte characters and whitespace. `playTimedSpeech({ ctx, audioBytes, mime, timeline, mouth })` decodes the audio, schedules it on the `AudioContext` clock, and drives the mouth from `ctx.currentTime` minus the measured output latency (reuse the latency handling in `StreamSpeechPlayer`), so drift is zero by construction.
5. **Wire it in**: in `/demos/lipsync-tts`, add "Grok (exact timing)" to the voice picker; when chosen, call `/api/tts/grok` and play with `playTimedSpeech`; on 503 fall back to the current path and show one line saying the Grok voice is not available here and which lane is speaking. Then find the `<agent-3d>` text-speech path (Step 0 grep for `/api/tts/speak` under `src/`) and add the same lane behind a `voice-provider="grok"` value, documented in `docs/web-component.md`. Existing providers behave exactly as before.
6. **Tests**:
   - `tests/xai-tts.test.js`: request body and headers, the documented timestamp response parsed into `{ chars, times, duration }`, every error kind, no request when no key, speech-tag stripping. Fixture `tests/fixtures/xai/tts-with-timestamps.json` copied from the docs example with the source URL and date.
   - `tests/timed-visemes.test.js`: the timeline for "Hello world." from the documented timings (mouth closed on m/b/p, round on o/u, rest in gaps), monotonic times, sampling at known instants, and a 60 s text stays under a frame budget.
   - `tests/tts-grok-route.test.js`: 503 shape without a key, validation errors, and the provider row reporting unavailable.
   - Browser: on `npx vite --port 5019 --strictPort`, open `/demos/lipsync-tts`, choose the Grok voice, confirm the honest fallback line appears with no key and the avatar still speaks; save a screenshot.
   - Live no-key proof: one call through `synthesizeXaiSpeech` with a dummy bearer reaches xAI and gets the documented 401. Write that exact command into the doc.
7. **Docs**: `docs/voice-grok.md` gains a "Text to speech with exact lip sync" section (flow, endpoint, fallback, live-proof command, which host answered in Step 0); `docs/grok-sdk.md` row for text to speech changes from "Not used" to the new paths; `src/voice/README.md` lists `timed-visemes.js`; the Grok queue line in `docs/3d-studio-roadmap.md` is ticked; `data/changelog.json` entry.

Commit after each of: tasks 1 and 2 with `tests/xai-tts.test.js`, task 3 with its test, task 4 with its test, task 5, task 7.

## Definition of done

- [ ] `npx vitest run tests/xai-tts.test.js tests/timed-visemes.test.js tests/tts-grok-route.test.js tests/grok-model-literals.test.js tests/stream-speech-player-lipsync-offset.test.js tests/lipsync-driver.test.js` passes.
- [ ] `POST /api/tts/grok` on the local server answers the documented 503 shape with no key.
- [ ] The live no-key command returns xAI's 401 and is written in `docs/voice-grok.md`.
- [ ] `/demos/lipsync-tts` lists "Grok (exact timing)" and falls back honestly (screenshot saved).
- [ ] No Grok id or xAI URL is typed outside `api/_lib/chat-models.js` (`tests/grok-model-literals.test.js` green).
- [ ] The Grok queue line "Exact lip sync" in `docs/3d-studio-roadmap.md` is ticked with the commit hash.
- [ ] `npm test` passes (any red outside your files is listed under "Found, not fixed").
- [ ] `npm run check:rules -- --paths <files you touched>` is clean.
- [ ] `data/changelog.json` has an entry for the user-visible change, `npm run build:pages` output is committed, the docs named in Tasks are updated, and `npm run audit:docs` passes.
- [ ] `grep -rnP '[\x{2013}\x{2014}]' <files you touched>` prints nothing.
- [ ] `git status --short` lists none of your files, and `git log origin/main --oneline -5` shows your commits.
- [ ] A dated entry for order 019 is appended to `prompts/finish/_context/studio-PROGRESS.md`.
- [ ] This file is `git mv`'d to `prompts/archive/` in its own pushed commit (or carries a dated Status line naming the only owner step left).

## Never blocked

| Blocker | Answer |
|---|---|
| No xAI key | Intended. Documented response shapes in tests, the 401 live proof, and the honest fallback in the UI. Never raise the key in the report. |
| The docs page answers 403 to curl | Fetch the `.md` form from `docs.grok.com` or `docs.x.ai`, or run `npm run sync:xai-docs` and read `docs/vendor/xai-docs/`. |
| `api.x.ai` and `api.grok.com` disagree | Use whichever answers the documented 401; keep the URL in one constant in `chat-models.js` and note it in the doc. |
| Timestamps are missing in a response | Fall back to `textToVisemes` on the measured audio duration for that clip and record `timing: "estimated"` in the response; never invent exact timings. |
| Bluetooth or high output latency in the browser | Use `ctx.outputLatency` the way `StreamSpeechPlayer` does; the test pins the offset math. |
| `/home` is full | `git worktree add /tmp/studio-019 main` (or a `--filter=blob:none` clone under `/tmp`), `npm ci --cache /tmp/npm-cache`, keep build output in `/tmp`, push often. |
| Push rejected | `git pull --rebase`, rerun your tests, push again. Never force. |
| Another session edits the same file | Re-read right before editing, make small anchored edits, commit by explicit path, rebase. Edit hot files (`data/changelog.json`, `data/pages.json`, `STRUCTURE.md`, `vite.config.js`, `vercel.json`, `api/_lib/chat-models.js`) last. |
| WebGL in headless Chromium | Playwright Chromium with `--use-gl=swiftshader --enable-unsafe-swiftshader`; SwiftShader plus canvas readback works in this workspace. |
| Port 5019 is busy | It is this order's port. If a process from an earlier run of this order holds it, stop that process by its PID; never take port 3000 or another order's port. |
| A deploy is needed to see it live | Owner step. Name `deploy/oracle/up.sh` per `docs/ops/oracle-production.md` in the one owner message. |
| An account, listing or human-only step | Build everything around it, write the exact click path into the doc, list it once in the owner message. |
| `npm test` is red in files you did not touch | One line under "Found, not fixed", then keep going. |

## Report

Your final message contains, in this order:

1. Step 0 output, summarized: what already existed on `main`, what you skipped because of it.
2. Commits pushed (`git log origin/main --oneline` for yours), one line each.
3. Test output: the exact commands and their pass counts, plus the browser check and its screenshot path.
4. What is live versus only on `main` (nothing is live until the owner deploys).
5. Owner steps, batched in one list (deploy, publish, anything only a human can do). Never the xAI key.
6. "Found, not fixed": bugs outside this order's scope, one line each with the file path.
7. For a partial run: the slice that shipped and the exact remaining list (the same list goes in the progress log).
