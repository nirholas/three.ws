# LiveKit Plugins three.ws

Agent Framework avatar plugin for [three.ws](https://three.ws) 3D avatars.

## Client-side rendering

three.ws avatars render entirely on the visitor's own device: the `<agent-3d>`
web component already ships the humanoid model, its rig and its animation
clip library in the browser. This plugin never synthesizes a video track.
Instead it publishes small JSON messages over the LiveKit data channel
(topic `threews.avatar`) that drive the client's existing lip-sync and
gesture systems:

```json
{"type": "transcript", "text": "Hi, how can I help today?"}
{"type": "gesture", "name": "wave"}
{"type": "speech_started"}
{"type": "speech_ended", "transcript": "what can you do"}
```

A standard LiveKit video renderer attached to the agent's room sees no video
track from this plugin, because there is none to see: a three.ws avatar is
not server-rendered. Point your frontend at
[`<agent-3d voice="livekit">`](https://github.com/nirholas/three.ws/blob/main/src/element.js)
(or any embed that loads `src/runtime/livekit-voice.js`), which already
parses this message shape.

## Installation

```bash
pip install livekit-plugins-threews
```

## Usage

```python
from livekit.plugins import threews

avatar = threews.AvatarSession()
await avatar.start(session, room=ctx.room)
```

No API key, account or environment variable is required: the plugin reads
state from the `AgentSession` you already built (its conversation items and
user turn-taking events) and republishes it as motion data on the room the
agent is already in.

## How it decides what to show

- **Lip sync** comes from every assistant turn: the full text is sent once,
  as soon as the agent has finished writing it into the session's
  transcription output, and the browser times it into visemes the same way
  it already does for every other voice path in three.ws
  (`src/runtime/lipsync.js`), so there is nothing provider specific for the
  browser to learn. The plugin puts a small pass-through at the head of
  `session.output.transcription` to see that text; when a session has no
  transcription output (`RoomOptions(text_output=False)`) or it is disabled,
  it falls back to `conversation_item_added`, which only fires after the
  reply has finished playing.
- **Gestures** are a best-effort read of that same text
  (`threews.gesture_for_text`): a greeting or farewell triggers `wave`, an
  agreement triggers `nod`, a disagreement triggers `shrug`. A miss just
  means no gesture fires, never a wrong one.
- **Listening pose** comes from `user_state_changed`: the avatar gets
  `speech_started` / `speech_ended` events around the user's own turns.

## Grok Voice realtime (speech to speech)

[`examples/grok_realtime_agent.py`](examples/grok_realtime_agent.py) gives
the `AgentSession` a single model, `livekit-plugins-xai`'s
`xai.realtime.RealtimeModel` (xAI's Grok Voice realtime API). The caller's
audio goes straight to the model and its spoken reply comes straight back,
with no separate STT, LLM and TTS legs, and the avatar animates from the
same session events as a cascade pipeline.

### Run it locally

1. Start an open-source LiveKit server, reachable from this machine only:

   ```bash
   docker run --rm -p 127.0.0.1:7880:7880 -p 127.0.0.1:7881:7881 \
     -p 127.0.0.1:7882:7882/udp livekit/livekit-server \
     --dev --bind 0.0.0.0 --node-ip 127.0.0.1
   ```

   `--dev` uses the API key `devkey` and secret `secret`.

2. Install the plugin with the Grok extra and point the worker at the
   server and at your xAI key (keep the key in your shell or a secrets
   manager, never in the repository):

   ```bash
   pip install "livekit-plugins-threews[grok]"
   export LIVEKIT_URL=ws://127.0.0.1:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=secret
   export XAI_API_KEY=...        # GROK_VOICE picks the voice, default Ara
   python examples/grok_realtime_agent.py connect --room grok-avatar
   ```

3. Join `grok-avatar` from a page with `<agent-3d voice="livekit">` (or any
   LiveKit client) and talk. The agent greets you first.

Without `XAI_API_KEY` the session fails at setup with a message naming the
variable. The browser path, token broker and measured latency are in
[`docs/voice-grok.md`](../../../docs/voice-grok.md).

### Models, voices and endpoint

- **Endpoint:** `wss://api.x.ai/v1/realtime?model=...`, the default of
  `xai.realtime.RealtimeModel`. xAI's docs now also name
  `wss://api.grok.com/v1/realtime`; both answered on 2026-12-19.
- **Model:** `grok-voice-latest` (the plugin default) is an alias for
  `grok-voice-3.0`; `session.created` reports `grok-voice-3.0`.
  `grok-voice-2.0` is deprecated. The older ids `livekit-plugins-xai` still
  lists (`grok-voice-fast-1.0`, `grok-voice-think-fast-1.0`) were also served
  as `grok-voice-3.0` when tested, so there is no reason to pin them.
- **Voices:** `GET https://api.x.ai/v1/tts/voices` lists them (28 on
  2026-12-19: altair, ara, atlas, aurora, carina, castor, celeste, cosmo,
  eve, helios, helix, iris, kepler, leo, liora, lumen, luna, lux, naksh,
  orion, perseus, rex, rigel, sal, sirius, ursa, zagan, zenith). Ids are
  lowercase, but the realtime API accepts any case (`Ara` works). **An
  unknown voice id is not an error:** the session silently speaks as Ara, so
  check `GROK_VOICE` against the list if the voice sounds wrong.

### Cost

xAI prices Grok Voice at **$0.08 per minute of session** ($4.80 an hour),
plus $0.004 per text input, at
[docs.grok.com/docs/models](https://docs.grok.com/docs/models). The meter
runs while the realtime socket is open, not only while someone talks, and
`response.done` reports zero tokens, so the API gives no per-session cost
to read back. The session closes when the linked participant leaves the
room (LiveKit's default `close_on_disconnect`), which ends billing; a worker
you keep in a room with nobody to talk to keeps paying.

### What the avatar receives, measured

Live runs on 2026-12-19 (this example against a local `livekit-server`, a
scripted visitor speaking a recorded question):

| Message | When it arrived |
|---|---|
| `transcript` (greeting, answer) | 0.2 to 0.6 s after the reply's audio started |
| `gesture` | with the `transcript` it was read from |
| `speech_started` | about 1.4 s after the caller started speaking (server VAD plus the room's audio path) |
| `speech_ended` | about 1.4 s after the caller stopped, carrying the caller's full sentence |

Before 2026-12-19 the plugin published `transcript` from
`conversation_item_added`, which LiveKit fires only after the last word has
played: the text arrived 0.2 to 0.4 s *after* the audio ended, so the avatar
started talking as the voice stopped. Function tools on the agent work as
usual: a `get_weather` tool round-tripped live, and both the "let me check"
preamble and the answer reached the avatar as their own `transcript`.

Realtime models only mark the caller's transcript final once the reply
starts, which is after the user has stopped speaking, so `speech_ended`
carries the latest transcript of the turn (interim or final) and resets at
the start of every user turn.

### Known limits

- The full reply text is sent when the model has finished writing it, not
  word by word. If the caller talks over the avatar, the browser already has
  the whole reply, so the talking animation can run a little past the point
  the audio was cut.
- `<agent-3d voice="livekit">` animates the mouth from that text, not from
  the audio track, so it follows the reply's length, not its exact syllables.
- The plugin runs in the agent's process and needs nothing from xAI; it only
  reads session events. Everything above about models, voices and cost is
  `livekit-plugins-xai` and xAI behavior, checked against the live API.

See [`examples/avatar_agent.py`](examples/avatar_agent.py) for a complete
voice agent wired to this plugin, and
[`../../README.md`](../../README.md) for how to run it end to end against a
local `livekit-server`.
