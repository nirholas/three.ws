# Digital human booth runbook

How to run the browser digital human (`/audio2face`) as an unattended booth
kiosk, how to rehearse every failure before the doors open, how the hourly
monitor tells you it broke, and how to record the 15-second clip for posts.

The page is [public/demos/audio2face.html](../public/demos/audio2face.html) on
[src/voice/digital-human-page.js](../src/voice/digital-human-page.js); one turn
is [src/voice/digital-human-pipeline.js](../src/voice/digital-human-pipeline.js)
(the same code the monitor and the latency bench run).

## What a turn does

1. **Ears:** the visitor holds the button and speaks. The browser gates
   silence and noise ([src/voice/utterance-gate.js](../src/voice/utterance-gate.js))
   and sends one 16 kHz WAV to `/api/asr` (NVIDIA Riva ASR). If ASR fails the
   page falls back to the browser's own speech recognition, or asks the
   visitor to type.
2. **Brain:** `/api/chat` streams the reply. The demo pins
   **Nemotron 3.5 Lightning** (`DIGITAL_HUMAN_LLM` in the pipeline) because it
   reaches its first token fastest; if the pinned model fails before its
   first token, the default model chain answers instead, in the same turn.
3. **Voice:** each sentence goes to `/api/a2f` (Magpie TTS) the moment it is
   complete, while the model is still writing the next one. Lanes run in
   order: `stream` (Magpie plus Audio2Face over one stream), `clip` (one
   blocking Magpie clip per sentence), `browser` (the browser's own voice with
   text visemes), `text` (the reply on screen only).
4. **Face:** Audio2Face-3D turns that exact audio into ARKit blendshapes on
   the avatar. If the hosted function is down, the self-hosted worker takes
   the line; if both are down the mouth follows the audio amplitude.

Every lane has a breaker (`LaneHealth`): a failed lane is skipped and retried
on a backoff instead of making every visitor wait for the same timeout. The
four lane pills on screen (Ears, Brain, Voice, Face) always say which lane is
serving and why.

## Setting up the booth device

1. Ask the owner for the booth key: the value of `DIGITAL_HUMAN_KIOSK_KEY` on
   the production service. It moves the device from the anonymous per-IP rate
   limit (10 voiced turns an hour) to the booth bucket (1500 requests an
   hour).
2. On the booth device open, once:

   ```
   https://three.ws/audio2face?kiosk=1&key=<DIGITAL_HUMAN_KIOSK_KEY>
   ```

   The page stores the key in the device's localStorage and removes it from
   the address bar. From then on bookmark `https://three.ws/audio2face?kiosk=1`.
3. Tap the **Talk to me** screen. That one gesture unlocks audio and the microphone and
   enters fullscreen. Grant the microphone when the browser asks.
4. Wait for the avatar, then do one spoken turn yourself. The Ears, Brain,
   Voice and Face pills should all be green.
5. Leave it. The page runs itself:
   - after 30 s with nobody talking it speaks an attract line, every 45 s
     (the Audio2Face line is only said while the Face pill is green);
   - after 75 s idle it clears the conversation and resets the camera;
   - every 4 minutes it warms the voice and face channels so the next visitor
     does not pay a cold start;
   - a service worker ([public/digital-human-sw.js](../public/digital-human-sw.js))
     keeps the page, the avatar and the decoders on the device, so a reload on
     dead booth Wi-Fi still shows the avatar.

The cookie banner never appears on `?kiosk=1`
([src/shared/cookie-consent.js](../src/shared/cookie-consent.js)), so it cannot
cover the talk button. Neither do the site's corner cards (Getting started,
the language picker): kiosk mode hides them, and the site's walking mascot
sits out `/audio2face` altogether
([src/walk-companion-routes.js](../src/walk-companion-routes.js)), so the
digital human is the only avatar on the screen
([the start screen after that fix](digital-human-booth/kiosk-start.png)).

The digital human asks `/api/chat` with `speech_only: true`: the model gets
the page's persona, a spoken-reply rule and the platform's AI honesty rule (it
says plainly that it is an AI when someone sincerely asks), and none of the 3D
agent platform's pitch or action tools, which the booth page cannot run. A
message about self-harm is always answered with a crisis line first. A visitor
asking "what can you do?" hears about the demo, not about wallet features.

Noisy hall: the microphone runs with echo cancellation, noise suppression and
auto gain, and the utterance gate drops presses that are too short or carry no
speech energy, so a bumped button or hall noise does not start a turn. Hold
the device's microphone close to the visitor; a directional USB microphone
beats a laptop's built-in one.

## Latency HUD

Press **L**, click **HUD**, or open with `?hud=1`. It shows, live:

- per stage for the last turn: ASR text, LLM first token, first audio, first
  Audio2Face frame, total;
- p50 and p95 over this session's turns;
- the footer: turns, the lanes that served, the mouth source, the LLM in use,
  the Audio2Face function id, and any active drill.

## Rehearsing every fallback (drills)

`?drill=` forces a stage to fail exactly where a real outage of that stage
fails; everything else is the real call. Rehearse each one before the show.
A banner across the top says a drill is active.

| URL | What fails | What you should see |
| --- | --- | --- |
| `?drill=asr` | Riva ASR | Ears pill amber "Riva down, using browser recognition" and the error panel says to hold the button again (or red "type instead" where the browser has no recognition). |
| `?drill=model` | the pinned Nemotron 3.5 Lightning | Brain pill amber "Nemotron 3.5 Lightning down, default model replied"; the reply still streams and is spoken. |
| `?drill=model,llm` | every model | Brain pill red "LLM unavailable"; the avatar says a short apology instead of going silent. |
| `?drill=stream` | the Magpie plus A2F stream | Voice pill amber "backup voice"; each sentence is spoken as one Magpie clip. |
| `?drill=stream,clip` | every Magpie lane | Voice pill amber "browser voice"; the browser speaks the reply with text visemes on the mouth. A browser with no speech voice (headless Chromium, some kiosk builds) goes one lane further: Voice pill red "captions only" and the reply on screen. |
| `?drill=a2f` | the hosted Audio2Face function | Face pill amber; the real Magpie voice plays and the mouth follows its amplitude. |

No tooling is needed for a drill: open the URL. To capture evidence for every
drill in one go, run the drill script below.
The last full sweep (2026-12-08, against a local dev server talking to
production) passed all six; its screenshots and lane states are in
[digital-human-booth/drills/](digital-human-booth/drills/). Its screenshots
predate two fixes from the same day: the site's corner cards still show over
the page, and the replies still mention the platform's wallet features,
because production had not yet been deployed with `speech_only`.

`?llm=default` drops the pinned model and uses the default chain, for
comparing.

## The hourly monitor

[api/cron/digital-human-monitor.js](../api/cron/digital-human-monitor.js)
(schedule `41 * * * *` in `vercel.json`) holds one real spoken conversation with
production every hour. It runs only while something calls the cron scheduler: the
current server does not yet run the site's crons (see Open items in
[ops/oracle-production.md](ops/oracle-production.md)), so before a show check that
the monitor is firing, or run it by hand with the command below. Each run: the recorded question in
[data/digital-human/question-16k.wav](../data/digital-human/question-16k.wav)
goes through ASR, the pinned model and the Magpie plus Audio2Face stream, over
the public origin, exactly as a visitor's browser does. When
`DIGITAL_HUMAN_KIOSK_KEY` is set it uses the booth bucket.

Thresholds (`MONITOR_THRESHOLDS` in
[api/_lib/digital-human-monitor.js](../api/_lib/digital-human-monitor.js)):

| Alert | Severity | When |
| --- | --- | --- |
| `digital-human-monitor:failed:<stage>` | critical | any run where a visitor would get no answer or no voice (ASR, LLM, voice, or the turn timing out at 150 s) |
| `digital-human-monitor:slow` | warn | first audio later than 6000 ms on 2 runs in a row |
| `digital-human-monitor:face` | warn | no Audio2Face frames on 3 runs in a row |
| `digital-human-monitor:voice` | warn | the Magpie stream lane failed and the clip lane spoke, 3 runs in a row |
| `digital-human-monitor:brain` | warn | the pinned model failed over to the default chain, 3 runs in a row |
| `digital-human-monitor:rate_limited` | warn | a rate limit refused the probe 2 runs in a row |
| `digital-human-monitor:recovered` | info | the first healthy run after any of the above |

A run refused by a rate limit is not an outage: the monitor backs off 1 h,
2 h, 4 h, then every 6 h until a run gets through, and does not page.
Alerts go through `sendOpsAlert` (ops dashboard, Telegram, email) with its
deduplication. The cron's JSON response and its `[digital-human-monitor]` log
line carry the run's timings, transcript, reply, streaks and the last 24 runs.

To run the same check by hand against production, from the repo:

```
curl -s -H "authorization: Bearer $CRON_SECRET" https://three.ws/api/cron/digital-human-monitor | jq .run
```

The monitor's own check and judge were run once by hand against production on
2026-12-08 at 14:10 UTC (signed in, no alert sent, no state stored):
transcript "In one sentence, what does audio two face do?", first audio
2629 ms on the stream lane, no alert, and a face-down streak of 1 because the
hosted Audio2Face function timed out. The result is in
[digital-human-booth/monitor-run.json](digital-human-booth/monitor-run.json).
The model, the persona and the question are the page's own
(`DIGITAL_HUMAN_LLM` and `DIGITAL_HUMAN_PERSONA` in the pipeline), so the
hourly run hears what a visitor hears.

## Booth scripts

[scripts/digital-human-booth.mjs](../scripts/digital-human-booth.mjs) drives
the real page in Chromium with a fake microphone that plays the recorded
question. Point `--base` at production (`https://three.ws`, as below) or at a
local dev server (`npm run dev`, then `--base http://localhost:3000`).

```
# 15-second clip for posts: kiosk layout, 1280x720, the avatar answering out loud
node scripts/digital-human-booth.mjs clip --base https://three.ws --login
#   -> docs/digital-human-booth/booth-15s.webm (+ .json with the turn's timings)

# every drill, with a screenshot and the lane state each one produced
node scripts/digital-human-booth.mjs drills --base https://three.ws
#   -> docs/digital-human-booth/drills/

# the unattended soak: kiosk mode, a spoken turn every 200 s, auto-resets,
# attract lines and the asset cache checked, every console error logged
node scripts/digital-human-booth.mjs soak --base https://three.ws --minutes 30 --login
#   -> docs/digital-human-booth/soak/ (soak.log, summary.json, soak-end.png)
```

`--login` signs in with `AUDIT_EMAIL` / `AUDIT_PASSWORD` from `.env` so the
spoken turns draw on an account's limits instead of the anonymous IP's. The
clip is recorded inside the page (`window.__digitalHuman.recordClip`): the
canvas and the avatar's own audio output, so there is no screen-capture tool
and no stray cursor. Record it on a machine with a GPU (the booth device, or
any laptop with a graphics card): the script first measures how fast the page
draws, and below 24 frames a second it reports the problem and returns a
failure instead of handing over a stuttering clip. A shared build server with
software GL draws the avatar at 1 to 3 frames a second and gets that message.

The last soak (2026-12-08, 14:08 to 14:38 UTC, kiosk mode, a local dev server
talking to production, signed in) ran the full 30 minutes with 6 spoken turns
out of 6, 5 auto-resets, 30 attract lines, no console errors or warnings, no
failed requests, no renderer crash, a flat 32 MiB heap, and the avatar served
from the service worker after a reload. Its log, summary and closing
screenshot are in [digital-human-booth/soak/](digital-human-booth/soak/).
The Face pill stayed amber throughout: the hosted Audio2Face function was
timing out, so the mouth ran on the voice's amplitude.

Latency, 20 turns before and after the pipelining work:
`node scripts/digital-human-latency-bench.mjs --runs 20 --login --label <name>`.
Results are in [docs/digital-human-latency.json](digital-human-latency.json).
Measured against `https://three.ws` on 2026-12-08, 20 of 20 turns each, in
milliseconds from the end of the visitor's speech:

| Stage | Before p50 | Before p95 | After p50 | After p95 |
| --- | --- | --- | --- | --- |
| ASR text | 842 | 2955 | 861 | 3133 |
| LLM first token | 3383 | 11832 | 1689 | 5295 |
| First audio | 4206 | 13165 | 2393 | 5890 |
| Turn total | 9755 | 38373 | 3724 | 33479 |

"Before" (11:31 UTC) is the turn pipeline as it stood, which already voiced
each sentence while the reply streamed, on the platform's default model chain.
"After" (13:08 UTC) adds this work's client changes (the next sentence starts
the moment the previous one's audio is in, a hung Audio2Face tail is capped)
and the pinned Nemotron 3.5 Lightning, against the same production server; the
server-side changes were not deployed yet. ASR is the same service both times. No Audio2Face frames arrived in either run (the
hosted function was failing; the mouth ran on amplitude), so the first-frame
stage has no numbers yet, and the long p95 totals are turns that waited out the
Audio2Face timeout after the voice had already played.

## When something breaks at the booth

| You see | Do |
| --- | --- |
| Face pill amber, mouth moving on amplitude | The hosted Audio2Face function is down or slow. The voice still works; carry on. The page heals the function id on its own when NVIDIA publishes a new version (the HUD footer shows "healing"). If it stays amber for an hour the monitor pages. |
| Voice pill on "browser voice" | Magpie is down. The visitor still hears an answer in the browser voice. |
| Turns refused with a rate-limit error | The device lost its booth key (cleared storage). Open the `?kiosk=1&key=...` URL once more. |
| Avatar missing after a reload | The service worker had not cached it yet: reload once on working Wi-Fi, then it survives offline. |
| Everything amber | Check the hourly monitor's last alert in the ops dashboard; then `curl -s https://three.ws/api/a2f | jq` for what the voice and face service reports. |

## Wording for anything NVIDIA sees

Say "member of the NVIDIA Inception program", nothing stronger. Name an NVIDIA
technology as used only while it serves production traffic: check the Face
pill (or the monitor's last run) before saying Audio2Face animates the face on
a given day. No token or coin vocabulary in NVIDIA-facing copy.
