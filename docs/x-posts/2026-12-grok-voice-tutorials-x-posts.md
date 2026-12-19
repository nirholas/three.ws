# Grok Voice and Grok voiceover: two tutorial threads (draft)

Two @trythreews threads, each carrying one new tutorial and one clip. Post them on different days, the Voice thread first: the second thread's clip is a tour of the Voice pages, so it lands better once people have seen them.

| Thread | Tutorial it links | Clip |
| --- | --- | --- |
| A. Talk to your avatar | [/tutorials/talk-to-your-avatar-with-grok-voice](../tutorials/talk-to-your-avatar-with-grok-voice.md) | A 30 second take from **Record 30 s** on /voice/grok/world, shot list in [2026-12-grok-talk-a-world-clip.md](2026-12-grok-talk-a-world-clip.md) |
| B. Narrate a demo with Grok | [/tutorials/grok-demo-voiceover](../tutorials/grok-demo-voiceover.md) | A screen-recorded tour of the Voice pages, narrated by the pipeline itself (shot list below) |

House voice, as in the Grok for Startups repost and the world clip: one link per post, no hashtags, no emoji, no dashes, each post within 280 characters. Facts only. These are three.ws features built on xAI's public APIs: never "partner", never "integration with xAI", nothing that implies xAI took part, and no tags on xAI or Grok accounts. No token mention. Body text avoids a bare "three.ws" because X can turn it into a second link.

Character counts were computed with `xLength` in [scripts/lib/grok-voiceover.mjs](../../scripts/lib/grok-voiceover.mjs) (any URL counts as 23, everything else by code point).

## Before posting

1. Production runs a deploy that includes the two tutorial pages and [docs/grok-voiceover.md](../grok-voiceover.md). Check: `curl -s -o /dev/null -w '%{http_code}\n' https://three.ws/tutorials/talk-to-your-avatar-with-grok-voice` and the same for `/tutorials/grok-demo-voiceover` answer `200`.
2. The live /voice/grok page shows the "save your own xAI key" path. On 2026-12-19 production still showed the older notice ("503 grok_voice_not_configured until an xAI key is set") on /voice/grok while main already supports your own key; record clips only after the deploy that carries main.
3. Thread B's opening says "Now we record, cut, and hand the silent edit to Grok." Post it once the team has actually made a video this way; the clip for B1 is that video.

## Thread A: talk to your avatar

**A1** (257 characters). Attach the 30 second world clip.

> Talk to a 3D avatar and it talks back with its lips in sync. Interrupt it mid sentence and it stops to listen. Then tell it to put a table in the room, make it night, and dance.
>
> Grok Voice, on your own xAI key, set up in 10 minutes:
> three.ws/tutorials/talk-to-your-avatar-with-grok-voice

**A2** (261), reply:

> How it works: your microphone streams straight to Grok's speech to speech model and the reply streams straight back into the avatar's mouth. No speech recognition, chat and speech synthesis relay in between. Each turn shows its own measured latency on the page.

**A3** (223), reply:

> The key stays on our server. Your browser only gets a five minute session secret, and every minute is billed to your own xAI account. One attribute adds it to any avatar you embed, for visitors signed in with their own key.

## Thread B: narrate a demo with Grok

**B1** (274). Attach the narrated tour made with the pipeline (shot list below).

> Our demo videos used to need five tools and a lot of timeline dragging. Now we record, cut, and hand the silent edit to Grok.
>
> It watches the cut, writes a script timed to the screen, voices every line, and fixes any line that runs long. Here is how:
> three.ws/tutorials/grok-demo-voiceover

**B2** (272), reply:

> The old script step was guesswork: estimate how long each word takes to say, then drag clips until they line up. Grok text to speech reports when every character is spoken, so each line is measured after it is said and sped up a touch or rewritten if it misses its moment.

**B3** (250), reply. Optional media: a screenshot of the terminal run.

> Measured on a 39 second clip: Grok watched 20 frames and wrote six lines in about a minute. Voice, ducked music and captions came out of the same command. Total cost $0.07 on our own xAI key, and every caption landed within 0.03 s of the spoken word.

**B4** (215), reply:

> It is one open source script that runs on your machine with your own key. You keep your screen recorder and editor for the picture. You can also clone your own voice in the xAI console and narrate every video in it.

## The clip for B1: made with the pipeline

About 40 seconds, 1080p, recorded with the usual screen recorder (zooms on) after the deploy in "Before posting".

| Time | On screen | Hold |
| --- | --- | --- |
| 0:00 | /voice/grok, the headline and the avatar standing | 4 s, so the first line has room |
| 0:04 | Zoom to the avatar; press Start conversation; a short exchange (the recorder takes system audio off, the narration replaces it) | 8 s |
| 0:12 | Zoom to the Latency panel | 4 s |
| 0:16 | /voice/grok/world; say "put a wooden table here" and "make it night" | 12 s |
| 0:28 | What Grok is doing feed, then Share world | 6 s |
| 0:34 | The tutorial page title | 5 s |

Cut it in iMovie with no audio, export, then:

```bash
node scripts/grok-voiceover.mjs ~/Movies/grok-voice-tour.mp4 \
  --brief "A tour of Grok Voice on three.ws. At /voice/grok you talk to a 3D avatar speech to speech, interrupt it, and see each turn's measured latency. At /voice/grok/world you talk a scene into existence: Grok places real 3D models, changes the light, and shares the scene as a link. It runs on your own xAI key. The last screen is the tutorial." \
  --say "three.ws=three dot W S" \
  --music ~/Music/bed.mp3 \
  --post three.ws/tutorials/grok-demo-voiceover
```

Burn the captions in (most people watch muted), as in [step 7 of the tutorial](../tutorials/grok-demo-voiceover.md#step-7-captions), and post `narrated-captioned.mp4`. Keep the run's `report.json`: if B3's numbers are restated for this clip, take them from it.

## Sources for every claim

| Claim | Source |
| --- | --- |
| Lips in sync with the reply as heard | [docs/voice-grok.md](../voice-grok.md#lip-sync-the-mouth-follows-what-you-hear): the mouth reads a copy delayed by the measured output latency |
| Interrupt it and it stops to listen | barge-in in `src/voice/grok-realtime.js` ([docs/voice-grok.md](../voice-grok.md#how-a-session-works)) |
| Table, night, dance | `find_object`, `set_lighting`, `perform` on /voice/grok/world ([docs/voice-grok-world.md](../voice-grok-world.md)) |
| On your own xAI key, key stays on the server, five minute session secret | [docs/voice-grok.md](../voice-grok.md#your-own-xai-key), `api/voice/grok/session.js` |
| Set up in 10 minutes | the tutorial's stated time: save a key, open a page, press start |
| No recognition, chat and synthesis relay | speech to speech over one socket, `grok-voice-latest` |
| Each turn shows measured latency | the Latency, measured panel (`response` and `mouth` marks) |
| One attribute, signed-in visitors with their own key | `voice-provider="grok-realtime"`; the broker mints on the signed-in visitor's own key and falls through to the chain otherwise |
| Five tools before | screen recorder, editor, script AI, voice service, music library: the team's workflow up to 2026-12 |
| Watches the cut, timed script, voices, fixes long lines | [docs/grok-voiceover.md](../grok-voiceover.md#how-it-works) |
| Reports when every character is spoken | `with_timestamps` on `POST /v1/tts` |
| 39 s clip, 20 frames, six lines, about a minute, $0.07, 0.03 s | the measured run of 2026-12-19 in [docs/grok-voiceover.md](../grok-voiceover.md#a-measured-run) (38.92 s, 62 s watch, $0.0688, worst cue offset 0.03 s) |
| Open source, runs on your machine | `scripts/grok-voiceover.mjs` in the public repository, no server involved |
| Clone your own voice in the xAI console | xAI custom voices docs, read 2026-12-19 (United States except Illinois) |

## Do not claim

- That the realtime voice is faster than a number we have not measured on production. The chain baseline (median 4.6 s) is measured; the Grok figure is not published yet. Say "no relay in between", not a millisecond figure.
- That it is free. It runs on the user's own key and xAI bills them ($0.08 a minute for voice).
- That Grok records the screen, edits the picture, or makes music. It does none of these.
- That any xAI or X account endorsed, reviewed, or took part in this.
- That captions upload to X automatically. Burned-in captions are what the clip carries.
