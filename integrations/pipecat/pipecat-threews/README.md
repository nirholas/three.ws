# pipecat-threews

A [Pipecat](https://github.com/pipecat-ai/pipecat) frame processor that publishes
[three.ws](https://three.ws) 3D avatar motion data from any Pipecat pipeline.

**Maintainer:** three.ws ([github.com/nirholas/three.ws](https://github.com/nirholas/three.ws)).
This is a community integration maintained by the three.ws team, not by Daily
(the maintainers of Pipecat).

## What it does

three.ws avatars (the `<agent-3d>` web component) render entirely on the
visitor's own device: the 3D model, its rig and its animation clip library
already live in the browser. `ThreeWsAvatarProcessor` never synthesizes video
or audio of its own. Instead it taps the TTS and user-turn frames already
flowing through your pipeline and republishes them as small JSON messages
over the active transport's data channel:

```json
{"type": "transcript", "text": "Hi, how can I help today?"}
{"type": "gesture", "name": "wave"}
{"type": "speech_started"}
{"type": "speech_ended", "transcript": "what can you do"}
```

Point your frontend at
[`<agent-3d voice="livekit">`](https://github.com/nirholas/three.ws/blob/main/src/element.js)
(or any embed that loads
[`src/runtime/livekit-voice.js`](https://github.com/nirholas/three.ws/blob/main/src/runtime/livekit-voice.js)),
which already parses this message shape over LiveKit's data channel. Any
transport whose Pipecat implementation routes `OutputTransportMessageFrame`/
`OutputTransportMessageUrgentFrame` to a real data channel (LiveKit, Daily)
works the same way.

## Installation

```bash
pip install pipecat-threews
```

## Usage with a Pipecat Pipeline

Add `ThreeWsAvatarProcessor()` after your TTS service and before
`transport.output()`, so it observes both the assistant's `TTSTextFrame`s and
the user's `UserStartedSpeakingFrame` / `UserStoppedSpeakingFrame` /
`TranscriptionFrame`s on their way out:

```python
from pipecat.pipeline.pipeline import Pipeline
from pipecat_threews import ThreeWsAvatarProcessor

pipeline = Pipeline(
    [
        transport.input(),
        stt,
        context_aggregator.user(),
        llm,
        tts,
        ThreeWsAvatarProcessor(),
        transport.output(),
        context_aggregator.assistant(),
    ]
)
```

No API key, account or environment variable is required: the processor reads
state from frames already in your pipeline and republishes it as motion data
on whatever room or call the transport is already connected to.

**Your TTS service must be constructed with `push_start_frame=True` and
`push_stop_frames=True`.** `ThreeWsAvatarProcessor` buffers `TTSTextFrame`
text between the `TTSStartedFrame`/`TTSStoppedFrame` pair and publishes on
`TTSStoppedFrame`. Pipecat's `TTSService` base class defaults both flags to
`False`, so a TTS service built without them never emits a `TTSStoppedFrame`
and the processor silently never publishes. See `examples/avatar_bot.py`'s
`EspeakTTSService` for the correct construction.

### How it decides what to show

- **Lip sync** comes from every finished assistant turn: the full text is
  sent once (buffered between `TTSStartedFrame` and `TTSStoppedFrame`), and
  the browser times it into visemes the same way it already does for every
  other voice path in three.ws (`src/runtime/lipsync.js`), so there is
  nothing provider specific for the browser to learn.
- **Gestures** are a best-effort read of that same text
  (`pipecat_threews.gesture_for_text`): a greeting or farewell triggers
  `wave`, an agreement triggers `nod`, a disagreement triggers `shrug`. A
  miss just means no gesture fires, never a wrong one.
- **Listening pose** comes from `UserStartedSpeakingFrame` /
  `UserStoppedSpeakingFrame`, with the turn's last finalized
  `TranscriptionFrame` (or, if none has arrived yet, the latest
  `InterimTranscriptionFrame` seen while the user was speaking) attached to
  the `speech_ended` message.

## How to run the example

[`examples/avatar_bot.py`](examples/avatar_bot.py) is a complete,
runnable foundational example: a bot that joins a LiveKit room and speaks a
scripted demo sequence through a real local `espeak-ng` text-to-speech
service (no cloud TTS, no API keys), with `ThreeWsAvatarProcessor` wired in
to publish the matching transcript and gesture data.

1. Install `espeak-ng` (`apt install espeak-ng` or equivalent).
2. Run a local, open-source LiveKit server:

   ```bash
   docker run --rm -p 7880:7880 -p 7881:7881 -p 7882:7882/udp \
     -e LIVEKIT_KEYS="devkey: devsecret" \
     livekit/livekit-server --dev --bind 0.0.0.0
   ```

3. Install this package and its example dependencies:

   ```bash
   pip install -e ".[dev]"
   ```

4. Run the bot:

   ```bash
   LIVEKIT_URL=ws://localhost:7880 \
   LIVEKIT_API_KEY=devkey \
   LIVEKIT_API_SECRET=devsecret \
   LIVEKIT_ROOM_NAME=pipecat-threews-demo \
   python examples/avatar_bot.py
   ```

5. Join `pipecat-threews-demo` with any LiveKit client (or three.ws's own
   `<agent-3d voice="livekit">` pointed at the same server) to hear the bot
   speak and watch the avatar data arrive on the room's data channel.

## Grok Voice realtime (speech to speech)

Pipecat already ships a Grok Voice realtime service,
`pipecat.services.xai.realtime.llm.GrokRealtimeLLMService`: the caller's
audio goes straight to xAI's speech-to-speech model and its spoken reply
comes straight back, with no STT or TTS service in the pipeline. Put
`ThreeWsAvatarProcessor` right after it, and its `user_transcript_tap()`
right before it, and the avatar gets the same transcript, gesture and
listening data as with a cascade pipeline:

```python
from pipecat.pipeline.task import PipelineParams, PipelineTask
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import LLMContextAggregatorPair
from pipecat.services.xai.realtime import events
from pipecat.services.xai.realtime.llm import GrokRealtimeLLMService
from pipecat_threews import ThreeWsAvatarProcessor

llm = GrokRealtimeLLMService(
    api_key=os.environ["XAI_API_KEY"],
    settings=GrokRealtimeLLMService.Settings(
        session_properties=events.SessionProperties(
            voice="eve",
            instructions="...",
            audio=events.AudioConfiguration(
                input=events.AudioInput(
                    format=events.PCMAudioFormat(rate=16000),
                    # Streams the caller's words while they speak.
                    transcription=events.InputAudioTranscription(model="grok-transcribe"),
                )
            ),
        ),
    ),
)
aggregators = LLMContextAggregatorPair(LLMContext())
avatar = ThreeWsAvatarProcessor()
pipeline = Pipeline(
    [
        transport.input(),
        aggregators.user(),
        avatar.user_transcript_tap(),  # Grok sends the caller's words upstream
        llm,
        avatar,
        transport.output(),
        aggregators.assistant(),
    ]
)
task = PipelineTask(pipeline, params=PipelineParams(audio_in_sample_rate=16000))
```

Why each piece is there:

- **No TTS flags to set.** The realtime service pushes its own
  `TTSStartedFrame` / `TTSStoppedFrame` around every spoken reply. It streams
  the transcript slightly ahead of the audio, so a reply's opening words
  arrive before `TTSStartedFrame`; the processor buffers them (and drops a
  reply cut off by a barge-in), so the published transcript is the whole
  reply.
- **`user_transcript_tap()` before the service.** Grok pushes the caller's
  transcription (`InterimTranscriptionFrame`, `TranscriptionFrame`)
  *upstream*, back towards the user aggregator, so a processor after the
  service never sees it. Without the tap every `speech_ended` carries an
  empty `transcript`. Cascade pipelines do not need the tap.
- **`grok-transcribe`.** Without it xAI sends the caller's transcript only
  after the turn has ended, after `speech_ended` has gone out. With it,
  interim text streams while they speak and `speech_ended` carries it. If
  you set `audio.input`, set its `format` too, at the pipeline's
  `audio_in_sample_rate`: the service only fills in a format when
  `audio.input` is missing, and without one xAI falls back to its 24 kHz
  default while Pipecat sends 16 kHz.
- User turns come from Grok's server-side voice activity detection, which
  the user context aggregator resolves into `UserStartedSpeakingFrame` /
  `UserStoppedSpeakingFrame`.

### Run it locally

[`examples/grok_realtime_bot.py`](examples/grok_realtime_bot.py) is the
runnable version over a LiveKit room. It needs `XAI_API_KEY` and a LiveKit
server; this one is reachable from this machine only:

```bash
docker run --rm -p 127.0.0.1:7880:7880 -p 127.0.0.1:7881:7881 \
  -p 127.0.0.1:7882:7882/udp livekit/livekit-server \
  --dev --bind 0.0.0.0 --node-ip 127.0.0.1    # key devkey, secret "secret"

pip install -e ".[grok]"
export XAI_API_KEY=...    # from your shell or a secrets manager, never the repo
LIVEKIT_URL=ws://127.0.0.1:7880 LIVEKIT_API_KEY=devkey \
  LIVEKIT_API_SECRET=secret LIVEKIT_ROOM_NAME=grok-avatar \
  GROK_VOICE=eve python examples/grok_realtime_bot.py
```

Join `grok-avatar` from a page with `<agent-3d voice="livekit">` (or any
LiveKit client). The bot greets the first participant and ends the pipeline,
closing the Grok session, when that participant leaves.

### Models, voices and cost

- **Endpoint and model:** the service connects to
  `wss://api.x.ai/v1/realtime?model=grok-voice-latest`. `grok-voice-latest`
  is an alias for `grok-voice-3.0` (what `session.created` reports);
  `grok-voice-2.0` is deprecated.
- **Voices:** `GET https://api.x.ai/v1/tts/voices` lists them (28 on
  2026-12-19, lowercase ids such as `eve`, `ara`, `rex`, `sal`, `leo`).
  The realtime API accepts any case, but **an unknown voice id is not an
  error**: the session silently speaks as Ara.
- **Cost:** $0.08 per minute of session ($4.80 an hour) plus $0.004 per text
  input ([docs.grok.com/docs/models](https://docs.grok.com/docs/models)).
  The meter runs while the socket is open, idle or not, which is why the
  example ends the pipeline when the visitor leaves; before 2026-12-19 it
  kept the session open in the empty room until the process was stopped.
  `response.done` reports zero tokens, so there is no per-session cost to
  read back from the API.

### What the avatar receives, measured

Live runs on 2026-12-19 (the example against a local `livekit-server`, a
scripted visitor speaking a recorded question): every reply's `transcript`
arrived between 0.5 s before and 0.4 s after its first audio, `gesture`
with it, and `speech_ended` about 1.2 s after the caller stopped, carrying
their full sentence ("What is the tallest mountain in the world?"). A
function tool registered on the service (`get_weather`) round-tripped, and
the spoken preamble and the answer each reached the avatar as their own
`transcript`.

Known limits: the processor publishes the reply text in one message, so the
browser times the talking animation from the text's length, not the audio's
syllables; and when the caller talks over the avatar, the cut-off reply is
dropped rather than published.

The browser side can also talk to Grok Voice directly, without a bot
process: `<agent-3d voice-provider="grok-realtime">` (see
[docs/voice-grok.md](../../../docs/voice-grok.md)).

## RTVI apps (Pipecat's browser SDK)

Pipecat's own browser SDK, `@pipecat-ai/client-js`, only surfaces messages
that carry the RTVI label, so the raw data-channel messages above never
reach an RTVI app's page. For those apps, construct the processor in RTVI
mode:

```python
ThreeWsAvatarProcessor(message_format="rtvi")
```

Every payload is then sent as an `RTVIServerMessageFrame` with a `source`
field, and arrives in the page through `onServerMessage`:

```js
client.on("serverMessage", (data) => {
  if (data.source !== "threews.avatar") return;
  if (data.type === "gesture") avatar.play(data.name);
});
```

This is how [`integrations/nvidia/nemotron-voice-agent`](../../nvidia/nemotron-voice-agent)
gives NVIDIA's Nemotron Voice Agent blueprint a three.ws face.

## Pipecat version compatibility

Tested with Pipecat v1.15.0 (the version NVIDIA's Nemotron Voice Agent
blueprint pins) and v1.18.0. The Grok Voice realtime path was run live on
v1.19.0 (2026-12-19). That release warns that `PipelineTask` and
`PipelineRunner`, which the examples use, are deprecated in favor of
`PipelineWorker` / `WorkerRunner` and go away in Pipecat 2.0.

## License

Apache-2.0, matching the three.ws monorepo this package ships inside. See
the repository [LICENSE](../../../LICENSE). Apache-2.0 is a permissive
OSI-approved license and satisfies Pipecat's community-integration
requirement of "a permissive license (BSD-2 like Pipecat, or equivalent
open source terms)".
