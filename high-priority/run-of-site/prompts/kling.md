# Kling 4.0 prompts

Kling gets the shots that change shape between fixed poses, because it accepts up to 10 keyframes along one clip: P1, P3 and P10. It is also the backup for any Seedance plate.

**Limits** (checked 2026-12-15): 3 to 30 s per clip. Up to 15 reference assets in the app. On Runway's API, 10 keyframes and images combined, plus 5 videos. 1080p everywhere, 4K and HDR on the API.

Run drafts at 720p. Use 1080p for finals, and 4K only for P10, which we hold on and reuse for the poster. Turn audio off.

## P1. The cursor stands up, 5 seconds

Upload the six approved stills from [ChatGPT prompt 1](chatgpt.md#1-keyframes-for-the-cursor-standing-up-p1) as keyframes at 0.0, 0.8, 1.4, 2.4, 3.6 and 5.0 seconds.

```text
One continuous shot, locked camera, 50mm lens, low angle. Use the keyframes in order as exact poses. The hall, the blank panel, the camera and the light never change.

A slim bar of warm white light rests flat against a blank panel. It tips forward and falls with real weight, accelerating. It hits the concrete and bends once in the middle like a spine, then springs back. A thin ring of dust rolls outward. From the bar, thin white wireframe lines grow into ribs, shoulders, arms, hips and legs, in that order, quickly and precisely, like a drawing being finished. The figure pushes up from one knee, lifts its head, and shifts its weight onto its front foot, ready to run.

It moves like a person standing up for the first time: one small loss of balance at 3.2 seconds, corrected at once. An orange glow fades up in its chest from 3.0 seconds.

A plain mannequin with no face, hair or clothing. One figure only. No text, logos, sparks, electricity, flashes, lens flare or camera movement.
```

We replace the panel and the final pose with our own render, so the cut into the code-rendered run is hidden by the runner's first step.

**Backup if the figure warps:** generate 0.0 to 1.4 s only (the fall and the bend). We build the limbs in three.js.

## P3. Stage, 10 seconds

Upload the blockout as the reference video, the chosen stage still as a reference image, and the first and last blockout frames as keyframes at 0 and 10 seconds.

```text
One continuous travelling shot, 10 seconds, real-time speed. Follow the camera path, speed and framing of the reference video exactly. Take only materials, light and atmosphere from the reference image.

Backstage of a huge empty theatre. The camera weaves between tall canvas flats with blank grey panels set into them. The flats slide and turn on their own, opening a path just before the camera arrives and closing behind it, like a set change done by an expert crew that is never seen. Heavy canvas sways and settles after each move.

At 3 seconds the camera slows almost to a stop in a clear space with a plain dark backdrop, and holds until 5 seconds. Nothing moves during the hold. Then the flats part and it accelerates again.

Light: plain theatre lamps fade up one after another along the route, warm orange to pink. Every change is gradual.

Panels stay flat, blank and mid-grey. No people, curtains opening toward the camera, audience, text, logos, screens, smoke bursts, flashes, cuts or lens flare.
```

The hold from 3 to 5 seconds is for the sign-language shot, so it must be truly still.

## P10. Sky for the reveal, 9 seconds

The giant figure is our own render, because it is made of the real pages. Kling makes only the world around it.

Upload the reveal blockout as the reference video. The figure in it is a plain grey silhouette.

```text
One continuous shot, 9 seconds, real-time speed. Follow the camera path of the reference video exactly: a fast pull back and up that slows smoothly to a stop at 6 seconds and stays still.

An immense flat landscape of dark stone before dawn. Low mist lies in the hollows and slides slowly away from the centre, as if something huge had just stood up. The sky goes from near-black overhead to a thin line of warm light on the horizon. In the last three seconds the horizon brightens slightly and the mist at the centre glows faintly orange, then violet.

Keep the grey silhouette in the reference video as a plain, dark, featureless shape with the same outline. Do not add detail to it, and do not turn it into a person, statue or robot.

No sun disc, birds, aircraft, buildings, people, text, logos, lightning, flashes, cuts or lens flare.
```

## Mood test

The [Seedance mood test](seedance.md#mood-test-start-here-if-you-only-try-one-thing) also works here as a 30-second text prompt. Run both with the same text and compare them. It is the quickest way to see which model understands the idea.
