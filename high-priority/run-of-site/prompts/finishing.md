# Finishing and alternates

## Runway Aleph 2.0: one light over everything (optional)

Aleph edits existing video. Use it at the end if the code-rendered layer and the plates look like two different films. It takes 2 to 30 seconds of video and up to 5 guide images, so send the film in pieces of 28 seconds or less, split at act boundaries.

Send the composite **without** the page textures, then put the real pages back on top afterwards. Aleph would redraw the text.

```text
Keep the camera movement, framing, timing, composition and every object's position and shape exactly as they are. Change only the light and surface quality.

Make the whole scene feel photographed in one place by one camera: the same soft contrast, the same black level at #0a0a0b, natural light falloff from the warm source the runner carries, believable contact shadows under its feet, and subtle dust in the air close to the light. Concrete, aluminium, clay and canvas should look real and worn.

Flat grey panels stay flat, blank, evenly lit and unchanged, with straight edges. Do not add or remove objects. Do not add text, logos, lens flare, film grain, flicker or extra lights.
```

Accept the result only if panel corners move less than 2 px against the input.

## Bake-off scorecard

Before paying for full plates, run the first 5 seconds of [P2](seedance.md#p2-foundry-12-seconds) on Seedance 2.5, Kling 4.0 and Omni 1.2. Use the same blockout, still and prompt, with three takes each. Omni only takes reference clips of up to 3 seconds, so give it the first and last frame instead.

| Test | Weight | How to judge |
| --- | --- | --- |
| Camera matches the blockout | 35 | Measured pixel drift, from Claude prompt 4 |
| Panels stay flat, blank and straight | 25 | Count the frames where any panel warps or gains marks |
| Materials and light look real | 20 | Two people, blind, without model names |
| No forbidden content or flashes | 10 | Any failure scores zero |
| Usable takes out of three | 10 | One good take in three is the minimum |

Highest total gets P2, P4, P5, P6 and P9. If no model keeps its camera within 6 px or can be solved, use plates only as far backgrounds.

## Alternates

Use these only if a first choice fails. Figures in this table come from third-party pages, so check them with the vendor first.

| Model | Reported limits | Where it could help |
| --- | --- | --- |
| Luma Ray3.2 | New clips 5 or 10 s, video edits up to 20 s, 1080p, HDR with EXR export | P9 and P10, if we want real headroom in the sky |
| MiniMax H3 | 4 to 15 s, first and last frame, up to 2K | Backup for P7 |
| LTX 2.5 | Open weights, up to 20 s in the fast version | Unlimited drafts on our own GPU |
| Runway Gen-4.5 | 2 to 10 s, 720p, text or image input | Quick look tests only |

For any of them, start from the Seedance prompt. Keep STARTING STATE, TIMELINE, CAMERA, LIGHT and CONSTRAINTS. Drop the reference roles the model does not support, and cut the timeline to fit its length.

## Last checks on every plate

- [ ] No text, logo, interface, face or person that was not asked for
- [ ] Panels blank and straight in every frame, stepped through one at a time
- [ ] No flash: brightness rises over at least 6 frames
- [ ] First and last frames match the neighbouring acts
- [ ] Prompt, model ID, seed if given, references, date and cost saved beside the file
