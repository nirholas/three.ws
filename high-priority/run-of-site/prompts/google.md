# Google prompts

Three models, three jobs. Limits checked 2026-12-15 against [Google's docs](https://aistudio.google.com/docs/omni).

| Model | Job | Limits that matter |
| --- | --- | --- |
| Gemini 4 Neon (`gemini-4-neon`) | Critic. Watches each cut and writes timecoded notes | Text output only |
| Nano Banana 3 (`gemini-nano-banana-3`) | Style stills and first frames | Up to 8K, about $0.05 at 2K |
| Gemini Omni 1.2 Flash (`gemini-omni-1.2-flash`) | Live-action plates P7a to P7d and P8 | 3 to 15 s. First and last frame mode is 3 to 10 s. Up to 6 reference images. 1080p and 4K are upscaled |

Omni has no negative prompt field, so exclusions go in the text. It also cuts between shots unless you ask for a single unbroken scene.

## Nano Banana 3: style stills

Make these before any video. They are the style references for every other tool. Run each at 2K, 16:9, and pick one winner per space.

**Shared look.** Paste this at the top of each still prompt:

```text
Cinematic production still, 35mm lens, deep focus, eye level. Near-black space, background value #0a0a0b. Matte physical materials only. Cool grey half-shadow everywhere, except one warm light source at chest height that shifts from orange #ff9a56 through pink #ff5fa2 to violet #8b6cff. The light falls off quickly and leaves the distance dark. Large blank mid-grey rectangular panels, 16:10, perfectly flat and completely empty, are built into the architecture. No people, text, letters, numbers, logos, screens, interface elements, lens flare, glass, floating particles or neon strips.
```

**Foundry (P2):**

```text
A long casting hall of raw cast concrete and worn aluminium. A straight row of tall gates recedes to the vanishing point, each gate framed by one blank panel on either side. Unglazed clay dust on the floor, with a clear running line down the middle. The warm light is between the second and third gate.
```

**Stage (P3):**

```text
Backstage of a huge empty theatre. Canvas flats stand at loose angles like a paper maze, with blank panels set into them. Black rigging, plain lighting bars and wooden floorboards with scuff marks. The warm light comes from behind the nearest flat and shows its weave.
```

**Mind (P4):**

```text
A vast dark hall like an old telephone exchange. Walls of small brass lamps, thousands of them, in strict rows between blank panels. Only the lamps nearest the camera are lit, each a tiny warm point. The floor is polished black stone with soft, dim reflections.
```

**World (P5):**

```text
A wide plain at blue hour. Blank panels stand upright in the ground like free-standing doors, scattered at human scale into the distance. Behind one open door is a city street, behind another a hillside, behind another deep water. Real weather, low mist at ankle height.
```

**Exchange (P6):**

```text
A deep narrow canyon of layered dark stone, seen from a path along its floor. Hundreds of blank panels are set flush into both walls in irregular rows, rising out of sight. The warm light is small and far down the canyon, and its glow catches the panel edges.
```

**Library (P9):**

```text
Inside a tall round tower of dark limestone, camera on the floor looking straight up. Blank panels line the wall in neat rings, hundreds of rings, shrinking to a small circle of pre-dawn sky. The lowest three rings are warmly lit. The rest are dark.
```

## Omni: live-action plates

Send the matching still as the first image. Settings: 16:9, 1080p for finals and 720p for drafts. We add the runner, its shadow and every screen later, so surfaces must stay still and empty.

**P7a, the floor (5 s):**

```text
The image is the opening frame. A single unbroken scene, filmed as live action on a 35mm lens.

A quiet living room in late afternoon. Worn oak floorboards, a low sofa, a plant, one window on the left. The camera starts 30 centimetres above the floor and glides forward at walking pace for three metres, staying level, then settles to a stop by the fifth second. Dust moves in the window light. Nothing else moves.

The middle of the floor stays empty and evenly lit for the whole shot. Sound: quiet room tone, a distant street, one floorboard creak at the end.

Do not show people, animals, phones, screens, text or logos. Do not cut.
```

**P7b, the corner (5 s):**

```text
The image is the opening frame. A single unbroken scene, filmed as live action, handheld at chest height like someone walking.

An ordinary city street corner just after rain, early evening. Wet paving, a low wall, shop light spilling onto the ground from outside the frame. The camera walks forward for three seconds, slows, and stops two metres short of the wall. Small natural hand movement, no shake.

The paving in front of the wall stays clear. A few people are far away, out of focus, with no visible faces. Sound: light traffic, footsteps that stop when the camera stops.

Do not show readable signs, number plates, logos or text. Do not cut.
```

**P7c, the car (5 s):**

```text
The image is the opening frame. A single unbroken scene, filmed as live action from the middle of the back seat.

Inside a parked modern car at night, rain on the windscreen. The dashboard has one wide, plain, switched-off display: a flat matte black rectangle, always fully visible. Street light moves slowly across the seats. The camera pushes in gently toward the display and stops when it fills half the frame.

The display stays black and unlit. Sound: rain on the roof, a soft cabin hum.

Do not show people, hands, a phone, badges, dials with numbers, text or logos. Do not cut.
```

**P7d, the kitchen (5 s):**

```text
The image is the opening frame. A single unbroken scene, filmed as live action on a 35mm lens.

A dark family kitchen at night that leads to a closed back door. The camera moves from left to right along the counter at a steady running pace. As it passes, three warm lamps switch on one after another, at the first, second and third second, each brightening over half a second. The camera stops at the closed door. The door does not open.

Sound: three soft switch clicks that match the lamps, a fridge hum, silence at the door.

Do not show people, appliance brands, text, clocks or screens. Do not cut.
```

**P8, the quiet room (5 s):**

```text
The image is the opening frame. A single unbroken scene, filmed as live action, camera locked on a tripod.

A small empty concrete room with one high window. Soft grey morning light. A plain wooden table in the centre with nothing on it. Dust hangs in the light and slowly settles. The light brightens very slightly over the whole shot. Nothing else changes.

Sound: near silence, one faint clock tick per second.

Do not show people, screens, text or logos. Do not move the camera. Do not cut.
```

**To fix one thing in a good take,** continue the same conversation:

```text
Keep the camera move, framing, light and timing exactly as they are. Change only this: <one thing>. Leave everything else the same.
```

## Gemini 4 Neon: the critic

Attach the latest render and `shotlist.md`. Use high thinking. Start a fresh conversation for each round, so it does not defend its earlier notes.

```text
You are a senior commercial editor seeing this cut for the first time. Watch the attached video all the way through before reading the attached shot list.

Part 1, before the shot list. In five sentences or fewer: what is this film about, what product is it for, what do you remember, and where did you get lost?

Part 2, with the shot list. Give the ten most damaging problems, worst first. For each one:
- timecode, start and end
- what is on screen, described literally
- why it hurts the film
- the smallest change that fixes it

Look for: pages that cannot be recognised, shots that end before they register, two things competing for attention, camera speed that jumps, light that flashes, the runner lost against the background, sound that misses its picture, text that cannot be read in time, and any background that looks AI-generated.

Part 3. Name the three moments that work best and must not be touched.

Do not praise the film in general. If you cannot see or read something clearly, say so and do not guess. Do not comment on any timecode you did not actually observe.
```

**Claim check,** on the final cut:

```text
List every word that appears on screen in this video, in order, with its timecode, including readable text inside the web pages. Then mark anything that is a promise, number, price, comparison, or the name of a company, person or other project. Return a table: timecode, exact text, type. Write "unreadable" where you cannot read it. Do not guess.
```
