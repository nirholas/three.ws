# Nemotron Voice Agent with a three.ws face

NVIDIA's [Nemotron Voice Agent blueprint](https://github.com/NVIDIA-AI-Blueprints/nemotron-voice-agent)
is a real-time voice agent: you talk, it answers out loud. It has no face. This
directory is an overlay that gives it one. You apply it to an untouched copy of
the blueprint. The agent then speaks through a three.ws 3D avatar that renders in
the listener's own browser tab. The avatar's mouth follows the audio the
listener hears, and it waves or nods when the reply calls for it. There is
nothing to install on the viewer's side and no render server.

Tested against blueprint `v2.4.0` (commit `541130eefcac5a4163c65442c20a1e493e3dad07`,
Pipecat 1.15.0) on NVIDIA's hosted endpoints, 2026-12-08. three.ws integrates
with the blueprint; it is not part of three.ws production, and the NVIDIA
models it calls are under evaluation for the platform.

## Prerequisites

- `git`, Python 3 and [uv](https://docs.astral.sh/uv/getting-started/installation/).
- An NVIDIA API key from build.nvidia.com (`nvapi-...`). The blueprint's
  `cloud` recipe calls NVIDIA's hosted ASR, LLM and TTS, so **no GPU is
  needed** on the machine that runs it.
- A browser with a microphone. The page must be opened from `http://127.0.0.1`
  or `http://localhost`, or over HTTPS. Browsers only grant the microphone to
  those origins.
- For the measurement harness only: Node 20+ and Playwright with Chromium
  (both already present in a three.ws checkout).

## One command

From a three.ws checkout:

```bash
NVIDIA_API_KEY=nvapi-... integrations/nvidia/nemotron-voice-agent/scripts/start.sh
```

[`scripts/start.sh`](scripts/start.sh) does the following:

1. Clones the blueprint at `v2.4.0` into `./nemotron-voice-agent`, unless a
   checkout is already there. Pass another directory as the first argument to
   use that one.
2. Installs the blueprint's locked dependencies (`uv sync --locked`).
3. Applies the overlay with [`scripts/apply.py`](scripts/apply.py).
4. Starts the blueprint's own server, `nva-pipecat`, on `127.0.0.1:7860` with
   the `threews-face` example selected. It serves plain HTTP.
5. Serves the face page and prints its URL, by default
   `http://127.0.0.1:8765/?server=http://127.0.0.1:7860`.

Open that URL, press **Connect and talk** and allow the microphone. The agent
greets you first and the avatar waves. Ctrl-C stops both servers.

`PORT`, `WEB_PORT` and `BLUEPRINT_REF` override the defaults. You can also keep
the key in the blueprint's own `.env` instead of the environment.

### What the overlay changes

| Blueprint path | Change |
| --- | --- |
| `src/nemotron_voice_agent/pipecat/examples/threews_face/` | Added: [`overlay/threews_face/`](overlay/threews_face) (the pipeline module and its prompt) |
| `examples_registry.yaml` | One entry, `threews-face`, appended between marker comments ([`overlay/registry-block.yaml`](overlay/registry-block.yaml)) |
| `.venv` | `pipecat-threews` installed. It comes from `integrations/pipecat/pipecat-threews` in a three.ws checkout, otherwise from PyPI (`>=0.2.1`) |

No other blueprint file is touched. `apply.py` is idempotent, and
`apply.py --remove <blueprint>` returns the checkout to the tag.

## Choose an avatar

Any humanoid GLB works. three.ws maps Mixamo, VRM, Avaturn and other
skeletons onto its own clips, and drives the mouth through
whatever mouth shapes the model ships (ARKit blendshapes, VRM vowels, Oculus
visemes).

| How | Example |
| --- | --- |
| A GLB URL in the address bar | `?avatar=https://three.ws/avatars/default.glb` |
| A three.ws agent id | `?agent=<agent id>` (the agent's own body) |
| The **Avatar** card on the page | Paste a URL or an agent id, then press **Use** |
| A file on your computer | **Open a GLB from this computer**. The file stays in the browser |

A URL that cannot be loaded, for example because it does not exist or its
server sends no CORS headers, falls back to the default avatar. The page then
says which URL failed.

## How it works

```
microphone ──WebRTC──> nva-pipecat (blueprint, unmodified core)
                         Nemotron ASR Streaming ─> Nemotron LLM ─> Magpie TTS
                                                                     │
                                         ThreeWsAvatarProcessor  <───┘  (pipecat-threews)
                                           │ RTVI server messages: reply text, gesture,
                                           │ user turn start/end   (no audio is touched)
browser page <──WebRTC audio + data channel┘
  <agent-3d>.lipSyncFrom(AnalyserNode on the bot's audio track)  -> mouth
  RTVI "gesture" / "transcript" messages                         -> wave, nod, captions
```

- **No fork.** The blueprint's Generic Assistant builds its pipeline from the
  name `Pipeline` in its own module. The overlay rebinds that name to
  `FacePipeline`, which adds the avatar processor right after the TTS service.
  It does so only while a `threews-face` session is being built: a
  `ContextVar` is set by the example's `bot()`. A Generic Assistant session in
  the same server builds exactly the pipeline it always did.
- **The mouth follows the audio the listener hears.** The page reads the
  bot's WebRTC audio track itself, so the avatar cannot drift from the voice
  because of a server clock. The processor only adds cues: what the agent
  said, and whether to wave, nod or shrug.
- **The page** ([`web/`](web)) uses Pipecat's own browser client
  (`@pipecat-ai/client-js` 1.16.0 with the small-webrtc transport 1.11.2) and
  `<agent-3d>` from the three.ws CDN `1.5` channel. It needs no build step.

## Measured on 2026-12-08

All numbers are from real sessions against NVIDIA's hosted endpoints. The
caller was Magpie TTS speaking 35 questions (`scripts/questions.txt`) through
Chromium's fake microphone. The face page was rendered on a Tesla T4 through
ANGLE and Vulkan by [`scripts/measure-sync.mjs`](scripts/measure-sync.mjs).

**Audio-to-mouth offset.** A positive value means the mouth trails the sound
the listener hears. Each value is the cross-correlation lag between the bot's
audio level and the applied mouth weights, per utterance.

| Profile | Mouth lead | Utterances | Median | p95 | FPS idle / in call |
| --- | --- | --- | --- | --- | --- |
| Laptop (1440x900) | none | 32 | 297 ms | 476 ms | 60.0 / 58.0 |
| Laptop (1440x900) | `?mouthLead=200` | 32 | 31.7 ms | 381.4 ms | 56.0 / 59.5 |
| Laptop (1440x900) | `?mouthLead=250` | 32 | -51.5 ms | 145.4 ms | 60.0 / 59.5 |
| Phone (390x844, DPR 3, CPU 4x throttled) | none | 33 | 268 ms | 558 ms | 58.8 / 53.6 |

The avatar's mouth trails its input by roughly 300 ms, because `<agent-3d>`
smooths mouth weights toward their target every frame. The offset is the same
on both profiles, so it is a property of the player and not of the device.
`?mouthLead=<ms>` holds the bot's audio back by that many milliseconds and
leaves the mouth alone. With 250 ms, the mouth arrives within a frame or two
of the sound. At 200 ms the median is close too, but the tail is not: a few
utterances still trail by about 400 ms, so 250 is the value to use. The cost
is 250 ms of extra voice-to-voice latency, so the default is off.

**Latency the face adds.** The blueprint reports voice-to-voice latency itself.
We ran its benchmark (`benchmarking_tools/scaling-perf/benchmark.py`, RTVI
protocol) against the unmodified Generic Assistant and against `threews-face`
in the same process, interleaved over 4 rounds of 150 s each:

| Pipeline | Turns | Median | p95 |
| --- | --- | --- | --- |
| Generic Assistant (unmodified) | 39 | 1.751 s | 3.745 s |
| `threews-face` | 48 | 1.425 s | 2.929 s |

The difference is hosted-endpoint noise, and it runs in the face's favor. The
processor itself costs 26.5 microseconds per 20 ms audio frame, measured with
the fixtures below. It adds no measurable latency. A single unmodified
baseline run on this machine measured 15 turns: median 1.358 s, p95 2.048 s.

**In the browser** the blueprint's own latency metric during the face runs was:
- laptop: median 0.894 s, p95 1.351 s (n = 46);
- phone: median 0.904 s, p95 1.030 s (n = 35).

Its server-side breakdown at baseline:
- ASR time to first byte: 0.38 s;
- LLM time to first byte: 0.27 s;
- TTS time to first audio: 0.28 s.

## Recorded conversation

A 50 second capture of a real session. It was recorded by the page's own
**Record clip** button, which captures the avatar canvas and both voices, with
no mouth lead. It is stored privately at
`gs://three-ws-datasets/nvidia/voice-agent-face/2026-12-08/clip.webm`
(10.7 MB, VP9/Opus, sha256 `062aef5fe27dd75ce9c32b7e5937a2d6eb2d85c7d93598c88dbd93a26604439d`).
Its transcript sits beside it as `transcript.txt`. The transcript was produced
by Nemotron ASR Streaming over the clip's own audio:

| s | Speaker | Words |
| --- | --- | --- |
| 0.5 | Agent | "...it's great [to meet you. How can I help you today?]" |
| 1.7 | Caller | "[Hi there,] what can you help me with?" |
| 4.2 | Agent | "I'm happy to assist with many topics. I can answer questions, provide information, help with creative projects, or just chat about various subjects." |
| 13 | Caller | "What is the capital of France?" |
| 15.4 | Agent | "Paris is the capital of France." |
| 24.2 | Caller | "Give me one tip for sleeping better." |
| 27.0 | Agent | "Try keeping your bedroom cool and dark." |
| 36.2 | Caller | "How far away is the moon?" |
| 39.4 | Agent | "On average, the moon is about 238,855 miles away from Earth." |
| 47.6 | Caller | "What is a good name for a black cat?" |

## Verify a setup

```bash
integrations/nvidia/nemotron-voice-agent/scripts/verify.sh
```

[`scripts/verify.sh`](scripts/verify.sh) works on a fresh temporary
directory:

1. Clones the blueprint and applies the overlay twice, which proves it is
   idempotent.
2. Checks that `examples_registry.yaml` is the only tracked file that changed.
3. Lints the module with the blueprint's own ruff settings.
4. Runs the overlay tests inside the blueprint's environment.
5. With `NVIDIA_API_KEY` set, starts the server and opens a real
   `threews-face` session.
6. Removes the overlay and checks the tree is back at the tag.

It ends with `verify.sh: PASS`.

## Tests

- [`tests/test_threews_face.py`](tests/test_threews_face.py) has 10 tests, run
  by `verify.sh` inside the blueprint's venv. They cover:
  - where the processor is inserted;
  - session isolation;
  - the prompt fallback;
  - the RTVI messages for a real turn;
  - that every audio frame passes through byte for byte.

  The audio comes from real Magpie TTS fixtures in
  [`tests/fixtures/`](tests/fixtures).
- In the three.ws repository, run with `npx vitest run <file>`:
  - `tests/nvidia-voice-agent-face-sync.test.js`: the offset analysis
    recovers a known delay from the Magpie fixtures.
  - `tests/nvidia-voice-agent-face-device-error.test.js`: microphone errors
    are shown, not swallowed.
  - `tests/nvidia-voice-agent-face-transcript.test.js`: the transcript log
    merges turns and never scrolls the page.

## Measure it yourself

```bash
cd nemotron-voice-agent   # the blueprint checkout
uv run --no-sync python ../integrations/nvidia/nemotron-voice-agent/scripts/make-questions.py ./questions
node ../integrations/nvidia/nemotron-voice-agent/scripts/measure-sync.mjs \
  --page http://127.0.0.1:8765/ --server http://127.0.0.1:7860 \
  --dataset ./questions --profile laptop --min-utterances 32 --out laptop.json
```

`--profile phone` emulates a 390x844 DPR 3 touch device with the CPU
throttled 4x. `--adapter hardware` renders on the host GPU; the default,
SwiftShader, renders in software. `--mouth-lead <ms>` measures a lead, and
`--clip out.webm --clip-seconds 45` records a capture.

## Troubleshooting

Every entry below was hit while building this.

| Symptom | Cause and fix |
| --- | --- |
| `[Errno 99] error while attempting to bind on address ('::1', 7860, 0, 0): cannot assign requested address` | `nva-pipecat` binds `localhost`, which resolves to IPv6 first on hosts without IPv6. Pass `--host 127.0.0.1`, as `start.sh` does. |
| The page says the server is unreachable, or the browser shows a certificate error | The blueprint serves HTTPS with a self-signed certificate by default. Start it with `PIPELINE_TLS=false` for the page, as `start.sh` does. Or open `https://127.0.0.1:7860/health` once and accept the certificate. |
| The blueprint's `benchmark.py` cannot connect | That benchmark speaks TLS. Keep `PIPELINE_TLS` at its default (true) for benchmark runs, and pass `--insecure`. |
| The agent answers, but the avatar does not move its mouth, and the page says "This avatar cannot lip sync" | The `<agent-3d>` build has no `lipSyncFrom()`. It landed after the immutable `1.5.2` build. Load the `1.5` channel (`https://three.ws/agent-3d/1.5/agent-3d.js`), as `web/index.html` does. |
| The server exits at startup with `RuntimeError: selection 'threews-face' must be 'all' or a known example id` | The overlay is not applied to that checkout. Run `uv run --no-sync python <this dir>/scripts/apply.py <blueprint>`, then start it again. |
| Captions run sentences together ("Hello!I'm Nemotron") | `pipecat-threews` older than 0.2.1. Magpie emits one text frame per sentence with no space between them. Install 0.2.1 or newer (`apply.py` does). |
| The first reply of a fresh server takes several seconds | The first session warms up the hosted TTS and ASR functions. Later turns run at the numbers above. |
| `make-questions.py` has nothing to speak, or the harness finds no dataset | The dataset is generated, not shipped. Run `make-questions.py ./questions` first. It needs the key. |
| "Showing the default avatar instead" | The avatar URL failed to load: a 404, or a host without CORS headers. Use a URL that sends `Access-Control-Allow-Origin`, or open the file from your computer. |
| The frame rate reads 3 to 10 fps in a headless or remote browser | WebGL is falling back to software (SwiftShader). Measure frame rate on a machine with a GPU, or with `--adapter hardware`. |
| "Microphone blocked", "No microphone found" or "Microphone in use" | The browser refused the microphone. Pipecat still connects in that case, so the page ends the call and says why. Allow the microphone for the page's origin, then connect again. |
| On a phone the mouth stops after the first few turns | Fixed in this page. The transcript used `scrollIntoView`, which scrolled the whole page and pushed the avatar off screen, and the viewer pauses rendering off screen. The log now scrolls itself only. If you embed `<agent-3d>` in your own page, keep it on screen while the agent speaks. |

## Licenses

- **The blueprint:** source code under Apache-2.0, documentation and assets
  under CC-BY-4.0 (its `LICENSE`). This overlay is Apache-2.0.
- **Nemotron ASR Streaming** (`nvidia/nemotron-speech-streaming-en-0.6b`): "Use
  of the model is governed by the NVIDIA Open Model License Agreement". "This
  model is ready for commercial/non-commercial use."
- **Magpie TTS Multilingual** (`nvidia/magpie_tts_multilingual_357m`): "Use of
  this model is governed by the NVIDIA Open Model License Agreement." "This
  model is ready for commercial use."
- **Nemotron 3.5 Lightning 30B A3B** (`nvidia/nemotron-3.5-lightning-30b-a3b`):
  "Use of this model is governed by the OpenMDW-1.1 model license." "This
  model is ready for commercial use."

The hosted endpoints run on your own NVIDIA API key, under its terms.
