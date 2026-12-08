# Multilingual talking avatar

One avatar repeats one line in every language our NVIDIA voice speaks. The
server translates the line, checks the translation by translating it back, and
voices it with an NVIDIA Magpie voice of that language. The face is then driven
from that audio: amplitude lipsync from the first sample, handing over to the
language's own Audio2Face-3D track when the face lane answers one. Spanish audio
gets Spanish mouth shapes, with no lip-sync repair after the fact.

- Demo: [/demos/multilingual-avatar](/demos/multilingual-avatar)
- Embed: the `speak-languages` attribute and the `speakIn()` method on
  [`<agent-3d>`](./web-component.md#speakinlanguage-text-opts)
- API: [`/api/tts/speak-in-language`](./api-reference.md#speak-a-line-in-another-language)
- Talk mode: the full-screen talk view has the same "say it in" switcher. It
  repeats the avatar's last reply.

Status: built and tested on the dev server on 2026-12-08. The API is not live
in production until the next `three-ws-api` deploy.

## Supported languages (live probes)

A language is offered only when every leg answered for it in a live probe. The
NVIDIA Magpie lane synthesized a native sentence with that language's own voice.
An NVIDIA Riva recognizer then transcribed the audio back as the sentence. The
probe also re-reads the voices the model lists per language. Re-run it with
`node scripts/nvidia-multilingual-probe.mjs`. The set lives in
[api/_lib/speak-languages.js](../api/_lib/speak-languages.js).

Probed 2026-12-08T07:10Z:

| Code | Language | Magpie tag | Default voice | Synthesis | Recognizer | Transcript chrF |
|---|---|---|---|---|---|---|
| en | English | en-US | Aria | 1787 ms | parakeet-ctc-1.1b | 87.1 |
| es | Español | es-US | Isabela | 636 ms | parakeet-1.1b-rnnt-multilingual | 97.8 |
| fr | Français | fr-FR | Louise | 732 ms | parakeet-1.1b-rnnt-multilingual | 90.1 |
| de | Deutsch | de-DE | Louise | 750 ms | parakeet-1.1b-rnnt-multilingual | 92.8 |
| it | Italiano | it-IT | Isabela | 733 ms | parakeet-1.1b-rnnt-multilingual | 89.6 |
| zh | 简体中文 | zh-CN | Louise | 868 ms | whisper-large-v3 | 60.3 |
| ja | 日本語 | ja-JP | Louise | 629 ms | parakeet-1.1b-rnnt-multilingual | 78.7 |
| hi | हिन्दी | hi-IN | Louise | 829 ms | parakeet-1.1b-rnnt-multilingual | 92.2 |
| vi | Tiếng Việt | vi-VN | Louise | 667 ms | whisper-large-v3 | 100 |

Mandarin's chrF is lower only because Whisper drops the punctuation. Its
transcript carries every character of the sentence.

**Reported by the model but not offered: Korean (ko-KR), Arabic (ar-XA),
Brazilian Portuguese (pt-BR).** The live model lists voices for them, but
`api/_lib/tts-nvidia.js` maps them to en-US, so an English voice would read a
Korean line. That file is the protected, working speech lane, so mapping them is
the owner's decision and is not made here. Until then the API refuses them with
`unsupported_language`, and the switcher never lists them.

Language codes are case-insensitive and accept a full locale (`es`, `es-MX`,
`ES_es`). Traditional Chinese (`zh-TW`, `zh-HK`, `zh-Hant`) is refused: the voice
is Mandarin and the translation route is Simplified.

## How a line is spoken

```
line + target language
   |
POST /api/tts/speak-in-language
   |-- translate   NVIDIA translation route for the locale (scripts/lib/i18n-nvidia-routes.json)
   |-- check       translate back with a second model and score chrF against the line;
   |               below the threshold: retry once with the models swapped, then refuse
   |-- speak       the Magpie lane, called exactly as /api/tts/speak calls it,
   |               with a voice the live model lists for that language
   |-- cache       keyed by line, languages, voice and kept words (memory, then object storage)
   |
translated text + WAV audio
   |
browser: <agent-3d>.speakAudio(audio)    amplitude lipsync from the first sample
         POST /api/a2f with that audio   the Audio2Face-3D track for this line,
                                         sampled at the audio clock, takes over the
                                         face when it lands
```

- **Never a wrong sentence.** A translation that fails the back-translation check
  is retried once with the translating and checking models swapped, and then refused with the score, the
  threshold and the back-translation. The avatar does not say it.
- **Never a silent fall back to English.** An unsupported language answers
  `unsupported_language` with the full supported set. The browser refuses a
  language the probe did not confirm before it sends any request.
- **Names and numbers survive.** Numbers, names in Latin-script lines and
  every word in `keep` (the demo keeps `three.ws`) are swapped for numbered
  placeholders before translation and restored afterwards. The model never sees
  them, so it cannot reword them, and a dropped or duplicated placeholder fails
  the line.
- **The face lanes are not reordered.** The browser calls `/api/a2f` as every
  talking avatar does, fallback included. While a line plays it waits up to
  1.5 s for the track (`FACE_WAIT_MS`). Once the lane has answered no track
  (down, or its own amplitude fallback), later lines start at once and still
  ask, so a recovered lane takes over again. A 429 from the face lane is
  honoured until its `retry-after`.

### Translation check calibration

The gate ([api/_lib/translation-check.js](../api/_lib/translation-check.js))
scores the back-translation against the original line with chrF (0 to 100) and
also checks the length ratio (0.75 to 1.7). The threshold is 40. It was
calibrated on the 20 fixed lines in
[tests/fixtures/multilingual-lines.json](../tests/fixtures/multilingual-lines.json),
live on the NVIDIA lanes on 2026-12-08. Command:
`node scripts/measure-multilingual-avatar.mjs check --pace 3000`. Raw rows:
[calibration-2026-12-08.json](./multilingual-avatar/calibration-2026-12-08.json).

Two controls are scored from the same real outputs, with no extra model call:

- **wrong line:** each line scored against the back-translation of the next
  line, as if the model had answered the wrong sentence.
- **dropped half:** each line scored against the first half of its own
  back-translation, as if the model had lost a clause.

| Language | Passed | Retried | Median score | Lowest score | Wrong line, highest (passed) | Dropped half, highest (passed) | Median check time |
|---|---|---|---|---|---|---|---|
| es | 20/20 | 0 | 90.3 | 72.9 | 19.2 (0) | 66.0 (0) | 950 ms |
| fr | 20/20 | 0 | 94.4 | 66.9 | 19.5 (0) | 66.0 (0) | 969 ms |
| de | 20/20 | 0 | 95.0 | 56.1 | 19.2 (0) | 60.0 (0) | 919 ms |
| it | 20/20 | 0 | 90.5 | 53.1 | 19.3 (0) | 66.0 (0) | 946 ms |
| zh | 20/20 | 1 | 81.0 | 47.8 | 34.9 (0) | 66.0 (0) | 1095 ms |
| ja | 20/20 | 0 | 80.2 | 41.5 | 21.8 (0) | 57.2 (0) | 944 ms |
| hi | 20/20 | 0 | 83.7 | 56.8 | 19.9 (0) | 60.0 (0) | 1011 ms |
| vi | 20/20 | 0 | 79.2 | 45.8 | 21.4 (0) | 63.2 (0) | 962 ms |

Every real line passed. No wrong-line control passed on score. Every
dropped-half control failed, on the length ratio even where its chrF cleared
40. The one Mandarin retry was the line with a price ("costs 49 dollars"). It
passed on the second attempt, with the models swapped. English is the source language and is spoken
without translating.

## Latency (browser, dev server)

Measured in headless Chromium against `/demos/multilingual-avatar` on the dev
server (`npx vite --port 4878`, API on the local server with the production
NVIDIA key). Each language was clicked with a fresh line, so no cached answer
flatters it. Command:
`node scripts/measure-multilingual-avatar.mjs browser --url http://localhost:4878/demos/multilingual-avatar --out run.json`.

"Click to first audio" is the click until the first audible sample. "First face
frame" is the first frame the mouth moves for that audio. "Server" is the API's
own translate, check and speech time.

Measured 2026-12-08 at 09:03 and 09:07 UTC, every line a fresh one (none came
from the cache):

| Language | Click to first audio | First face frame (source) | A2F hand-over | Server: translate + speech | Translated by | Check score |
|---|---|---|---|---|---|---|
| English | 2,614 ms | 2,615 ms (lipsync) | none | 0 + 1,243 ms | no translation | none |
| Español | 3,070 ms | 3,070 ms (lipsync) | none | 1,391 + 954 ms | Riva Translate | 67.7 |
| Français | 5,091 ms | 5,059 ms (lipsync) | none | 3,454 + 948 ms | Nemotron 3 Ultra | 79.0 |
| Deutsch | 4,912 ms | 4,912 ms (lipsync) | none | 3,223 + 1,126 ms | Nemotron 3 Ultra | 94.6 |
| Italiano | 3,027 ms | 3,002 ms (lipsync) | none | 1,265 + 1,094 ms | Nemotron 3.5 Lightning | 92.9 |
| 中文 | 3,473 ms | 3,473 ms (lipsync) | none | 1,622 + 1,033 ms | Nemotron 3.5 Lightning | 58.2 |
| 日本語 | 3,518 ms | 3,459 ms (lipsync) | none | 1,652 + 1,113 ms | Nemotron 3 Ultra | 67.7 |
| हिन्दी | 2,336 ms | 2,324 ms (lipsync) | none | 981 + 968 ms | Riva Translate | 100 |
| Tiếng Việt | 2,698 ms | 2,683 ms (lipsync) | none | 1,339 + 924 ms | Nemotron 3.5 Lightning | 85.5 |

The median click to first audio is 3,070 ms, and the face moves within 60 ms of
the first sample in every language. Beyond the server's own time, 0.4 to 1.4 s
goes to the network, decoding and the start of playback in a software-rendered
headless browser. Translation is the larger
server cost and depends on the model: Nemotron 3 Ultra, the first choice for
most languages, took 1.7 to 3.5 s. Riva Translate and Nemotron 3.5 Lightning
took 1.0 to 1.6 s. Italian, Chinese and Vietnamese went to Lightning, and
Hindi to Riva Translate, because Ultra had just answered 429 on the shared
NVIDIA key and was cooling down. A repeat of a line comes from the cache: 400
to 614 ms to first audio in earlier runs.

One Japanese line ("The museum opens at 9 in the morning and closes at 5 in
the evening.") failed the check in the 09:03 run, so the avatar did not speak it
and the page showed the failed-check state. Sent again to the API, the same line
failed the same way: the back-translation read "The museum opens at 9 9 and
closes at 5 5." (score 50.8, coverage 0.67 against a minimum of 0.75). With a
fresh line at 09:07, Japanese passed at 67.7. That is the check doing its job,
not a lane failure. The first English line of the 09:03 run (32.4 s) is left out: the
script started before the avatar had loaded, and it now waits for the page's
ready mark.

**The face on 2026-12-08 was the amplitude lipsync for every language.**
NVIDIA's hosted Audio2Face-3D function timed out on every call that day (on
production too): `/api/a2f` answered `x-a2f-source: fallback` with
`animation.fallback.reason = provider_failed, code = timeout` after 8 to 10 s.
That outage is upstream and has nothing to do with this feature. The browser
keeps asking, and a track from the hosted function or from the self-hosted A2F
rescue lane (`A2F_SELFHOST_URL`) takes over the face mid-line when one lands.
In the same browser runs the mouth moved for all nine languages: the summed
mouth morph targets had a standard deviation of at least 2.07 over each line,
and peaks of 8 to 10.5.

## Embedding

```html
<script type="module" src="https://three.ws/agent-3d/1.5.2/agent-3d.js"></script>
<agent-3d src="https://three.ws/avatars/default.glb" speak-languages="es, fr, ja, hi"></agent-3d>
<script type="module">
	const el = document.querySelector('agent-3d');
	await el.speakIn('es', 'Welcome to my shop.');   // says it in Spanish
	await el.speakIn('ja');                          // repeats the last line in Japanese
</script>
```

- The published element gains the attribute and method with the next release
  of the embed bundle. Until then they run from the three.ws app and the dev
  server.
- `speak-languages="all"` lists every confirmed language. A comma-separated list
  narrows it, and codes the probe did not confirm are dropped. `off` (or no
  attribute) draws nothing and loads nothing.
- The switcher is disabled until the avatar has a line (its own last reply, or a
  `speakIn()` call with text). It shows a loading state while a line is being
  prepared and names the language that is speaking. It explains a refused
  translation, an unavailable voice and an unsupported language in a sentence,
  with the next step. Buttons are reachable by Tab. Arrow keys, Home and End move
  between languages.
- Events: `speak-language-start`, `speak-language-audio`, `speak-language-face`,
  `speak-language-end` and `speak-language-error`. Details are in the
  [embed docs](./web-component.md#speak-in-language-events).

## Export every language

The demo's "Export all languages" button renders one video per language with
the talking-avatar clip renderer (`src/clip/clip-renderer.js`, `renderClip`).
Each clip uses the language's own audio and Audio2Face-3D track, and is captioned
with the translated line. The renderer needs WebCodecs; a browser without it is
told so and the button stays off. A language that fails is marked on its own
row and the rest continue. The export can be cancelled.

Checked on the dev server on 2026-12-08 in headless Chromium with software
rendering (SwiftShader, no GPU): the Spanish clip came out as an MP4 of 8.9 s
and 4.1 MB with an H.264 video track and an Opus audio track, with no console
errors. It took 410 s to render, because software rendering draws every frame
on the CPU; a browser with a GPU is much faster.

## Limits

| Who | Lines an hour |
|---|---|
| Anonymous, per IP | 40 |
| Signed in | 120 |

Repeats served from the line cache still count, so the cache cannot be
probed. The face lane has its own limit (`/api/a2f`: 10 an hour anonymous, 40
signed in). When it is reached the line still plays with the lipsync face.

## Licenses relied on

- **Magpie TTS Multilingual** (`nvidia/magpie_tts_multilingual_357m`, served on
  NVIDIA's hosted Riva function): "Use of this model is governed by the NVIDIA
  Open Model License Agreement." and "This model is ready for commercial use."
- **Riva Translate 4B Instruct v2** (`nvidia/riva-translate-4b-instruct-v2`):
  "Use of the model is governed by the NVIDIA Open Model License Agreement". The
  agreement says: "Models are commercially usable." Its grant (section 2.2)
  covers "use, create derivative works of, make, have made, sell, offer for
  sale".
- **Nemotron** (the check and second translation model): the family is governed
  by the NVIDIA Nemotron Open Model License, which says "Works are commercially
  usable." The hosted cards for the two variants in use,
  `nemotron-3.5-lightning-30b-a3b` and `nemotron-3-ultra-550b-a55b`, render
  client-side and could not be read on 2026-12-08. This was confirmed on the
  `NVIDIA-Nemotron-3-Nano-30B-A3B` card instead. Both variants were already the
  production translation routes before this feature.
- **Audio2Face-3D**: unchanged from [docs/nvidia-models.md](./nvidia-models.md),
  NVIDIA's hosted function and the self-hosted `Audio2Face-3D-v2.3.1-James`
  under the NVIDIA Open Model License.

## Files

| File | What it does |
|---|---|
| [api/tts/speak-in-language.js](../api/tts/speak-in-language.js) | The endpoint: the language list, rate limits and failure codes |
| [api/_lib/speak-in-language.js](../api/_lib/speak-in-language.js) | Translate, check, speak, cache |
| [api/_lib/speak-languages.js](../api/_lib/speak-languages.js) | The probe-confirmed set, voices, and the code and locale resolver |
| [api/_lib/translation-check.js](../api/_lib/translation-check.js) | Back-translation check and threshold |
| [src/voice/speak-in-language.js](../src/voice/speak-in-language.js) | Browser client, `LanguageVoice` (audio and face), and the switcher |
| [src/element.js](../src/element.js) | `speak-languages`, `speakIn()`, `lastLine`, `speakingLanguage` |
| [src/voice/talk-mode.js](../src/voice/talk-mode.js) | The switcher in talk mode, through `TalkController.playClip()` |
| [public/demos/multilingual-avatar.html](../public/demos/multilingual-avatar.html), [src/voice/multilingual-avatar-page.js](../src/voice/multilingual-avatar-page.js) | The demo |
| [scripts/nvidia-multilingual-probe.mjs](../scripts/nvidia-multilingual-probe.mjs) | The live language probe |
| [scripts/measure-multilingual-avatar.mjs](../scripts/measure-multilingual-avatar.mjs) | Check calibration and browser latency |
