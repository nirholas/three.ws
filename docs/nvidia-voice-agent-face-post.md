---
venue: NVIDIA Developer Forums
category: AI & Data Science > NVIDIA NIM > Models (where the approved posts live), or the blueprint's own category if one exists when the owner posts
account: nichxbt
suggested_title: "Giving the Nemotron Voice Agent blueprint a face: a browser avatar as a Pipecat overlay, with measured lip sync"
description: "How the Nemotron Voice Agent blueprint (v2.4.0, Pipecat) gets a 3D face that renders in the caller's browser, applied as an overlay with no fork, and what the measured audio-to-mouth offset, added latency and frame rate turned out to be. Measured against NVIDIA's hosted endpoints on 2026-12-08."
tags: [nim, nemotron, riva]
links_in_body: 2 (the blueprint repository, and our own browser digital-human topic on this forum). Repo paths are plain text on purpose; see the approval pattern in nvidia-visibility-map.md.
images: 0 (the 50 second capture at gs://three-ws-datasets/nvidia/voice-agent-face/2026-12-08/clip.webm is the one allowed image or clip, once the owner publishes it)
status: draft, not posted. Posting is the owner's step.
---

# Giving the Nemotron Voice Agent blueprint a face: a browser avatar as a Pipecat overlay, with measured lip sync

I build three.ws, an open-source platform for talking 3D characters that render
in a browser tab. My last post here was about
[streaming Audio2Face-3D onto whatever rig the visitor brought](https://forums.developer.nvidia.com/t/a-digital-human-in-a-browser-tab-streaming-audio2face-3d-onto-whatever-rig-the-visitor-brought/383953).
This one starts from the other end. NVIDIA already publishes a complete
real-time voice agent, the
[Nemotron Voice Agent blueprint](https://github.com/NVIDIA-AI-Blueprints/nemotron-voice-agent).
When I looked at the blueprint catalog it had no face and no avatar
blueprint. I wanted to know how little code it takes to give that agent a face
the caller sees in their own browser, without forking the blueprint, and what
the lip sync actually measures once it is done.

The short answer:
- One Python module, one registry entry and one static web page.
- The mouth trails the voice by about 300 ms out of the box. That comes from
  our player, not from the blueprint, and an opt-in audio lead brings it to
  within a frame or two.
- The face adds no latency I could measure to the blueprint's own
  voice-to-voice number.

Everything below is in the three.ws repository at
integrations/nvidia/nemotron-voice-agent.

## What the blueprint is

I read the repository before building anything, since the plan I had written
beforehand guessed at most of this. At v2.4.0 (commit 541130ee), the
blueprint looks like this:

- **Framework:** Pipecat 1.15.0. One server, `nva-pipecat`, serves
  `/api/start` and Pipecat's small-webrtc transport.
- **Speech in:** Nemotron ASR Streaming English, a cache-aware FastConformer
  RNNT, on an NVCF gRPC function.
- **Thinking:** `nvidia/nemotron-3.5-lightning-30b-a3b` on the NIM chat
  endpoint, with thinking disabled.
- **Speech out:** Magpie TTS Multilingual, voice Aria, also over NVCF gRPC.
- **Deployment:** a `cloud` recipe that reaches all three through hosted
  endpoints with one `nvapi-` key, so no GPU is needed. There is also a local
  recipe that runs the NIMs on your own GPUs.
- **Extension point:** examples. Each is a module with a `bot()` entry point,
  listed in `examples_registry.yaml`. The default is the Generic Assistant.

So the blueprint already has the right shape: a cascade, an output transport
the browser joins over WebRTC, and a documented place to add an example.

## Baseline first

Before adding anything I ran the blueprint untouched, on the hosted
endpoints, and pointed its own benchmark
(benchmarking_tools/scaling-perf/benchmark.py, RTVI protocol) at it. Over 15
turns, voice-to-voice latency was:
- median 1.358 s;
- p95 2.048 s.

The server-side metrics at the median were:
- ASR time to first byte: 0.38 s;
- LLM time to first byte: 0.27 s;
- TTS time to first audio: 0.28 s.

That number is the bar the face has to leave alone.

## The overlay

The constraint I set was no edits to the blueprint's own files, so a reader
can apply the example to a clean checkout and remove it again. The result has
three parts.

**A new example module.** It is about 120 lines of Python, copied into
`examples/threews_face/`. It does not copy the Generic Assistant. It
calls it. The Generic Assistant builds its pipeline from the name `Pipeline`
in its own module, so the overlay rebinds that name to a `Pipeline` subclass.
The subclass inserts one processor directly after the TTS service. It does
that only while a face session is being built: a `ContextVar` is set by the
example's own `bot()` and reset when it returns. A Generic Assistant session
in the same server process builds exactly the pipeline it always did. A test
pins that, because monkeypatching a module name is the kind of thing that
quietly breaks the neighbor.

**One registry entry.** `threews-face` is appended between marker comments,
with the same service lists as the Generic Assistant and its own prompt. The
prompt tells the agent it is speaking through a face, so it greets with a
wave and keeps replies short. A small apply script does the copy, the append
and the plugin install. It is idempotent, and `--remove` returns the checkout
to the tag. The verify script proves both on a fresh clone:
1. apply twice;
2. check that `examples_registry.yaml` is the only tracked file that changed;
3. lint the module with the blueprint's own ruff settings;
4. run the tests in the blueprint's venv;
5. open a live session;
6. remove the overlay and compare the tree against the tag.

**A static web page.** It uses Pipecat's own browser client
(`@pipecat-ai/client-js` with the small-webrtc transport) and our
`<agent-3d>` web component from a CDN. It has no build step. It joins the
same `/api/start` the blueprint's own client uses.

## Where the face gets its signal

This was the design decision that mattered most. A voice agent's audio leaves
the pipeline as WebRTC frames, and there are two ways to drive a face from it.

1. **Compute the animation on the server** (Audio2Face-3D, visemes, anything)
   and send it next to the audio. Then the face and the voice travel on two
   paths with two jitter buffers, and you spend the rest of the project
   aligning clocks.
2. **Drive the face from the audio the browser is already playing.** The page
   puts an `AnalyserNode` on the bot's incoming WebRTC track and hands it to
   the avatar (`agent3d.lipSyncFrom(analyser)`). The avatar turns its
   spectrum into visemes for whatever mouth shapes the model ships: ARKit
   blendshapes, VRM vowels or Oculus visemes.

I took the second. The face cannot drift from the voice because of a server
clock, because there is only one clock.

The server-side processor (`ThreeWsAvatarProcessor` from our Pipecat plugin)
still has a job. It passes every frame through untouched, and a test checks
that byte for byte with real Magpie audio. It republishes three things as
RTVI server messages tagged `source: "threews.avatar"`:
- the finished reply text;
- the gesture the text implies (wave, nod or shrug);
- the caller's turn start and end, so the avatar can switch to a listening
  pose.

Pipecat's browser client drops server messages without the RTVI label. The
plugin had to grow an RTVI message mode for this, which shipped as 0.2.0.

One Magpie detail showed up in the transcripts. Magpie emits one text frame
per sentence with no separating space, so the first captions read
"Hello!I'm Nemotron". The plugin now joins sentence frames with a space and
leaves word-level frames, which carry their own spaces, alone (0.2.1). The
test fixtures are real Magpie output, synthesized through the same hosted
function the blueprint uses.

## How sync was measured

I did not want to judge sync by eye, so the repository has a harness
(scripts/measure-sync.mjs). It works like this:

1. Chromium's fake microphone plays spoken questions, which are Magpie's
   Jason voice so the caller never sounds like the agent.
2. The agent hears a real voice and answers through Magpie.
3. On every animation frame, the harness samples two things in the page: the
   RMS of the bot's audio straight off the WebRTC track, and the mouth morph
   weights the avatar actually applied.
4. Each bot utterance is cut out of the audio level, and a cross-correlation
   finds the lag that best aligns mouth to audio.
5. The output latency the browser reports is subtracted, so a positive
   offset means the mouth trails the sound the listener hears.

Utterances with no clear correlation peak are rejected and counted, not
silently averaged in. The page ran on a Tesla T4 through ANGLE and Vulkan,
with two profiles:
- a laptop at 1440x900;
- a phone at 390x844, DPR 3, touch, with the CPU throttled 4x through the
  DevTools protocol.

## The numbers

Measured 2026-12-08, against hosted endpoints, at least 32 utterances per
run:

| Profile | Audio lead | Median offset | p95 | FPS idle / in call |
| --- | --- | --- | --- | --- |
| Laptop | none | 297 ms | 476 ms | 60.0 / 58.0 |
| Laptop | 250 ms | -51.5 ms | 145.4 ms | 60.0 / 59.5 |
| Phone | none | 268 ms | 558 ms | 58.8 / 53.6 |

The blueprint's own voice-to-voice metric, read by the page during those
runs:
- laptop: median 0.894 s, p95 1.351 s;
- phone: median 0.904 s, p95 1.030 s.

**Added latency.** I ran the blueprint's benchmark against the unmodified
Generic Assistant and against the face example in the same server process,
interleaved over four rounds of 150 seconds each:

| Example | Median | p95 |
| --- | --- | --- |
| Generic Assistant | 1.751 s | 3.745 s (39 turns) |
| threews-face | 1.425 s | 2.929 s (48 turns) |

The face came out faster, which tells you how much of this is hosted-endpoint
variance. The processor itself costs 26.5 microseconds per 20 ms audio frame.
I read that as no measurable added latency, and I would not claim more.

**The 300 ms.** The offset is the same on both profiles, so it is not the
device. It comes from our player. `<agent-3d>` writes lip-sync weights as
morph targets and eases every morph toward its target at a rate of 4 per
second. That smoothing makes expressions look natural, but for a mouth it is
an exponential follower with a 250 ms time constant. The example exposes an
opt-in audio lead: the page holds the bot's audio back by N milliseconds and
leaves the mouth alone. At 250 ms the mouth lands within a frame or two of
the sound, at the cost of 250 ms of voice-to-voice latency. The right fix is
for live lip-sync weights to skip the easing. That change belongs to the
shared avatar player and goes through its own review. I expect it to bring
the default offset to roughly one or two frames plus analyser latency, and
will post the measured number when it lands.

## Two bugs worth passing on

**A refused microphone is silent.** Pipecat's browser client does not fail
`connect()` when the user blocks the microphone. It emits a `deviceError`
event and joins the call anyway. The agent greets a caller it will never
hear, and nothing on screen says why. If you build on the client SDK, listen
for `deviceError` before you call `connect()`. The page now ends the call and
says whether the microphone is blocked, missing or in use.

**On a phone, the mouth froze after about thirty seconds.** It took a probe
on the VM to see why. The transcript panel called `scrollIntoView` on each
new line, which on a narrow layout scrolled the whole page and pushed the
avatar off screen. The viewer pauses rendering when its canvas is off screen,
which is the right call for battery, so lip sync stopped. The first phone run
measured 2 of 67 utterances. The log now scrolls itself, never the page, and
the rerun measured 33 of 35. If you embed a talking avatar next to a growing
transcript, keep the avatar on screen.

## Licenses

- The blueprint's source is Apache-2.0, and its docs and assets are
  CC-BY-4.0.
- The Nemotron ASR Streaming and Magpie TTS Multilingual model cards both say
  "ready for commercial use" under the NVIDIA Open Model License.
- Nemotron 3.5 Lightning says the same under OpenMDW-1.1.

The example runs on the reader's own API key.

## Three things I would ask of the blueprint team

1. **A supported way to add a processor to an existing example.** Rebinding
   the `Pipeline` name works and is tested, but it depends on an
   implementation detail of the Generic Assistant. Something like an
   `extra_processors` list in a registry entry, with a position relative to
   `tts`, would let every observer, recorder or face plug in the same way.
2. **Word or phoneme timing from Magpie on the hosted function**, surfaced as
   an RTVI message. Driving a mouth from the spectrum works for any voice. An
   alignment track would let a client place visemes exactly, and I would
   measure the two against each other.
3. **Bind `127.0.0.1` by default, or say so in the error.** On a host without
   IPv6, `nva-pipecat` binds `localhost`, resolves `::1` and exits with
   `Errno 99`. `--host 127.0.0.1` fixes it, but a stranger's first run should
   not need to know that.

And one question: is a community example like this one something the
blueprint would take as a pull request into its `examples/`, or should it
stay an external overlay? I am happy either way, and the overlay is built so
that either works.
