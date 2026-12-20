# Grok makes 3D. three.ws makes it real.

The launch film for the four three.ws tools built on Grok, made 2026-12-20 to answer
OpenAI's GPT-6.3 Astra launch (2026-12-11). Astra launched with a blog post, benchmark
claims and no demo. This film shows each claim working instead: every shot is a recorded
run, and every number on screen comes from that run's own report.

| File | What it is |
| --- | --- |
| [grok-3d-launch.mp4](grok-3d-launch.mp4) | **The one to post.** 67 s, 1920x1080, narrated. Three beats: type a move, film anyone, Grok Build fixes your 3D. |
| [grok-3d-launch-with-printable-part.mp4](grok-3d-launch-with-printable-part.mp4) | 80 s. Adds "Snap a broken part" (photo-to-printable-part). Post this one only once that repository is public; it is private while its release is on hold. |
| `*.srt` | Captions from the exact speech timings. Upload them with the video on X. |
| [narration.json](narration.json), [narration-with-printable-part.json](narration-with-printable-part.json) | The narration, written by hand and voiced by Grok text to speech (voice `eve`). |
| [cards.json](cards.json) | Every title card and caption in the film. |
| [run/](run/) | The live run behind beat 1: its report, plan, timing marks and the GLB the hero shot renders. |

The X thread is [docs/x-posts/2026-12-grok-3d-launch-thread.md](../../docs/x-posts/2026-12-grok-3d-launch-thread.md).

## Where each number comes from

| On screen | Source |
| --- | --- |
| "a victory dance": 2 min 44 s, $0.87, first take, 74/100 | Live run of [prompt-to-3d-animation](../../integrations/grok/prompt-to-3d-animation/) on 2026-12-20 with `grok-imagine-video-1.5`. [run/victory-dance-report.json](run/victory-dance-report.json): `totalUsd` 0.866928, take 1 score 74, passed. [run/victory-dance-marks.json](run/victory-dance-marks.json): `start` 4.6 s to `saved` 168.8 s. |
| 100% of frames tracked, 0 low-confidence | The quality report in the [Video to Motion demo](../../integrations/grok/three-ws-video-to-motion/listings/images/demo.mp4) (`tracked_share` 1.0). Clip: "Beautiful Igbo cultural dancers" by Akum20, CC0, Wikimedia Commons. |
| STEP, STL, 3MF and the printability checks | The [photo-to-printable-part demo](../../integrations/grok/photo-to-printable-part/docs/demo.mp4). Its input is the bracket test image, so the captions say "one photo", not "your phone photo". |
| 16.7 MB to 3.7 MB, SSIM 0.97 or better | The recorded Grok Build session in the [3D Toolkit demo](../../integrations/grok/three-ws-3d-toolkit/listings/assets/demo.mp4) (worst view 0.985). |

Sped-up footage carries an "xN" marker in the corner for as long as it is sped up.

## Rebuild it

Everything runs on a machine without a GPU. The hero shot is rendered one frame at a time, so it plays smoothly anyway.

```bash
W=/path/to/work                      # anything outside the repo
APP=integrations/grok/prompt-to-3d-animation/examples/prompt-to-3d-animation/typescript
(cd $APP && npm install && npx playwright-core install chromium)

# 1. Record a live run (needs XAI_API_KEY; about $0.87 with the full video model)
KEEP=$W/rec bash integrations/grok/prompt-to-3d-animation/media/record-demo.sh "a victory dance"
git checkout -- integrations/grok/prompt-to-3d-animation/media/   # the recorder also rewrites the mirror's own demo

# 2. Hero shot from the run's GLB, then the cards
node scripts/grok-3d-launch/hero-render.mjs $APP/output/victory-dance/victory-dance.glb $W/hero.mp4 \
  --seconds 8 --orbit 50 --three $APP/node_modules/three --pw $APP/node_modules/playwright-core
node scripts/grok-3d-launch/cards.mjs marketing/grok-3d-launch/cards.json $W/cards \
  --fonts public/fonts --pw $APP/node_modules/playwright-core

# 3. Cut both versions, then voice them
python3 scripts/grok-3d-launch/build-film.py . $W
node scripts/grok-voiceover.mjs $W/launch-no-ptp.mp4 --script marketing/grok-3d-launch/narration.json \
  --voice eve --say "three.ws=three dot W S" --say "3MF=three M F" --reencode --out $W/vo
```

A new run gives new numbers. Update `cards.json` (`l1c`) and the narration from the new
`report.json` before cutting, and the start times in the narration if a segment length changes.

`build-film.py` reads the timing marks of the recording, so the four "Grok plans it, Grok
Imagine films it" shots follow the new run automatically. The source times of the other demos
are fixed in its `SEGS` list.

## Cost of making it

The live run cost $0.87. Grok text to speech for both cuts cost about $0.03.
