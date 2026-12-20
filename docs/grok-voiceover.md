# Grok voiceover: narrate a demo video in one command

`scripts/grok-voiceover.mjs` takes a silent screen-recording edit and returns it narrated, timed, captioned and mixed, using Grok for every step that used to need a separate tool. Grok looks at the video and writes a script timed to what is on screen. Grok text to speech voices each line and reports when every character is spoken. The script then fits each line into its slot, places it on a full-length voice track, ducks optional music under it, and writes captions from the same timings.

It runs on your machine with your own xAI key. The only things sent anywhere are the sampled frames and the text, to the xAI API.

The step-by-step walkthrough is the tutorial [Narrate a demo video with Grok](tutorials/grok-demo-voiceover.md). This page is the reference.

## What it replaces

| Step | Without it | With it |
| --- | --- | --- |
| Script | Export a draft, give it to a separate AI, ask for a script, and guess how long each word takes to say | Grok watches sampled frames and writes lines that start when their subject is on screen, budgeted at 2.5 words a second |
| Voice | Paste the script into a separate voice service, pick a voice, export | Grok text to speech, a built-in voice or your own cloned voice, in the same run |
| Fitting | Drag clips around the editor timeline until they line up, trim, re-export | Each line is measured to the hundredth of a second, sped up slightly or rewritten by Grok if it overruns, and placed at its exact time |
| Music | Lay a track, set the level by ear, dip it under the voice by hand | `--music` normalizes the track and ducks it automatically while the voice speaks |
| Captions | Type them or run a separate captioner | `captions.srt` from the speech timings themselves |
| Post copy | Write it | `--post` drafts the X post from the script |

What it does not do: record the screen, add zooms, or make the visual edit. Keep your screen recorder and editor for the picture. Grok does not generate music either: bring your own track.

## Requirements

- Node 20 or newer, and `ffmpeg` with `ffprobe` on your `PATH` (`brew install ffmpeg`, `apt install ffmpeg`, or [ffmpeg.org](https://ffmpeg.org/download.html)).
- An xAI API key from [console.x.ai](https://console.x.ai), exported as `XAI_API_KEY` (or `GROK_API_KEY`). The key is yours and so is the bill.
- A clone of [three.ws](https://github.com/nirholas/three.ws). The script has no dependencies beyond Node itself, so `npm install` is not needed to run it.

## Usage

```bash
export XAI_API_KEY=xai-...
node scripts/grok-voiceover.mjs draft.mp4 \
  --brief "A 40 second tour of Grok Voice on three.ws: talk to a 3D avatar, then build a scene by voice." \
  --voice eve \
  --say "three.ws=three dot W S" \
  --music bed.mp3 \
  --post three.ws/voice/grok
```

`npm run grok:voiceover -- draft.mp4 ...` is the same command.

| Option | Default | What it does |
| --- | --- | --- |
| `--brief "..."` / `--brief-file f` | none | What the demo shows and what a viewer should take away. Grok narrates only what is visible or stated here, so this is where facts that are not on screen go. |
| `--style "..."` | clear, friendly, concrete | How the narration should sound. |
| `--voice id` | `eve` | A built-in voice (`--list-voices` prints them) or the voice id of a voice you cloned in the xAI console. |
| `--language code` | `en` | BCP-47 code, or `auto`. |
| `--say "written=spoken"` | none | Pronunciation, repeatable. Plain words go to xAI's `replace` field. Terms with punctuation, such as `three.ws`, are swapped in the text before speech and swapped back in the captions, because xAI only matches letters, digits, apostrophes and spaces. |
| `--script f` | none | Skip watching and voice an edited `script.json` from an earlier run. Its lines are spoken exactly as written: one that runs long is sped up to `--max-speed` and, if it still does not fit, starts late (the report names it), never reworded. |
| `--music f` | none | A music bed. It loops if shorter than the video, is normalized to `--music-level`, ducks while the voice speaks, and fades out over the last two seconds. |
| `--music-level lufs` | `-30` | Music loudness before ducking. The voice is normalized to -16 LUFS. |
| `--every s` / `--max-frames n` | `1` / `60` | Frame sampling. A long video widens the step so no more than `--max-frames` are sent. |
| `--model id` | `grok-4.7` | The model that watches and rewrites. `grok-4.3` is about four times faster and half the cost, with plainer wording. |
| `--effort level` | `low` | Reasoning effort while watching: `low`, `medium` or `high`. |
| `--max-speed n` | `1.2` | The fastest a line is sped up before Grok rewrites it shorter instead. xAI allows up to 1.5. |
| `--gap s` | `0.35` | Silence kept between lines. |
| `--post [link]` | off | Also draft an X post, ending with the link when given. |
| `--reencode` | off | Re-encode the picture to H.264 (CRF 18) instead of copying it. |
| `--out dir` | `<draft>.voiceover/` | Where everything is written. |
| `--dry-run` | off | Sample the frames and write the exact watch request, with no key and no spend. |

## What you get

| File | Use |
| --- | --- |
| `narrated.mp4` | The draft's picture (copied, not re-encoded, unless its codec cannot go into an MP4 or you pass `--reencode`), the voice, and the music, as 48 kHz AAC with `faststart`. X recommends H.264: an HEVC draft gets a note and `--reencode` converts it. |
| `voiceover.wav` | The voice alone, as long as the video. Drop it at 0:00 in your editor to keep finishing there; it lines up with no nudging. |
| `captions.srt` | One cue per line of text, at most 42 characters, sentences split evenly so no line ends on a one-word orphan. |
| `script.json` / `script.md` | The script as voiced, with each line's time and what was on screen. Edit `script.json` and rerun with `--script` to re-voice in seconds without re-watching. |
| `report.json` | For each line: when it plays, how long it runs, its slot, its speed, whether its timing is exact, and any rewrite. Plus the spend. |
| `post.md` | With `--post`: the post and an optional reply, with X character counts. |
| `frames/`, `clips/` | The frames Grok saw and the per-line audio. |

## How it works

1. **Watch.** `ffprobe` reads the duration. Frames are taken with `ffmpeg` at fixed times (one a second by default), scaled to 1280 px wide, and sent to Grok in one chat completions request as base64 images, each labeled `t=12.00s`. The system prompt states the video length, the gap, the word budget and the rules (describe only what is visible or in the brief, keep names in written form, no markdown). The answer is constrained by a JSON schema to `{ title, segments: [{ start, text, shows }] }` and saved to `script.json` before anything else runs. The call is streamed, so a long watch never hits the client's five-minute header timeout, and the terminal shows a live counter.
2. **Voice.** Each line goes to `POST /v1/tts` with `with_timestamps: true` and 48 kHz WAV output. The reply carries the audio and the start and end of every character.
3. **Fit.** A line's slot is the time until the next line starts, minus the gap. Its length is the end of its last letter or digit plus 0.12 s, not the file length: xAI pads each clip to a fixed size and stretches the final punctuation over that silence. If the line overruns, it is synthesized again faster when that stays at or under `--max-speed`; otherwise Grok rewrites it to a word budget computed from the overrun, and it is voiced again (up to three tries). A rewrite is used only if it is a single, shorter line within that budget that keeps the original's words; any other reply is discarded and the original line is kept at `--max-speed`. A `--script` is never rewritten. A line that still cannot fit pushes later lines back, and the report names each shift.
4. **Mix.** `ffmpeg` delays every clip to its time, mixes them, pads and trims to the video length, and normalizes to -16 LUFS (`voiceover.wav`). With music, the track is looped, trimmed, normalized to `--music-level`, side-chain compressed against the voice, faded out, and mixed under it. The picture is copied into `narrated.mp4`.
5. **Captions.** Words are rebuilt from the character timings, speech tags are dropped, `--say` terms are restored to their written form, and each sentence is split into the fewest even lines that fit 42 characters and 5 seconds.

The pure logic (sampling, schema, fitting, layout, ffmpeg graphs, captions, replacements, cost) lives in [scripts/lib/grok-voiceover.mjs](../scripts/lib/grok-voiceover.mjs) and is covered by [tests/grok-voiceover.test.js](../tests/grok-voiceover.test.js); the CLI only does I/O.

## Cost

Prices from [docs.x.ai/developers/models](https://docs.x.ai/developers/models), read 2026-12-19: text to speech is $15.00 per million characters; grok-4.7 is $2.00 per million input tokens and $6.00 per million output tokens. The run prints what it spent, using xAI's own `cost_in_usd_ticks` when the API returns it.

A measured run (below) cost $0.069: $0.061 for Grok to watch 20 frames and write six lines, $0.008 for speech. Re-voicing an edited script costs only the speech, about half a cent for a 40 second video.

## A measured run

On 2026-12-19, a 38.92 second, 1280x720 H.264 screen recording of [/voice/grok](/voice/grok) and [/voice/grok/world](/voice/grok/world):

```
draft  draft.mp4  38.92 s  1280x720 h264
watch  20 frames, one every 2 s
       Grok wrote 6 lines in 62 s: "Grok Voice on three.ws"
voice   1  2.00s  2.85/3.65 s
voice   2  6.00s  4.17/4.45 s
voice   3  10.80s  4.07/12.85 s
voice   4  24.00s  3.09/3.65 s
voice   5  28.00s  4.29/4.45 s
voice   6  32.80s  3.27/5.87 s
spend  about $0.0688 (Grok $0.0612, speech $0.0077)
```

Each `voice` row is the line's start, then its spoken length over its slot. To check the result independently, the finished `narrated.mp4` (with the music bed) was transcribed by Grok speech to text (`POST /v1/stt`). Every word was heard as written, `three.ws` was spoken as "three dot W S", and every caption cue started within 0.03 s of the moment its first word was heard. The mix measured -15.5 LUFS integrated, with the music at about -32 dB between lines.

The same draft on `--model grok-4.3` took 11 s to watch and cost $0.035 in total, with eight shorter lines.

## Errors and what to do

| Message | Cause and fix |
| --- | --- |
| `Set XAI_API_KEY ...` | No key in the environment. Export it, or use `--dry-run`. |
| `ffprobe is not installed` | Install ffmpeg, which includes ffprobe. |
| `xAI POST /tts answered 404 ... (unknown voice id?)` | The voice id is wrong. `--list-voices` prints the built-in ones; cloned voices take the id from the console's voice card menu. |
| `xAI ... answered 401` | The key is wrong or revoked. |
| `xAI ... answered 429` | Rate limited. Wait a minute and rerun; with `--script` nothing is re-watched. |
| `Grok did not finish within 900 s` | Rare. Rerun with `--effort low`, `--every 2`, or `--model grok-4.3`. |
| `note  N line(s) could not fit and start late` | A line stayed too long after three tries. Shorten it in `script.json` and rerun with `--script`. |

## Prove it

```bash
npx vitest run tests/grok-voiceover.test.js
node scripts/grok-voiceover.mjs draft.mp4 --dry-run          # no key: frames and the exact request
node scripts/grok-voiceover.mjs --list-voices                # with a key: the live voice roster
node scripts/grok-voiceover.mjs draft.mp4 --brief "..." --post
```

## Related

- [Narrate a demo video with Grok](tutorials/grok-demo-voiceover.md), the tutorial.
- [Talk to your avatar with Grok Voice](tutorials/talk-to-your-avatar-with-grok-voice.md), the realtime voice tutorial.
- [Grok Voice realtime](voice-grok.md), and its text to speech lane with exact lip sync.
- [three.ws for Grok](grok.md), everything three.ws does with Grok.
