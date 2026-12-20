# Grok lip sync in eight languages: the film

A 32 second portrait film (1080 x 1350, 30 fps). One three.ws avatar speaks
English, Spanish, French, Japanese, Korean, German, Portuguese and Russian in
the Grok voice Eve, then laughs and whispers using Grok speech tags. Every
mouth shape comes from the character timestamps Grok text to speech returns.

Output: [`public/x-media/grok-lipsync-languages/film.mp4`](../../../public/x-media/grok-lipsync-languages/film.mp4).
The X thread that goes with it: [docs/x-posts/2026-12-grok-lipsync-languages-thread.md](../../../docs/x-posts/2026-12-grok-lipsync-languages-thread.md).

## What is real in it

- **The voice.** Nine takes from `POST https://api.x.ai/v1/tts` with
  `with_timestamps: true`, saved unchanged in
  [`data/demos/grok-lipsync-languages/takes/`](../../../data/demos/grok-lipsync-languages/takes/).
  The film's audio is those takes, placed on the timeline and loudness
  normalized. Nothing is re-timed.
- **The mouth.** The shipped code path, unchanged: `timelineForClip`
  ([src/voice/timed-visemes.js](../../../src/voice/timed-visemes.js)) builds the
  viseme timeline from the timestamps, `sampleVisemes` reads it at each frame's
  time, and `AvatarMouthTarget`
  ([src/voice/avatar-morph-target.js](../../../src/voice/avatar-morph-target.js))
  writes the morphs. This is what `<agent-3d voice-provider="grok">` and
  [/lipsync](https://three.ws/lipsync) run. The renderer refuses to film a take
  that fell back to estimated timing.
- **The captions.** Each character lights up between the start and end xAI
  reported for it, so the captions are a second, visible readout of the same
  timestamps.

Added by the stage, because the product leaves them to the page: blinks,
breathing, head and eye motion, the arm pose, the slow camera push, and the
performance of the two speech tags (a smile and squint over the `[laugh]` span,
a lean in and a softer mouth inside `<whisper>`). The spans come from the same
timestamps.

## Remake it

```bash
# 1. Record the takes (your own xAI key; about half a cent for all nine)
XAI_API_KEY=xai-... node scripts/demos/grok-lipsync-languages/fetch-takes.mjs

# 2. Check a few frames
node scripts/demos/grok-lipsync-languages/render.mjs --stills 3,10.3,27.2 --out /tmp/check.mp4

# 3. Film it (needs ffmpeg and Playwright's Chromium)
node scripts/demos/grok-lipsync-languages/render.mjs --workers 4
```

Edit the lines, languages, voice or avatar in
[`data/demos/grok-lipsync-languages/lines.json`](../../../data/demos/grok-lipsync-languages/lines.json).
Any avatar with ARKit mouth morphs (`jawOpen`, `mouthSmileLeft`/`Right`,
`mouthFunnel`) works; `--avatar public/avatars/<file>.glb` overrides it for one run.

The renderer serves the repository on 127.0.0.1 only and makes no network
request of its own. WebGL runs in software (SwiftShader), so the page's clock
is stepped one frame at a time and each frame is screenshotted: a frame looks
the same however slowly the machine draws it. On an 8 core machine with 4
workers, the film takes about half an hour. The Japanese and Korean captions
need a CJK font on the machine (`apt install fonts-noto-cjk`).

## Why Japanese and Korean needed a fix first

xAI times Japanese, Korean and Chinese one syllable per character. The
timeline used to give every character of those scripts the same mid-open
shape, and runs of one shape merge, so a whole Japanese line opened the mouth
once and held it open. `syllableOf` in timed-visemes.js now keys each such
character inside its own span: the onset (lips closed for m, b and p), the
vowel, and a closing final for Korean ㅁ and ㅂ. Cyrillic letters map to the
sounds they spell. The tests run on the real takes:
`tests/fixtures/xai/tts-timestamps-non-latin.json`.
