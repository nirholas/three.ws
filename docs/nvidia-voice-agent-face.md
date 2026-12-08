# A three.ws face for NVIDIA's Nemotron Voice Agent

NVIDIA's Nemotron Voice Agent blueprint is a real-time voice agent built on
Pipecat. It hears the caller through Nemotron ASR, answers with a Nemotron
LLM, and speaks through Magpie TTS. It has no face. The example in
[`integrations/nvidia/nemotron-voice-agent/`](../integrations/nvidia/nemotron-voice-agent/README.md)
gives it one: a three.ws 3D avatar that renders in the caller's browser tab.
The avatar's mouth follows the agent's own audio, and it waves or nods when
the reply calls for it.

It is an overlay, not a fork. One command applies it to a clean checkout of
the blueprint and runs it on NVIDIA's hosted endpoints, so no GPU is needed.
three.ws integrates with the blueprint; it does not run in three.ws
production. The NVIDIA models it exercises are under evaluation for the
platform.

## At a glance

| | |
|---|---|
| **Blueprint** | `NVIDIA-AI-Blueprints/nemotron-voice-agent` `v2.4.0` (commit `541130ee`), Pipecat 1.15.0 |
| **Recipe** | `SERVICE_RECIPE=cloud`: hosted Nemotron ASR Streaming English, `nvidia/nemotron-3.5-lightning-30b-a3b`, Magpie TTS Multilingual (voice Aria) |
| **Plugin** | [`pipecat-threews`](../integrations/pipecat/pipecat-threews/README.md) 0.2.1, `ThreeWsAvatarProcessor(message_format="rtvi")` |
| **Browser** | `<agent-3d>` from the CDN `1.5` channel, `lipSyncFrom()` on the bot's WebRTC track; `@pipecat-ai/client-js` 1.16.0 with the small-webrtc transport |
| **Start** | `NVIDIA_API_KEY=nvapi-... integrations/nvidia/nemotron-voice-agent/scripts/start.sh` |
| **Verify** | `integrations/nvidia/nemotron-voice-agent/scripts/verify.sh` (fresh clone, apply twice, lint, tests, live session, remove) |
| **Tested** | 2026-12-08 |

## How the face gets into the pipeline

The blueprint registers examples in `examples_registry.yaml`, and each
example is a module with a `bot()` entry point. The overlay adds one example,
`threews-face`, and touches no other blueprint file:

1. `scripts/apply.py` copies `overlay/threews_face/` into the blueprint's
   `examples/` package. It appends the registry entry between marker
   comments and installs `pipecat-threews` into the blueprint's venv.
2. The module rebinds the name `Pipeline` in the Generic Assistant's module
   to `FacePipeline`. That subclass inserts a `ThreeWsAvatarProcessor` right
   after the TTS service, but only while a `threews-face` session is being
   built. A `ContextVar` set by the example's `bot()` marks those sessions.
   Generic Assistant sessions in the same server are unchanged, which a test
   pins.
3. The processor passes every frame through untouched. A test checks this
   byte for byte with real Magpie audio. It republishes three things as RTVI
   server messages tagged `source: "threews.avatar"`:
   - the reply text;
   - the gesture it implies (wave, nod or shrug);
   - the caller's turn start and end.
4. The page drives the mouth from an `AnalyserNode` on the bot's own WebRTC
   audio track (`agent3d.lipSyncFrom(analyser)`). It uses the RTVI messages
   for gestures, captions and the transcript.

Because the mouth reads the same audio the speaker plays, it cannot drift
from the voice because of a server clock.

## Measured numbers (2026-12-08)

Every number is from a real session against NVIDIA's hosted endpoints. The
caller was Magpie TTS (voice Jason) asking 35 questions through Chromium's
fake microphone. The page was rendered on a Tesla T4 through ANGLE and
Vulkan by `scripts/measure-sync.mjs`.

| Measure | Laptop profile | Phone profile |
| --- | --- | --- |
| Audio-to-mouth offset, no lead (median / p95) | 297 / 476 ms (n = 32) | 268 / 558 ms (n = 33) |
| Offset with `?mouthLead=200` (median / p95) | 31.7 / 381.4 ms (n = 32) | not measured |
| Offset with `?mouthLead=250` (median / p95) | -51.5 / 145.4 ms (n = 32) | not measured |
| Frame rate, idle / in call | 60.0 / 58.0 fps | 58.8 / 53.6 fps (p5 30.0) |
| Voice-to-voice, blueprint's own metric (median / p95) | 0.894 / 1.351 s (n = 46) | 0.904 / 1.030 s (n = 35) |
| Avatar ready after page load | 6.0 s | 4.1 s |

- The laptop profile is 1440x900 at DPR 1. The phone profile is 390x844 at
  DPR 3 with touch and the CPU throttled 4x through DevTools.
- The offset is the cross-correlation lag between the bot's audio level and
  the applied mouth weights, per utterance, minus the output latency. A
  positive value means the mouth trails the sound.

**Latency the face adds: none measurable.** The blueprint's own benchmark
(`benchmarking_tools/scaling-perf/benchmark.py`, RTVI) was run against the
unmodified Generic Assistant and against `threews-face`, interleaved over 4
rounds of 150 s:

| Pipeline | Median | p95 | Turns |
| --- | --- | --- | --- |
| Generic Assistant | 1.751 s | 3.745 s | 39 |
| `threews-face` | 1.425 s | 2.929 s | 48 |

The gap is hosted-endpoint noise, and it runs in the face's favor. The
processor costs 26.5 microseconds per 20 ms audio frame. A separate
unmodified baseline run measured 15 turns, median 1.358 s and p95 2.048 s.

**Why the mouth trails by about 300 ms.** `<agent-3d>` writes live lip-sync
weights as morph *targets*. Every frame, it eases each morph toward its
target at a rate of 4 per second (`src/agent-avatar.js`,
`_lerpMorphTargets(dt * 4.0)`). That is an exponential follower with a
250 ms time constant, so the mouth reaches each viseme about 250 ms after
the audio drives it. The
offset is the same on both profiles, so it comes from the player and not
from the device. The example's opt-in `?mouthLead=<ms>` delays the audio
instead, which costs that much voice-to-voice latency. The real fix is for
lip-sync weights to bypass the easing. That fix belongs in the shared avatar
player, so it is recorded as an owner decision and is not made here: the
avatar and lip-sync stack is consumed as it exists.

## Bugs found and fixed while building it

All three were fixed test-first.

- **Captions ran sentences together** ("Hello!I'm Nemotron"). Magpie emits
  one text frame per sentence with no separator. Fixed in `pipecat-threews`
  0.2.1.
- **A refused microphone was silent.** Pipecat's client does not fail
  `connect()` when the microphone is denied. It emits `deviceError` and joins
  a call in which the caller is never heard. The page now ends the call and
  says which of blocked, missing or in use applies
  (`web/device-error.js`, `tests/nvidia-voice-agent-face-device-error.test.js`).
- **On a phone the mouth froze after about 30 seconds.** The transcript
  called `scrollIntoView`, which scrolled the whole page and pushed the
  avatar off screen. The viewer pauses rendering off screen, so lip sync
  stopped: 2 of 67 utterances were measurable. The log now scrolls itself
  only (`web/transcript-log.js`,
  `tests/nvidia-voice-agent-face-transcript.test.js`). The rerun measured 33
  of 35.

## Evidence

- A 50 second capture of a real session, recorded by the page's Record
  button (avatar canvas plus both voices). It is stored privately at
  `gs://three-ws-datasets/nvidia/voice-agent-face/2026-12-08/clip.webm`,
  with `transcript.txt` beside it, transcribed by Nemotron ASR Streaming. It
  adds no NVIDIA logo or mark.
- The harness reports (`measure-sync.mjs --out`) list the WebGL renderer,
  every utterance's lag and correlation, the console messages and any failed
  requests. No run logged a page error or a failed request. The only console
  messages were Chromium's "GPU stall due to ReadPixels" performance notices
  from the viewer's one-time environment bake.

## Licenses relied on

- **The blueprint:** "This code is dual-licensed with documentation/skills/assets under the
  CC-BY-4.0 AND source code under Apache-2.0 license terms." The Apache-2.0
  grant covers the right "to reproduce, prepare Derivative Works of, publicly
  display, publicly perform, sublicense, and distribute the Work".
- **Nemotron ASR Streaming** (`nvidia/nemotron-speech-streaming-en-0.6b`):
  "Use of the model is governed by the NVIDIA Open Model License Agreement".
  "This model is ready for commercial/non-commercial use."
- **Magpie TTS Multilingual** (`nvidia/magpie_tts_multilingual_357m`): "Use of
  this model is governed by the NVIDIA Open Model License Agreement." "This
  model is ready for commercial use."
- **Nemotron 3.5 Lightning 30B A3B**
  (`nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16` card): "Use of this
  model is governed by the OpenMDW-1.1 model license." "This model is ready
  for commercial use."

## Related

- [Example README](../integrations/nvidia/nemotron-voice-agent/README.md):
  start, avatar choice, measurement and troubleshooting.
- [pipecat-threews](../integrations/pipecat/pipecat-threews/README.md): the
  Pipecat plugin.
- [Web component](./web-component.md): `<agent-3d>`, including
  `lipSyncFrom()`.
- [NVIDIA models](./nvidia-models.md): the platform's NVIDIA model catalog.
- [Build design](./nvidia/builds/876-voice-agent-face.md).
