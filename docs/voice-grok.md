# Grok Voice realtime: speech to speech on a lip-synced avatar

Every other voice path on three.ws is a chain: speech recognition turns the
visitor's words into text, a chat model writes a reply, speech synthesis turns
that into audio, and the avatar's mouth follows the audio. Each hop adds its
own wait. Grok Voice realtime replaces the whole chain with one socket: the
visitor's microphone streams up to xAI's speech-to-speech model and its spoken
reply streams straight back, while the avatar's mouth follows that reply audio
as it plays. Visitors can talk over the avatar, and it stops to listen.

Try it at [/voice/grok](https://three.ws/voice/grok). Put it on your own avatar with one
attribute on the embed (see [the web component](#on-your-own-embed)).

To have Grok build a 3D scene around the avatar while you talk (find, make,
move and light objects, dance, look things up on X first), see
[the world builder](https://three.ws/docs/voice-grok-world) at [/voice/grok/world](https://three.ws/voice/grok/world).

New here? [Talk to your avatar with Grok Voice](https://three.ws/tutorials/talk-to-your-avatar-with-grok-voice)
is the ten-minute walkthrough. To narrate a recorded demo with Grok text to
speech, see [Grok voiceover](https://three.ws/docs/grok-voiceover).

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

- **The xAI key never reaches the browser.** The broker mints a
  short-lived client secret and returns only that. The key is the signed-in
  user's own xAI key (see "Your own xAI key" below). The browser
  opens the realtime socket with the secret as its
  `xai-client-secret.<secret>` subprotocol.
- **Signed-in visitors only.** `POST` needs a three.ws session and is rate
  limited per user. xAI bills every session minute to the key that opened it
  ($0.08 per minute at xAI's published price). `GET` is public and holds
  nothing secret, so a page can decide which engine to offer before it ever
  asks for the microphone.
- **The agent's persona carries over.** Pass `agent_id` and the broker builds
  the session instructions from that agent: its private persona prompt when the
  caller owns the agent, only its public name and description otherwise. It
  uses the agent's Grok voice if one is set. `voice` in the body picks one of the
  live voices `GET` lists.

The client, [src/voice/grok-realtime.js](../packages/agent-3d/src/voice/grok-realtime.js)
(`GrokRealtime`), owns the socket: microphone capture at 16 kHz, server-side
voice activity detection, barge-in (a visitor who starts speaking cancels the
reply and flushes queued audio), a resumable reconnect, and the latency marks.

A page tells Grok two kinds of things outside the conversation.
`injectContext(text)` adds a system item, which Grok follows as a standing
instruction. `reportEvent(text)` reports something that just happened (a walk
ended, a model finished) as a user item marked "Not said by the person", and
asks for a reply, because Grok tends to ignore such news sent as a system
item. A requested reply that xAI
neither starts nor refuses within 8 s is asked for once more, then dropped, so
the session never waits on a reply that is not coming. A transcription
`completed` event with `status: "in_progress"` is reported as a partial; only
the one without it is the final line.

## Lip sync: the mouth follows what you hear

Reply audio plays through
[src/voice/stream-speech-player.js](../packages/agent-3d/src/voice/stream-speech-player.js).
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

## Your own xAI key

A signed-in user can save their own xAI key under Provider keys in account
settings ([/dashboard/account](https://three.ws/dashboard/account), stored encrypted through
`/api/user/provider-keys`, the same Grok key text chat already uses). The
broker then mints that user's sessions on their key, so Grok Voice works for
them on `/voice/grok`, `/voice/grok/world` and three.ws embeds while it stays
off for everyone else. The key never leaves the server: it only mints the
five-minute client secret. `/voice/grok/world` also takes the
key in place with a paste-your-key form, and the save refuses anything that
does not start with `xai-`. When xAI refuses a saved key the broker answers
`503 grok_voice_key_rejected`.

`GET /api/voice/grok/session` answers per visitor and is never cached
(`cache-control: private, no-store`):

| Visitor | `GET /api/voice/grok/session` |
|---------|-------------------------------|
| signed in, own key saved | `{ "configured": true, "key": "own", "voices": [...] }` |
| signed in, no key | `{ "configured": false, "byok": true, "signed_in": true }` |
| signed out | `{ "configured": false, "byok": true, "signed_in": false }` |

The pages turn the last two into "add your xAI key" and "sign in and bring
your own key" prompts.

## Without a key: an honest fallback

A visitor with no key of their own never gets a
pretend session:

| Call | Answer |
|------|--------|
| `GET /api/voice/grok/session` | `200 { "configured": false, "byok": true, ... }` |
| `POST /api/voice/grok/session` | `503 { "error": "grok_voice_not_configured" }` (signed out too, so embeds fall back as before) |
| xAI's own socket with no credentials | `401` |

[/voice/grok](https://three.ws/voice/grok) reads that answer and runs the standard voice chain
on the same avatar, with the same latency readout, and says which engine is
live. A signed-out visitor on a configured server gets a sign-in prompt, with
the standard chain available meanwhile. A broker that answers `503` when a
session opens switches the page to the chain right there, with no reload.

## Walk by voice on /walk

On [/walk](https://three.ws/walk), **Talk** opens the same realtime session with three function tools run in the browser: `walk_to`, `list_places` and `stop_walking`. Say "walk to the old shade tree" and the avatar plans a path around obstacles while Grok keeps talking; Grok only hears that the avatar arrived after it really did. **Type instead** sends a typed turn. See [Navmesh and walk_to](./navmesh.md#voice-walk-to-the-old-shade-tree).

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
  (from the repo root: `pip install "./integrations/livekit/livekit-plugins-threews[grok]"`).
- **Pipecat:** [grok_realtime_bot.py](../integrations/pipecat/pipecat-threews/examples/grok_realtime_bot.py)
  places `ThreeWsAvatarProcessor` right after Pipecat's `GrokRealtimeLLMService`
  (from the repo root: `pip install "./integrations/pipecat/pipecat-threews[grok]"`).

Both examples need `XAI_API_KEY` in the worker's environment and exit with a
message naming it when it is missing; `GROK_VOICE` picks the voice. Each README
lists the models, voices and cost. Wiring both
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
      visemesFromTimestamps(chars, times)   (timed-visemes.js)
                                 │
   playTimedSpeech: audio scheduled on the AudioContext, mouth sampled at
   ctx.currentTime minus the measured output latency, so drift is zero
```

- **Timeline.** Each character's mouth class (open, wide, round, closed for
  m/b/p, teeth for f/v) comes from the same table the browser-voice fallback
  uses (`VISEME_SHAPES` in [viseme-fallback.js](../packages/agent-3d/src/voice/viseme-fallback.js)). Runs of one shape
  merge, a silence over 80 ms closes the mouth, speech tags such as `[pause]`
  count as silence, and accented letters take their base letter's shape.
- **Other scripts.** Cyrillic letters take the shape of the sound they spell.
  Where one character is a whole syllable (Japanese kana, Hangul, CJK
  ideographs, Devanagari letters with their vowel signs), xAI times the
  syllable, so the timeline keys inside its span: the onset at its start (lips
  closed for m, b, p), the vowel a moment later, and a lip closure near the end
  for a Hangul final ㅁ or ㅂ. Kanji have no reading in the text, so each gets one generic
  syllable beat.
- **Clock.** The clip is scheduled on the `AudioContext` and every frame
  samples the timeline at `currentTime - startAt - (outputLatency + baseLatency)`,
  the same latency rule `StreamSpeechPlayer` applies (`outputLatencySec`).
- **No timings.** If xAI ever answers without timestamps, the route says
  `timing: "estimated"` and the client lays the text out on the measured clip
  duration. Exact timings are never invented.
- **Speech tags.** Model-written text can carry tags xAI does not know, which
  it would read aloud. The route removes them first, with the same allowlist as the official SDK helper.
- **Cost.** $15.00 per 1M characters (docs.grok.com/developers/models,
  "Voice Pricing", read 2026-12-19), billed by xAI to your own key.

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
the caller has no saved xAI key. Rate limits are the
`/api/tts/speak` budgets (per user when signed in, per IP otherwise).

### Where it speaks

- **[/lipsync](https://three.ws/lipsync)** (the TTS lip sync demo): pick **Grok (exact
  timing)** in the voice menu. Without a Grok voice the page says so in one
  line and names what is speaking instead: the standard voice
  (`/api/tts/speak`, analysed by wawa-lipsync) or, when that is down too, the
  browser's own voice with the mouth following the text.
- **`<agent-3d voice-provider="grok">`**: the agent's spoken replies use this
  lane; `tts-voice` picks the voice (newer than the 1.5.3 release, so load
  `/agent-3d/1.5/agent-3d.js` for it). Without a Grok voice the embed speaks on
  the browser voice for the session, sets `data-voice-lane="browser"` and fires
  `voice:lane` with the reason. See [docs/web-component.md](web-component.md).
- **The voice registry:** Grok is a provider row in `/api/tts/catalog` (billing
  rung `byok`: the caller's own xAI key, billed by xAI) and is reported in
  `/api/tts/voices` `providers`; both say unavailable without a key.
