# Narrate a demo video with Grok: from screen recording to X post

By the end of this tutorial you will have turned a silent screen recording into a narrated, captioned clip ready to post on X, with Grok doing the parts that usually take the longest: writing a script that matches the picture, voicing it, and making every line land on time.

A typical demo video takes five tools and two trips through the editor: a screen recorder, an editor for the cut, an AI to write the script, a voice service, the editor again to line the voice up, and a music library. The script step is guesswork. You ask the AI to "match the timestamps", it estimates how long each word takes to say, and you spend the next hour dragging clips around the timeline. Here Grok watches the edit, writes lines timed to what is on screen, measures every line once it is spoken, and fixes the ones that run long before you ever hear them.

**What stays the same:** you still record the screen and make the visual edit yourself. That is the creative part, and Grok cannot record your screen.
**What Grok takes over:** the script, the voice, the timing, the captions, the music level and the post copy.

**Time:** about 15 minutes the first time, then a couple of minutes per video.
**Cost:** about 7 cents for a 40 second video on your own xAI key (measured; see [the reference](../grok-voiceover.md#cost)).

**Prerequisites**

- A Mac, Linux or Windows machine with [Node 20+](https://nodejs.org) and [ffmpeg](https://ffmpeg.org/download.html) (`brew install ffmpeg` on a Mac).
- An xAI API key: [console.x.ai](https://console.x.ai), then API keys.
- The three.ws repository: `git clone https://github.com/nirholas/three.ws && cd three.ws`. The voiceover script needs nothing else installed.
- Your usual screen recorder and video editor. We use a recorder with automatic zooms and iMovie; any will do.

---

## The workflow at a glance

```
 you                                   Grok
 ───                                   ────
 1. plan the video (Grok can help)
 2. record the screen, add zooms
 3. edit the picture, export it silent
                                       4. watch the edit, write a timed script
                                       5. voice every line, measure it, fit it
                                       6. mix voice + music, write captions
 7. review, tweak a line, re-voice  ◀──┘
 8. post (Grok drafts the copy)
```

---

## Step 1: Plan the video

Keep a demo short: 30 to 60 seconds, one idea, three or four beats. If you want help, ask Grok on [grok.com](https://grok.com) or in the X app:

> I'm recording a 45 second screen demo of [feature] for X. The viewer should come away knowing [one thing]. Give me four beats, what to click in each, and how long to hold each screen so a narrator has time to explain it.

The useful part of the answer is the hold times. A voice needs about 2.5 words a second, so a screen you want explained in a 10 word sentence should stay up for at least 4 seconds. Holding a little longer than feels natural is what gives the narration room.

Write two or three sentences about the video while it is fresh. That becomes the **brief** in step 4, and it is how Grok knows facts that are not visible on screen.

## Step 2: Record the screen

Record as you normally do, with your recorder's zooms, cursor effects and touches. Two habits make the voiceover better:

- **Pause on each beat.** Let the screen settle before you move on. Grok writes a line when something is on screen; a screen that flashes past gets no line.
- **Keep the system sound off** unless you need it. The draft's own audio is not used.

## Step 3: Make the visual edit

Trim, reorder and add transitions in your editor, but no audio yet. Then export the draft as a video file:

- iMovie: **File > Share > File...**, 1080p, then save.
- Any editor: an MP4 or MOV at the resolution you will post.

This draft is the timeline Grok narrates, so make it final before you continue. If you change the cut later, run step 4 again.

## Step 4: Let Grok watch the edit and write the script

Pick a voice first. List the built-in ones:

```bash
export XAI_API_KEY=xai-...        # your key, from console.x.ai
node scripts/grok-voiceover.mjs --list-voices
```

You can hear samples in the [xAI console](https://console.x.ai), which is also where you can **clone your own voice**: record 90 to 120 seconds of yourself talking the way you narrate (quiet room, one speaker, no music), and the console gives you a voice id to pass to `--voice`. Custom voices are free to create (up to 30) and, per xAI, currently available in the United States except Illinois.

Now run the pipeline on your draft:

```bash
node scripts/grok-voiceover.mjs ~/Movies/voice-demo.mp4 \
  --brief "A 40 second tour of Grok Voice on three.ws. First you talk to a 3D avatar speech to speech at /voice/grok. Then the world builder, where you talk a 3D scene into existence. Both run on your own xAI key." \
  --voice eve \
  --say "three.ws=three dot W S" \
  --post three.ws/voice/grok
```

- `--brief` is what you wrote in step 1. Grok only says what is visible or in the brief, so put any fact you want spoken here.
- `--say` fixes pronunciation. Repeat it for every product name a voice might trip on.
- `--post` also drafts the X post (step 8).

What happens, in the terminal:

```
draft  voice-demo.mp4  38.92 s  1280x720 h264
watch  39 frames, one every 1 s
       Grok wrote 6 lines in 62 s: "Grok Voice on three.ws"
voice   1  2.00s  2.85/3.65 s
voice   2  6.00s  4.04/4.45 s  (sped to 1.09x)
...
```

Grok sees one frame a second, each labeled with its time, and writes lines that start when their subject appears. Each `voice` row then shows a line being spoken: when it starts, how long it took to say, and how much room it had. A line that runs a little long is spoken slightly faster (never above 1.2x by default). A line that runs well over is sent back to Grok to be rewritten shorter, then spoken again. This is the step that used to be guesswork: every line is measured to the hundredth of a second after it is spoken, not estimated before.

> Want to see what would be sent before spending anything? Add `--dry-run`. It saves the frames and the exact request and needs no key.

## Step 5: Review and tweak

Everything lands in a folder next to your draft (`voice-demo.voiceover/`). Open `narrated.mp4` and watch it.

`script.md` shows every line with its time and what was on screen. To change a line, edit its `text` in `script.json` (you can also move its `start`), then re-voice without re-watching:

```bash
node scripts/grok-voiceover.mjs ~/Movies/voice-demo.mp4 \
  --script ~/Movies/voice-demo.voiceover/script.json \
  --voice eve --say "three.ws=three dot W S"
```

That takes seconds and costs a fraction of a cent. Useful fixes:

- **A word sounds wrong:** add a `--say "word=how it sounds"`.
- **Delivery:** xAI speech tags work in the text. `[pause]` adds a beat, `<emphasis>this</emphasis>` stresses words, `<soft>...</soft>` and `<whisper>...</whisper>` change tone.
- **Different voice:** change `--voice`, nothing else.
- **A line too long for its moment:** shorten it, or give it more room by moving the next line's `start` later.

## Step 6: Add music

Two options.

**In the same command.** Add `--music track.mp3`. The track loops if it is short, is set to a fixed loudness so it sits under the voice whatever its original level, ducks automatically while the voice speaks, and fades out over the last two seconds. Use `--music-level -26` for louder music or `-34` for quieter.

**In your editor.** Every run also writes `voiceover.wav`: the voice alone, exactly as long as your video. In iMovie, drag it onto the timeline at 0:00 and it lines up with no nudging. Add music, ducking and any final touches there.

Grok does not generate music, so use a track you have the rights to.

## Step 7: Captions

`captions.srt` is timed from the speech itself (in our test every cue started within 0.03 s of the spoken word). Upload it wherever your platform accepts SubRip captions, or burn the captions into the picture, which is what most X videos do because many people watch muted:

```bash
cd ~/Movies/voice-demo.voiceover
ffmpeg -i narrated.mp4 -vf "subtitles=captions.srt:force_style='FontSize=20,Outline=2,MarginV=40'" -c:a copy narrated-captioned.mp4
```

## Step 8: Post it

`post.md` has a draft post and an optional reply, each with its character count (any URL counts as 23 on X). Read it against the video and make it yours: it is a draft, written only from your brief and the script.

`narrated.mp4` keeps your draft's picture untouched and adds 48 kHz AAC audio with `faststart`. X recommends H.264 video; if your editor exported HEVC (the script says so when it mixes), add `--reencode` to get H.264. Upload it, paste the post, done.

---

## What it cost and what we checked

The example above, a 38.92 second recording, cost **$0.069**: $0.061 for Grok to watch 20 frames and write six lines, and $0.008 for the speech. We checked the finished clip by having Grok speech to text transcribe it with the music in: every word was heard as written, and the mix measured -15.5 LUFS, a normal level for social video. Full numbers and options are in the [reference](../grok-voiceover.md).

## Troubleshooting

| What you see | What to do |
| --- | --- |
| `Set XAI_API_KEY ...` | Export your key in the same terminal: `export XAI_API_KEY=xai-...` |
| `ffprobe is not installed` | Install ffmpeg. |
| `answered 404 ... unknown voice id` | Check the id with `--list-voices`, or copy a cloned voice's id from its card menu in the console. |
| Grok narrates the wrong thing | Make the brief more specific, and hold that screen longer in your edit. |
| `N line(s) could not fit and start late` | Shorten those lines in `script.json` and rerun with `--script`. |
| Watching takes over a minute | Normal for grok-4.7 with many frames. `--every 2` halves the frames; `--model grok-4.3` is about four times faster. |

## Next

- [Talk to your avatar with Grok Voice](talk-to-your-avatar-with-grok-voice.md): live, speech to speech, with a 3D face.
- [Grok voiceover reference](../grok-voiceover.md): every option, output and step in detail.
- [three.ws for Grok](../grok.md): everything else three.ws does with Grok.
