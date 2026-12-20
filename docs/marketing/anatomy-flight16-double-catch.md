# Starship Flight 16 double catch: an Anatomy cutaway built by Grok

Launch-day demo for 20 December 2026. Flight 16 is the first planned attempt to catch both stages (Booster 23 at about T+6.5 min, Ship 43 at about T+22 h 32 min). The launch window opens at 3:00 p.m. Central (21:00 UTC) from Orbital Launch Pad 2 at Starbase.

- Spec: [docs/anatomy/flight16-double-catch.spec.json](../anatomy/flight16-double-catch.spec.json) (65 parts, 190 instances, 23 moving, 5 effects, 4 flows, 13 tour steps, no normalizer warnings)
- Video: [public/x-media/anatomy-flight16/flight16-double-catch-grok.mp4](../../public/x-media/anatomy-flight16/flight16-double-catch-grok.mp4) (1920x1080, 30 fps, 39 s) and a hero still beside it
- Everything a visitor reads in the machine was written by Grok (grok-4.7, low reasoning effort). Nothing in the spec was hand-edited.

## How it was made

Grok wrote the spec from the same Anatomy system prompt the site uses (`systemPrompt()` in `api/_lib/anatomy/service.js`). Claude wrote the request and reviewed each round. Grok then revised its own spec after seeing screenshots of how it rendered. Four rounds, inputs in [docs/anatomy/flight16-grok-rounds/](../anatomy/flight16-grok-rounds/):

1. **Request** (`1-request.txt`): the vehicles, the facts, and the composition. The composition is a diorama with the booster held in the catch arms and the ship on its landing burn beside the tower, so one frame shows the whole double catch. The renderer moves parts in place but cannot fly a stage along a trajectory.
2. **Art direction** (`2-art-direction.txt`), with 4 screenshots: drop the section cut that sliced the vehicles in half, drop the far-off orbit ring that shrank everything, give the tower real presence, label 9 parts instead of 31, and put a big parent part in every tour focus.
3. **Layout** (`3-layout.txt`), with 3 screenshots: move the ship clear of the booster in the camera's view.
4. **Fact check** (`4-fact-check.txt`): the booster tanks were backwards (methane is the upper tank and oxygen the lower, with the downcomer running down through the oxygen tank). Also the ship's tank order, the 72 m booster length, no unconfirmed clamp count, the real reason vacuum bells stay off at sea level, the 13-then-3 engine landing burn, "payload bay" not "cabin", and no axis names in visitor text. The tank order was checked against the audited featured design ([rocket-engines-review.md](../anatomy/rocket-engines-review.md)).

The first round was a bake-off of eight drafts across grok-4.20 (reasoning and non-reasoning) and grok-4.7 (low, medium, default and high effort). With the detailed request, grok-4.7 at low effort wrote the richest drafts (87 to 106 parts) in 3 to 5 minutes. Medium and default took 11 to 23 minutes and were no better. Total xAI spend on the internal key: **$3.07**, logged in `~/.config/xai/spend-log.tsv`.

Tools (internal, localhost, `XAI_API_KEY` from `~/.config/xai/env`):

```bash
node scripts/anatomy-grok-bakeoff.mjs --model grok-4.7 --effort low --max 60000 --tag a --prompt "$(cat docs/anatomy/flight16-grok-rounds/1-request.txt)" --out /tmp/f16
node scripts/anatomy-grok-refine.mjs --model grok-4.7 --effort low --request req.txt --draft a.txt --notes notes.txt --shots 01-open.png,step-08.png --out /tmp/f16 --tag b
node scripts/anatomy-local-preview.mjs --spec /tmp/f16/b.json --out /tmp/f16/shots      # every state, nothing saved
node scripts/anatomy-demo-video.mjs --spec docs/anatomy/flight16-double-catch.spec.json --base http://127.0.0.1:3016 \
  --out public/x-media/anatomy-flight16/flight16-double-catch-grok.mp4
```

## Publishing (owner)

The "Built by Grok · grok-4.7" credit comes from the `writer` field on publish, which only the `feat/anatomy-grok` branch reads. Production today would save the machine as an ordinary publish with no credit, and that cannot be changed later from the API. So ship `feat/anatomy-grok` first, then publish:

```bash
jq -n --slurpfile s docs/anatomy/flight16-double-catch.spec.json \
  '{action:"publish", writer:"grok-4.7", prompt:"Starship Flight 16: how the first attempt to catch both stages works", spec:$s[0]}' \
| curl -s -X POST https://three.ws/api/anatomy -H 'content-type: application/json' --data-binary @- | jq '.design.url, .warnings'
```

The machine itself names no logos. Its title and subtitle use the flight and vehicle names as nominative references.

## Post copy (drafts)

Video post, before launch:

> Tonight Starship tries to catch both stages with the tower for the first time.
>
> Grok built this interactive cutaway of the plan: Booster 23 in the chopsticks about 6.5 minutes after liftoff, Ship 43 on its landing burn about 22.5 hours later.
>
> Rotate it, explode it, click any part: <design url>

Shorter:

> Grok built an interactive 3D cutaway of tonight's Starship Flight 16 double catch. 65 parts and a 13-step tour, every part description and tour step written by Grok. <design url>

Reply under the first post (the process, which is the part builders ask about):

> How: Grok 4.7 wrote the machine as a spec, looked at screenshots of its own render, and revised it 3 times, including fixing its own tank order. $3 of API calls. three.ws/anatomy

## After the flight

The machine describes the plan and never claims a result. Once the outcome is known, give Grok the result and ask for a revised summary, steps 1, 8, 12 and 13, and the booster and ship descriptions. Publish that as a new design (each publish gets its own permalink) and quote the first post with it.
