# Multilingual talking avatar

One avatar repeats one line in every language our NVIDIA voice speaks. The
server translates the line, checks the translation by translating it back, and
voices it with an NVIDIA Magpie voice of that language. The face is then driven
from that audio: amplitude lipsync from the first sample, handing over to the
language's own Audio2Face-3D track when the face lane answers one. Spanish audio
gets Spanish mouth shapes, with no lip-sync repair after the fact.

- Demo: [/demos/multilingual-avatar](https://three.ws/demos/multilingual-avatar)
- Embed: the `speak-languages` attribute and the `speakIn()` method on
  [`<agent-3d>`](./web-component.md#speakinlanguage-text-opts)
- API: [`/api/tts/speak-in-language`](./api-reference.md#speak-a-line-in-another-language)
- Talk mode: the full-screen talk view has the same "say it in" switcher. It
  repeats the avatar's last reply.

## Supported languages

A language is offered only when every leg answered for it in a live probe. The
NVIDIA Magpie lane synthesized a native sentence with that language's own voice.
An NVIDIA Riva recognizer then transcribed the audio back as the sentence.
`GET /api/tts/speak-in-language` returns the current set.

| Code | Language | Magpie tag | Default voice |
|---|---|---|---|
| en | English | en-US | Aria |
| es | Español | es-US | Isabela |
| fr | Français | fr-FR | Louise |
| de | Deutsch | de-DE | Louise |
| it | Italiano | it-IT | Isabela |
| zh | 简体中文 | zh-CN | Louise |
| ja | 日本語 | ja-JP | Louise |
| hi | हिन्दी | hi-IN | Louise |
| vi | Tiếng Việt | vi-VN | Louise |

**Not offered: Korean (ko-KR), Arabic (ar-XA), Brazilian Portuguese (pt-BR).**
The API refuses them with `unsupported_language`, and the switcher never lists
them.

Language codes are case-insensitive and accept a full locale (`es`, `es-MX`,
`ES_es`). Traditional Chinese (`zh-TW`, `zh-HK`, `zh-Hant`) is refused: the voice
is Mandarin and the translation route is Simplified.

## How a line is spoken

```
line + target language
   |
POST /api/tts/speak-in-language
   |-- translate   NVIDIA translation route for the locale
   |-- check       translate back with a second model and score chrF against the line;
   |               below the threshold (40): retry once with the models swapped, then refuse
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

## Embedding

```html
<script type="module" src="https://three.ws/agent-3d/1.5.3/agent-3d.js"></script>
<agent-3d src="https://three.ws/avatars/default.glb" speak-languages="es, fr, ja, hi"></agent-3d>
<script type="module">
	const el = document.querySelector('agent-3d');
	await el.speakIn('es', 'Welcome to my shop.');   // says it in Spanish
	await el.speakIn('ja');                          // repeats the last line in Japanese
</script>
```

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
the talking-avatar clip renderer.
Each clip uses the language's own audio and Audio2Face-3D track, and is captioned
with the translated line. The renderer needs WebCodecs; a browser without it is
told so and the button stays off. A language that fails is marked on its own
row and the rest continue. The export can be cancelled.

## Limits

| Who | Lines an hour |
|---|---|
| Anonymous, per IP | 40 |
| Signed in | 120 |

Repeats served from the line cache still count, so the cache cannot be
probed. The face lane has its own limit (`/api/a2f`: 10 an hour anonymous, 40
signed in). When it is reached the line still plays with the lipsync face.

## Model licenses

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
  usable." That quote is from the `NVIDIA-Nemotron-3-Nano-30B-A3B` card. The
  variants in use, `nemotron-3.5-lightning-30b-a3b` and
  `nemotron-3-ultra-550b-a55b`, have their own cards; read those for their terms.
- **Audio2Face-3D**: NVIDIA's hosted function and the self-hosted `Audio2Face-3D-v2.3.1-James`
  under the NVIDIA Open Model License.
