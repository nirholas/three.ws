# Grok lip sync in eight languages: X thread (2026-12)

A five post thread for @trythreews. Post 1 carries the film
[`public/x-media/grok-lipsync-languages/film.mp4`](../../public/x-media/grok-lipsync-languages/film.mp4)
(32 s, 1080 x 1350, sound on). How the film is made and remade:
[scripts/demos/grok-lipsync-languages/README.md](../../scripts/demos/grok-lipsync-languages/README.md).

House voice: one link per post, no hashtags, no emoji, no dashes. The opening
of each post (before its first blank line) fits 280 characters on its own.

## Before posting

1. **Ship the fix first.** Japanese, Korean and Russian only move the mouth
   correctly from commit `e2d8222ed5` (branch `grok-lipsync-languages`). Posts
   3 and 5 send people to /lipsync, so that commit must be live on three.ws
   before the thread goes out. Check on production: open three.ws/lipsync,
   choose Grok (exact timing) with a saved xAI key, and speak a Japanese line;
   the mouth must close and open per syllable, not open once and hold.
2. **No tags on xAI, SpaceXSI or Grok accounts.** A tag implies they took part.
   They did not; we used their public API. If @grok or an xAI account reposts
   or quotes it, that is theirs to choose.
3. Post 1 with the film. Posts 2 to 5 as replies, in order.

## Post 1 (film)

One 3D character. One Grok voice. Eight languages.

Every mouth shape in this clip is timed by Grok text to speech's own character timestamps. Nothing listens to the audio and nothing guesses from loudness: Grok says when each character is spoken, and the mouth moves then.

Alt text: A 3D avatar in a navy flight suit speaks one line each in English, Spanish, French, Japanese, Korean, German, Portuguese and Russian, in the Grok voice Eve. Captions light up character by character as each is spoken. She ends in English, laughs, and whispers "Pretty neat, right?".

## Post 2

How it works: ask Grok text to speech for with_timestamps and it returns the audio plus the start and end of every character.

three.ws turns each character into a mouth shape at that exact moment and drives the avatar's face from the audio clock. The captions in the clip light up from the same timestamps, so you can watch the sync instead of taking our word for it.

## Post 3

Japanese and Korean needed one more step. Grok times them one syllable per character, and our mouth used to give every one of those characters the same shape, so a whole Japanese sentence opened the mouth once and froze.

Now each syllable closes on its consonant (lips shut on m, b and p) and opens to its own vowel inside the span Grok reports. Russian letters map to the sounds they spell. Fixed and tested on real Grok takes: three.ws/lipsync

## Post 4

The laugh and the whisper at the end are Grok speech tags, [laugh] and <whisper>, written into the text. Grok performs them in the voice, and the avatar reads their place from the same timestamps to smile through the laugh and lean in for the whisper.

## Post 5

The voice for this whole clip cost half a cent: nine lines, 313 characters, at Grok's $15 per million characters.

Try it on your own avatar with your own xAI key, or put it on any page with <agent-3d voice-provider="grok">. Everything that made the film is open: github.com/nirholas/three.ws

## Sources

| Claim | Source |
| --- | --- |
| Eight languages, voice Eve, nine lines | [`lines.json`](../../data/demos/grok-lipsync-languages/lines.json) and the takes beside it |
| Timestamps per character, `with_timestamps`, lip sync as a use | xAI docs, Text to speech, Character-level timestamps (vendored at `docs/vendor/xai-docs/developers/model-capabilities/audio/text-to-speech.md`) |
| Mouth driven only by timestamps, on the audio clock | [`src/voice/timed-visemes.js`](../../src/voice/timed-visemes.js), [docs/voice-grok.md](../voice-grok.md#text-to-speech-with-exact-lip-sync) |
| The film's mouth is the shipped path; no estimated takes | [`render.mjs`](../../scripts/demos/grok-lipsync-languages/render.mjs) refuses inexact takes; [`stage.js`](../../scripts/demos/grok-lipsync-languages/stage.js) calls `timelineForClip`, `sampleVisemes`, `AvatarMouthTarget` |
| Japanese froze before the fix; per-syllable after | `tests/timed-visemes.test.js`, "non-Latin scripts move the mouth per syllable (real xAI takes)": 2 moving keys on the Japanese take before, 10 or more after |
| Speech tags `[laugh]`, `<whisper>` | xAI docs, Text to speech, Speech tags |
| Half a cent, 313 characters, $15 per 1M | [`fetch-takes.mjs`](../../scripts/demos/grok-lipsync-languages/fetch-takes.mjs) output; price in [docs/voice-grok.md](../voice-grok.md#text-to-speech-with-exact-lip-sync); logged in the internal spend log on 2026-12-20 ($0.005) |
| Your own xAI key on /lipsync | `api/tts/grok.js` (BYOK first; the platform key serves internal accounts only) |
| `<agent-3d voice-provider="grok">` | [docs/web-component.md](../web-component.md) |
