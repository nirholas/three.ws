# Grok Voice realtime: speech to speech on a lip-synced avatar

Every other voice path on three.ws is a chain: speech recognition turns the
visitor's words into text, a chat model writes a reply, speech synthesis turns
that into audio, and the avatar's mouth follows the audio. Each hop adds its
own wait. Grok Voice realtime replaces the whole chain with one socket: the
visitor's microphone streams up to xAI's speech-to-speech model and its spoken
reply streams straight back, while the avatar's mouth follows that reply audio
as it plays. Visitors can talk over the avatar, and it stops to listen.

Try it at [/voice/grok](/voice/grok). Put it on your own avatar with one
attribute on the embed (see [the web component](#on-your-own-embed)).

To have Grok build a 3D scene around the avatar while you talk (find, make,
move and light objects, dance, look things up on X first), see
[the world builder](voice-grok-world.md) at [/voice/grok/world](/voice/grok/world).

New here? [Talk to your avatar with Grok Voice](tutorials/talk-to-your-avatar-with-grok-voice.md)
is the ten-minute walkthrough. To narrate a recorded demo with Grok text to
speech, see [Grok voiceover](grok-voiceover.md).

three.ws is a member of xAI's Grok for Startups program.

## How a session works

```
browser                         three.ws                        xAI
───────                         ────────                        ───
GET  /api/voice/grok/session ─▶ configured? model, voices
POST /api/voice/grok/session ─▶ signed in + rate limited
                                POST /v1/realtime/client_secrets ─▶ short-lived secret
                     ◀─ { client_secret, expires_at, ws_url, session }
open wss://api.x.ai/v1/realtime?model=grok-voice-latest
  subprotocol xai-client-secret.<secret>  ──────────────────────────▶
mic PCM16 16 kHz  ──────────────────────────────────────────────────▶
                  ◀──────────────────────────── reply PCM16 24 kHz + transcript
StreamSpeechPlayer ─▶ delayed analyser tap ─▶ avatar visemes
```

- **The xAI key never reaches the browser.** The broker,
  [api/voice/grok/session.js](../api/voice/grok/session.js), mints a
  short-lived client secret and returns only that. The key is the signed-in
  user's own xAI key (see "Your own xAI key" below); the server's internal
  test key (`XAI_INTERNAL_KEY`) serves only an admin on the team's own machine
  ([api/_lib/xai-access.js](../api/_lib/xai-access.js)). The browser
  opens the realtime socket with the secret as its
  `xai-client-secret.<secret>` subprotocol.
- **Signed-in visitors only.** `POST` needs a three.ws session and is rate
  limited per user, since every session minute is billed to the platform
  ($0.08 per minute at xAI's published price). `GET` is public and holds
  nothing secret, so a page can decide which engine to offer before it ever
  asks for the microphone.
- **The agent's persona carries over.** Pass `agent_id` and the broker builds
  the session instructions from that agent: its private persona prompt when the
  caller owns the agent, only its public name and description otherwise. It
  uses the agent's Grok voice if one is set. `voice` in the body picks one of the
  live voices `GET` lists.
- **Usage is recorded** in `usage_events` under the client id `xai-voice` on
  every mint attempt.

The client, [src/voice/grok-realtime.js](../src/voice/grok-realtime.js)
(`GrokRealtime`), owns the socket: microphone capture at 16 kHz, server-side
voice activity detection, barge-in (a visitor who starts speaking cancels the
reply and flushes queued audio), a resumable reconnect, and the latency marks.

A page tells Grok two kinds of things outside the conversation.
`injectContext(text)` adds a system item, which Grok follows as a standing
instruction. `reportEvent(text)` reports something that just happened (a walk
ended, a model finished) as a user item marked "Not said by the person", and
asks for a reply: in a live run on 2026-12-19 Grok ignored such news sent as a
system item and repeated what it had said before. A requested reply that xAI
neither starts nor refuses within 8 s is asked for once more, then dropped, so
the session never waits on a reply that is not coming. A transcription
`completed` event with `status: "in_progress"` is reported as a partial; only
the one without it is the final line. Details and the full live run:
[navmesh.md](navmesh.md#live-run-against-xai-2026-12-19-internal).

## Lip sync: the mouth follows what you hear

Reply audio plays through
[src/voice/stream-speech-player.js](../src/voice/stream-speech-player.js).
Web Audio renders each sample `outputLatency + baseLatency` before it leaves
the speaker (40 to 150 ms on wired output, around 300 ms on Bluetooth), so an
analyser on the output bus opened the mouth early. The audible path now goes
straight to the speakers, and the mouth reads a muted copy through a delay
kept equal to the latency the browser reports, re-read every frame because
browsers report it late. The residual offset is reported with every turn as
`av_offset_ms` (below), so drift is measured, not guessed.

## Latency, measured

Two numbers per turn, from real timestamps on both engines so they compare:

| Mark | From | To |
|------|------|----|
| `response` | end of the visitor's speech | first reply audio frame |
| `mouth` | first reply audio frame | first mouth movement |

The page shows both live and keeps every turn on `window.__voiceGrokTurns`.

**Baseline, the standard chain (what Grok replaces):** median 4,636 ms from
end of speech to the first reply audio (three runs: 5,653, 4,636 and 3,837
ms), measured server side through the production speech recognition, chat and
speech synthesis endpoints with a recorded question
([tests/fixtures/voice/tallest-mountain-question.wav](../tests/fixtures/voice/tallest-mountain-question.wav)).

The Grok figure is measured with the same fixture as soon as the production
key is set:

```bash
node scripts/verify-voice-grok.mjs --base https://three.ws --turns 3
```

The script drives [/voice/grok](/voice/grok) in headless Chromium with the
fixture as the microphone, saves screenshots of every state, and prints each
turn's `response` and `mouth` marks with their medians.

## Your own xAI key

A signed-in user can save their own xAI key under Provider keys in account
settings ([/dashboard/account](/dashboard/account), stored encrypted through
`/api/user/provider-keys`, the same Grok key text chat already uses). The
broker then mints that user's sessions on their key, so Grok Voice works for
them on `/voice/grok`, `/voice/grok/world` and three.ws embeds while it stays
off for everyone else. The key never leaves the server: it only mints the
five-minute client secret. Usage events record which key paid
(`meta.key_source`: `own` or `platform`). `/voice/grok/world` also takes the
key in place with a paste-your-key form, and the save refuses anything that
does not start with `xai-`. When xAI refuses a saved key the broker answers
`503 grok_voice_key_rejected` with `key_source` and a sentence that says whose
key it was.

**The platform key is internal only.** Users never spend the platform's xAI
key: owner decision 2026-12-19, until every Grok feature has been tested
internally. The internal test key (`XAI_INTERNAL_KEY`; the server ignores `GROK_API_KEY`, see [grok-internal-testing.md](ops/grok-internal-testing.md)) serves Grok Voice only for internal accounts,
decided by the rule other Grok features share
([api/_lib/xai-access.js](../api/_lib/xai-access.js), `hostXaiAllowed`:
platform admins); everyone else needs their own key, even when the server has
one.

`GET /api/voice/grok/session` answers per visitor and is never cached
(`cache-control: private, no-store`):

| Visitor | `GET /api/voice/grok/session` |
|---------|-------------------------------|
| signed in, own key saved | `{ "configured": true, "key": "own", "voices": [...] }` |
| signed in, internal account, server key set | `{ "configured": true, "key": "platform", "voices": [...] }` |
| signed in, no key | `{ "configured": false, "byok": true, "signed_in": true }` |
| signed out | `{ "configured": false, "byok": true, "signed_in": false }` |

The pages turn the last two into "add your xAI key" and "sign in and bring
your own key" prompts.

## Without a key: an honest fallback

A visitor with no key of their own (and not an internal tester) never gets a
pretend session:

| Call | Answer |
|------|--------|
| `GET /api/voice/grok/session` | `200 { "configured": false, "byok": true, ... }` |
| `POST /api/voice/grok/session` | `503 { "error": "grok_voice_not_configured" }` (signed out too, so embeds fall back as before) |
| xAI's own socket with no credentials | `401` |

[/voice/grok](/voice/grok) reads that answer and runs the standard voice chain
on the same avatar, with the same latency readout, and says which engine is
live. A signed-out visitor on a configured server gets a sign-in prompt, with
the standard chain available meanwhile. A broker that answers `503` when a
session opens switches the page to the chain right there, with no reload.

## Walk by voice on /walk

On [/walk](/walk), **Talk** opens the same realtime session with three function tools run in the browser: `walk_to`, `list_places` and `stop_walking`. Say "walk to the old shade tree" and the avatar plans a path around obstacles while Grok keeps talking; Grok only hears that the avatar arrived after it really did. **Type instead** sends a typed turn. See [Navmesh and walk_to](./navmesh.md#voice-walk-to-the-old-shade-tree).

## On your own embed

```html
<script type="module" src="https://three.ws/agent-3d/1.5.3/agent-3d.js"></script>
<agent-3d agent-id="YOUR_AGENT_ID" voice-provider="grok-realtime"></agent-3d>
```

The mic button then opens a Grok session instead of the chain. The visitor
must be signed in to three.ws. Final transcripts land in the chat, and two
events report what happened:

| Event | Detail |
|-------|--------|
| `voice:latency` | `{ kind: 'response' \| 'mouth', ms, av_offset_ms?, output_latency_ms? }` |
| `voice:error` | `{ code, message, fatal }`; `fatal: true` means the session ended |

A server without Grok voice falls through to the standard chain on the same
click. To drive the avatar's mouth from a voice stream your page already owns,
use `lipSyncFrom(analyser)`. The full attribute and event reference is in
[docs/web-component.md](web-component.md).

## From a LiveKit or Pipecat voice agent

Both framework plugins run with Grok Voice realtime as the agent's only model,
and the avatar animates from the same session:

- **LiveKit Agents:** [grok_realtime_agent.py](../integrations/livekit/livekit-plugins-threews/examples/grok_realtime_agent.py)
  hands `livekit-plugins-xai`'s `xai.realtime.RealtimeModel` to an
  `AgentSession` and starts `threews.AvatarSession` on it
  (`pip install "livekit-plugins-threews[grok]"`).
- **Pipecat:** [grok_realtime_bot.py](../integrations/pipecat/pipecat-threews/examples/grok_realtime_bot.py)
  places `ThreeWsAvatarProcessor` right after Pipecat's `GrokRealtimeLLMService`
  (`pip install "pipecat-threews[grok]"`).

Speech-to-speech models emit events in a different order than a chain, and
both plugins were fixed for it: Pipecat streams a reply's opening words before
its audio starts, which used to clip them from the avatar's transcript, and
LiveKit only marks the caller's transcript final after they stop speaking,
which used to leave the avatar's `speech_ended` empty or one turn behind.
Live runs against a local `livekit-server` (2026-12-19) found three more,
now fixed: the LiveKit plugin published each reply's text only after its
audio had finished playing (it now publishes when the text is complete, 0.2
to 0.6 s after the audio starts); the Pipecat processor never saw the
caller's words, which Grok sends upstream (it now has
`user_transcript_tap()`); and the Pipecat example kept the Grok session,
billed per minute, open after the visitor left. Each package's
`tests/test_grok_realtime.py` replays recorded Grok event sequences through
the real upstream code to keep it that way, and each README lists the
models, voices, cost and measured timings. Wiring both
frameworks to an avatar in general is covered in
[docs/voice-framework-integrations.md](voice-framework-integrations.md).

## Text to speech with exact lip sync

Realtime is one lane. The other is a single line spoken from text: an agent's
reply, a narrated caption, a demo sentence. For that, three.ws asks Grok text
to speech for the audio **and** the time each character is spoken, and moves
the avatar's mouth from those times instead of guessing from loudness or from
an estimated reading speed.

```
text ─▶ POST /api/tts/grok ─▶ xAI POST /v1/tts { with_timestamps: true }
                                 │
             { audio_b64, timing: { chars, times }, duration, lane: "grok" }
                                 │
      visemesFromTimestamps(chars, times)   (src/voice/timed-visemes.js)
                                 │
   playTimedSpeech: audio scheduled on the AudioContext, mouth sampled at
   ctx.currentTime minus the measured output latency, so drift is zero
```

- **Timeline.** Each character's mouth class (open, wide, round, closed for
  m/b/p, teeth for f/v) comes from the same table the browser-voice fallback
  uses (`VISEME_SHAPES` in `src/voice/viseme-fallback.js`). Runs of one shape
  merge, a silence over 80 ms closes the mouth, speech tags such as `[pause]`
  count as silence, and accented letters take their base letter's shape.
- **Other scripts.** Cyrillic letters take the shape of the sound they spell.
  Where one character is a whole syllable (Japanese kana, Hangul, CJK
  ideographs, Devanagari letters with their vowel signs), xAI times the
  syllable, so the timeline keys inside its span: the onset at its start (lips
  closed for m, b, p), the vowel a moment later, and a lip closure near the end
  for a Hangul final ㅁ or ㅂ. Before this, every character of those scripts
  shared one shape, so a Japanese or Korean line opened the mouth once and
  froze it there. Kanji have no reading in the text, so each gets one generic
  syllable beat. Tests: `tests/timed-visemes.test.js`, on real xAI takes in
  `tests/fixtures/xai/tts-timestamps-non-latin.json`.
- **Clock.** The clip is scheduled on the `AudioContext` and every frame
  samples the timeline at `currentTime - startAt - (outputLatency + baseLatency)`,
  the same latency rule `StreamSpeechPlayer` applies (`outputLatencySec`).
- **No timings.** If xAI ever answers without timestamps, the route says
  `timing: "estimated"` and the client lays the text out on the measured clip
  duration. Exact timings are never invented.
- **Speech tags.** Model-written text can carry tags xAI does not know, which
  it would read aloud. `stripInvalidSpeechTags()` in `api/_lib/xai-tts.js`
  removes them first, with the same allowlist as the official SDK helper.
- **Cost.** $15.00 per 1M characters (docs.grok.com/developers/models,
  "Voice Pricing", read 2026-12-19), metered into the `xai_usage` ledger on
  the `voice` lane under the key `xai-tts`.

### The endpoint

`POST /api/tts/grok` with `{ text, voice?, language?, speed? }`:

| Field | Rule |
|-------|------|
| `text` | 1 to 4096 characters |
| `voice` | a Grok voice id (default `eve`), case-insensitive |
| `language` | BCP-47 code or `auto` (default `auto`) |
| `speed` | 0.7 to 1.5 |

It answers `200 { audio_b64, mime, timing, duration, lane: "grok", voice }`,
`400 validation_error` with `issues` for bad input, and
`503 { "error": "grok_tts_unavailable", "fallback": "/api/tts/speak" }` when
the server has no xAI key. It never returns fake audio. Rate limits are the
`/api/tts/speak` budgets (per user when signed in, per IP otherwise).

### Where it speaks

- **[/lipsync](/lipsync)** (the TTS lip sync demo): pick **Grok (exact
  timing)** in the voice menu. Without a Grok voice the page says so in one
  line and names what is speaking instead: the standard voice
  (`/api/tts/speak`, analysed by wawa-lipsync) or, when that is down too, the
  browser's own voice with the mouth following the text.
- **`<agent-3d voice-provider="grok">`**: the agent's spoken replies use this
  lane; `tts-voice` picks the voice. Without a Grok voice the embed speaks on
  the browser voice for the session, sets `data-voice-lane="browser"` and fires
  `voice:lane` with the reason. See [docs/web-component.md](web-component.md).
- **The voice registry:** Grok is a provider row in `/api/tts/catalog` (billing
  rung `byok`: the caller's own xAI key, billed by xAI; `xai`, the platform's credits,
  shows for internal accounts only) and is reported in
  `/api/tts/voices` `providers`; both say unavailable without a key.

### Prove it live without a key

```bash
GROK_API_KEY=xai-dummy-no-key node -e "import('./api/_lib/xai-tts.js').then((m) => m.synthesizeXaiSpeech({ text: 'Hello world.', language: 'en' })).catch((e) => console.log(e.kind, e.providerStatus, e.message))"
```

prints `auth 400 ... Incorrect API key provided`: the real client reached xAI
with the documented request and xAI refused the dummy key. With no
`Authorization` header at all xAI answers `401` (`No credentials presented`):

```bash
curl -s -w ' HTTP %{http_code}\n' -X POST https://api.x.ai/v1/tts -H 'content-type: application/json' -d '{"text":"Hello world.","language":"en","with_timestamps":true}'
```

Both bodies were recorded on 2026-12-19 in
`tests/fixtures/xai/tts-with-timestamps.json`. xAI's examples now use
`api.grok.com`; `api.x.ai` answers the same 401 (checked 2026-12-19), so the
endpoint stays on `XAI_API_BASE` in `api/_lib/chat-models.js` with the rest of
the platform.

### Prove it live with a key (internal runs only)

With a real key in the environment of a process on your own machine (never in
production, never on a server others can reach):

```bash
node -e "import('./api/_lib/xai-tts.js').then(async (m) => { const r = await m.synthesizeXaiSpeech({ text: 'Hello from three.ws. [pause] My mouth follows every letter.', language: 'en' }); console.log(r.mime, r.duration, r.chars.length, r.times.length, r.costUsd) })"
```

Run on 2026-12-19: `audio/mpeg`, 4.79 s, 59 characters with 59 `[start, end]`
pairs, $0.000885, 1.1 s. The `[pause]` tag comes back as characters with
timings (1.56 s to 2.22 s) and the timeline keeps the mouth closed through it.
The same day `POST /api/tts/grok` on a local server answered 200 with exact
timing, `/api/tts/catalog?provider=grok` listed the 28 live voices with their
gender, and `/lipsync` on Grok showed "Speaking on Grok" with the mouth moving,
closing through the pause, and closing at the end.

## Configuration

| Variable | Where | Effect |
|----------|-------|--------|
| `XAI_INTERNAL_KEY` | the team's own machine | The internal test key. The API server ignores `GROK_API_KEY` and `XAI_API_KEY` (reserved for a key users may one day spend) and opens this one only for an admin's request made on the same machine ([grok-internal-testing.md](ops/grok-internal-testing.md)). Grok Voice uses it only for internal accounts (`hostXaiAllowed` in `api/_lib/xai-access.js`); everyone else needs their own saved xAI key. Other features read it too (`POST /api/tts/grok` among them). Unset: `503 grok_voice_not_configured` for anyone without their own key, `503 grok_tts_unavailable`, and the fallbacks above. Owner decision (2026-12-19): the platform key stays out of production and off any server others can reach until the team has tested every Grok feature internally; users run Grok on their own key (BYOK) only. |
| `XAI_API_KEY` | your LiveKit or Pipecat worker | Required by both examples; they exit with a message naming it when missing. |
| `GROK_VOICE` | your LiveKit or Pipecat worker | Optional voice for the examples. |

## Tests

```bash
npx vitest run tests/grok-voice*.test.js tests/stream-speech-player-lipsync-offset.test.js
npx vitest run tests/xai-tts.test.js tests/timed-visemes.test.js tests/tts-grok-route.test.js tests/grok-tts-lane.test.js
```

covers the broker (no key, signed out, rate limit, persona, mint errors), the
realtime client (barge-in, reconnect, latency marks), the embed attribute and
the lip-sync delay. The second line covers text to speech: the request and
the documented timestamp response, every error kind, tag stripping, the
timeline from xAI's "Hello world." timings, the heard-clock math, the route's
503 and validation, and the embed lane's fallback. The Python plugins run
`pytest` in their own directories.
