# Design: an avatar that says one line in every supported language

**Status:** built and tested on 2026-12-08, deploy owner-gated (under evaluation). Commits 9482d744f0 (API), facf9a04ae (switcher, embed, talk mode, demo), a94a91fda7 (embed and API docs), 80b84a8be7 (feature doc with the measured numbers). Feature doc: [docs/multilingual-avatar.md](../../multilingual-avatar.md). Written 2026-11-26 as a plan; part of the [NVIDIA build plan](README.md).

## As built (2026-12-08)

- **Nine languages, from live probes on 2026-12-08:** en, es, fr, de, it, zh
  (Simplified), ja, hi, vi. The model also lists Korean, Arabic and Brazilian
  Portuguese voices, but the protected speech lane maps those tags to en-US, so
  they are refused until the owner decides to map them.
- **Translation check:** every one of 160 real lines (20 per language) passed at
  threshold 40. No wrong-line control passed, and every dropped-half control
  failed. One retry (Mandarin, the line with a price).
- **Face:** amplitude lipsync from the first sample, handing over to the
  language's own Audio2Face-3D track when it lands. NVIDIA's hosted A2F function
  timed out on every call on 2026-12-08, production included, so every measured
  line used the lipsync face. The mouth moved for all nine languages in the
  browser.
- **Embed:** `speak-languages` attribute and `speakIn()` on `<agent-3d>`,
  verified on a plain HTML page served from another origin.
- **Export:** "Export all languages" rendered the Spanish clip in headless
  Chromium on software rendering: an 8.9 s MP4 (H.264 and Opus), 410 s to
  render without a GPU.
- **Latency and the full numbers:** [docs/multilingual-avatar.md](../../multilingual-avatar.md#latency-browser-dev-server).

### Design misses

- **"The face follows it through the existing path" undersold the timing.** As
  first built, the first face event waited for the A2F answer, so a
  hosted-lane outage held every line's audio for the full face wait. The audio
  now starts with the lipsync face. The A2F track takes over mid-line, and once
  the lane has answered no track, later lines skip the wait.
- **The face lane's own 10-an-hour anonymous limit** is tighter than this
  feature's 40 lines an hour. Past it, a line plays with the lipsync face and
  the client stops asking until `retry-after`.
- **"The nine in the code" were nine, but three more voices exist upstream**
  (ko, ar, pt) that the lane cannot route. That is an owner decision, not a
  probe failure.
- **Masked numbers lose their counters in Japanese.** Numbers reach the model as
  placeholders, so it never sees "9 in the morning" as a time. Riva Translate
  then wrote 朝の9に ("at morning's 9") where 午前9時 is natural, and once
  Ultra's version back-translated as "9 9" and the check refused the line. The
  check catches the bad cases; the clumsy ones that pass are the cost of a
  guarantee that a number is never changed.

## What it is

A visitor picks a language and the avatar repeats its last line in it: same
character, same sentence, new language, with the mouth matching the new audio.
It works on our avatar pages and as an attribute on the `<agent-3d>` embed, so a
site owner with a multilingual audience gets it too.

## Why build it

- NVIDIA has a Content Localization blueprint whose whole job is fixing lip sync
  on translated video after the fact
  ([research, blueprint catalog](../../nvidia-showcase-research.md#agents-are-the-center-of-gravity)).
  A 3D avatar never has that problem: the face is animated from the audio, so
  Spanish audio produces Spanish mouth shapes with no extra step.
- Every part already exists on NVIDIA technology we run today: translation,
  speech and facial animation. Nothing joins them.
- It makes a demo that explains itself in ten seconds: one avatar, one sentence,
  a row of language buttons.

## What exists today

| Piece | Where | What it does |
|---|---|---|
| NVIDIA speech | [api/_lib/tts-nvidia.js](../../../api/_lib/tts-nvidia.js) | `magpie-tts-multilingual`. The code maps nine languages: English, Spanish, French, German, Chinese, Vietnamese, Italian, Hindi and Japanese. `resolveMagpieLanguage` and `resolveMagpieVoice` pick the language and a matching voice. |
| Speech endpoints | [api/tts/speak.js](../../../api/tts/speak.js), [api/tts/synthesize.js](../../../api/tts/synthesize.js) | How the site asks for speech |
| Translation routes | [scripts/lib/i18n-nvidia.mjs](../../../scripts/lib/i18n-nvidia.mjs), [evaluation](../evals/translation-2026-11-16.md) | Which NVIDIA-hosted model translates each locale best, measured |
| Facial animation | [api/a2f.js](../../../api/a2f.js), [src/voice/a2f-player.js](../../../src/voice/a2f-player.js) | Face track from audio, with the fallback mouth when no track is available |
| Conversation languages | [src/voice/talk-languages.js](../../../src/voice/talk-languages.js) | The languages the voice loop can already hold a conversation in. A different feature (live conversation, different speech vendors), and the list to stay consistent with. |
| The avatar element | [src/element.js](../../../src/element.js) | `<agent-3d>`, including `speakAudio()` |

## Design

```
last line + target language
    |
speak-in-language handler
    |-- translate   (existing NVIDIA translation path)
    |-- check       (translate back with a second model; below the threshold: retry once, then refuse)
    |-- speak       (existing Magpie lane, voice matched to the language)
    |-- cache       (keyed by text, language and voice: a repeated line costs nothing)
    |
translated text + audio
    |
<agent-3d>: plays the audio; the face follows it through the existing path
```

- **The supported list comes from live probes.** The switcher shows only
  languages the speech lane actually answered for, each named in its own script.
  The nine in the code are the starting list, not a promise.
- **Never speak a wrong sentence.** A translation that fails the back-translation
  check is retried once and then refused with a plain message. Names and numbers
  must survive untranslated, and that is tested with real examples.
- **Never fall back to English silently.** An unsupported language gets a clear
  error naming the supported set.
- **The face lanes are not reordered.** This feature calls the face path exactly
  as it is served, fallback included. It gets better by itself when build
  [871](871-self-hosted-audio2face.md) lands.
- **The speech lane's request is not changed.** Measured at 100% of probes on
  2026-11-26, it is a working lane.
- **A demo page** at `/demos/multilingual-avatar`. If the clip export from order
  867 has landed, "export all languages" produces one clip per language through
  it.

## Phases

| Phase | Exit condition |
|---|---|
| 1. Probe | The supported language list recorded from live probes, with dates |
| 2. API | Translate, check, speak, cache. Tests for the voice mapping, the unsupported-language error and the cache key. |
| 3. Face | Verified in a browser that the mouth follows the translated audio |
| 4. Switcher | On the avatar speaking surface and as an embed attribute and method; keyboard accessible; designed loading, error and unsupported states |
| 5. Demo page | One avatar, one editable line, language buttons, a caption |
| 6. Measure | Per language: time to first audio, time to first face frame, check score on 20 fixed sentences |
| 7. Docs | `docs/multilingual-avatar.md`, embed docs, API reference, changelog |

## The numbers it leaves behind

Measured 2026-12-08 in headless Chromium on the dev server, every line fresh
(not cached). The face was the amplitude lipsync in every row because the hosted
Audio2Face-3D function was timing out that day.

| Language | Click to first audio | First face frame | Check score |
|---|---|---|---|
| English | 2,614 ms | 2,615 ms | none (source) |
| Español | 3,070 ms | 3,070 ms | 67.7 |
| Français | 5,091 ms | 5,059 ms | 79.0 |
| Deutsch | 4,912 ms | 4,912 ms | 94.6 |
| Italiano | 3,027 ms | 3,002 ms | 92.9 |
| 中文 | 3,473 ms | 3,473 ms | 58.2 |
| 日本語 | 3,518 ms | 3,459 ms | 67.7 |
| हिन्दी | 2,336 ms | 2,324 ms | 100 |
| Tiếng Việt | 2,698 ms | 2,683 ms | 85.5 |

Median 3,070 ms to first audio. Calibration: 160 of 160 real lines passed the
check at threshold 40, and no control passed. Server split, models and the one
refused Japanese line are in the
[feature doc](../../multilingual-avatar.md#latency-browser-dev-server).

## Cost

No new service. One translation call and one speech call per new line and
language, then cached.

## Risks and fallbacks

| Risk | What we do |
|---|---|
| The speech lane supports fewer languages than the code lists | Ship the ones it answers for and list the rest as unsupported with the probe result. No second speech vendor is added. |
| The hosted face lane is down | The feature still works on the fallback mouth. The report says which path the browser test used. |
| A language has no matching voice | Use the multilingual voice only if a transcription of its audio shows it is intelligible, otherwise mark it unsupported |

## Owner steps

Push and deploy. A short screen recording of the demo page is a natural social
post once it is live, and posting is the owner's step.

## What we can say, and when

Everything this uses is already serving. Once the feature is live: "one avatar,
one sentence, in every language our NVIDIA voice supports, with the lips correct
in each".
