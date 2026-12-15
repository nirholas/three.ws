# Seedance 2.5 prompts

Seedance makes the long travelling plates: P2, P4, P5, P6 and P9. It is the best fit because it takes a video as a camera reference and runs up to 30 seconds in one take.

**Limits** (checked 2026-12-15): 4 to 30 s. Up to 30 images, 10 videos and 10 audio files, 50 in total. Reference video up to 30 s in total. Up to 1080p, and 4K on Runway's API. Some hosts stop at 720p.

**Reference names** depend on the host. These prompts use `@Image1` and `@Video1`. If your host uses plain "Image 1", drop the @. The numbers follow upload order, so check them before sending.

**For every plate, upload:**
1. `@Video1`: the blockout clip from [Claude prompt 3](claude.md#3-export-camera-moves-for-the-video-models)
2. `@Image1`: the chosen style still for that space
3. `@Image2`: the last frame of the blockout

Draft at 480p until the camera and materials are right, then run two finals at 1080p. Turn audio off, because our score replaces it. Change one thing per retry.

**If a take drifts from the blockout,** add this to CAMERA: "Match @Video1 exactly. If anything conflicts, the camera path in @Video1 wins."

## Mood test (start here if you only try one thing)

A 30-second sketch of the whole idea, for judging tone. Text only, no uploads. It is not for publishing.

```text
FORMAT: 30 seconds, 16:9, one continuous take, real-time speed.

STARTING STATE: A near-black empty hall with a matte concrete floor. One tall blank off-white panel stands on the left. A slim upright bar of warm white light, the height of a person, rests against it.

TIMELINE:
0-4 seconds: The bar tips forward, falls out of the panel, hits the floor and bends like a spine. Thin white wireframe limbs unfold from it. It stands as a plain faceless mannequin.
4-10 seconds: It sprints to the right. The camera swings in behind it at shoulder height and follows. It runs through a row of tall concrete gates lined with blank grey panels. At the third gate its wireframe fills in as solid clay.
10-16 seconds: The gates open onto a plain at blue hour, with blank panels standing like doors. It runs through one open door into a wet city street, and keeps running.
16-22 seconds: The street narrows into a deep stone canyon with hundreds of blank panels set into both walls. Each panel glows softly as the runner passes and stays lit behind it.
22-26 seconds: The canyon ends at a round tower. The runner goes straight up the inside wall, past rings of blank panels, toward a circle of pale sky.
26-30 seconds: It leaps from the top. The camera pulls back fast and far. The tower, canyon and gates are parts of one gigantic standing figure made of thousands of small panels. The giant slowly raises one hand.

CAMERA: Behind the runner at shoulder height from 5 seconds to 26 seconds, runner in the centre third, never overtaking. Pull back only after the leap. No cuts.

LIGHT: The runner carries the only warm light, at its chest, shifting from orange to pink to violet. Everything it has not reached stays in cool grey half-shadow. Light rises gradually and never flashes.

CONTINUITY: One runner, the same plain mannequin throughout, always running away from the camera.

ENDING STATE: The giant figure stands centred, hand raised, against a pre-dawn sky. The camera is still.

CONSTRAINTS: All panels are blank. No text, letters, logos, screens, faces, extra people, slow motion, lens flare or glass.
```

## P2. Foundry, 12 seconds

```text
FORMAT: 12 seconds, 16:9, one continuous take, real-time speed.

REFERENCE ROLES:
@Video1 controls only the camera path, speed, framing and the position of the gates and panels. Do not copy its flat grey shading.
@Image1 controls only materials, light and atmosphere. Do not copy its camera position.
@Image2 controls only the closing composition. Do not copy its flat grey shading.

STARTING STATE: Inside a long casting hall of raw concrete and worn aluminium. Tall gates stand in a straight row ahead, with a blank panel on each side of every gate.

TIMELINE:
0-4 seconds: The camera moves forward through the first gates at running speed. Pale clay dust on the floor is pushed aside along the middle line, as if by feet, but nobody is visible.
4-8 seconds: Between the gates, heavy moulds open on both sides and release low steam that stays below knee height. Their inner faces glow dull orange.
8-12 seconds: The gates grow taller and closer together. The last one opens onto darkness.

CAMERA: Follow @Video1 exactly from start to finish. Level horizon. No shake.

LIGHT: One warm light travels just ahead of the camera at chest height, orange shifting to pink. Each gate brightens gradually as it arrives and dims slowly behind.

CONTINUITY: Gates stay rigid and evenly spaced. Panels stay flat, matte, blank and mid-grey, with straight edges.

ENDING STATE: As in @Image2, camera at the last gate, darkness beyond.

CONSTRAINTS: No people, text, numbers, logos, screens, sparks flying at the camera, flashes, cuts, slow motion or lens flare.
```

## P4. Mind, 9 seconds

```text
FORMAT: 9 seconds, 16:9, one continuous take, real-time speed.

REFERENCE ROLES:
@Video1 controls only the camera path, speed, framing and the position of walls and panels. Do not copy its flat grey shading.
@Image1 controls only materials, light and atmosphere. Do not copy its camera position.
@Image2 controls only the closing composition. Do not copy its flat grey shading.

STARTING STATE: A dark hall like an old telephone exchange. Walls of small brass lamps in strict rows, with blank panels between them. All the lamps are off.

TIMELINE:
0-3 seconds: The camera moves forward. The lamps nearest to it switch on in a smooth wave that travels with the camera.
3-6 seconds: The wave splits into four lanes that run ahead along the walls and ceiling at different speeds, then join again.
6-9 seconds: The walls draw apart and fall into darkness. The lamps stay where they are and hang in open black space like a field of stars, steady and unblinking.

CAMERA: Follow @Video1 exactly. Level horizon. Slow down only where @Video1 slows down.

LIGHT: Only the lamps. Warm white, with a trace of violet in the distance. Each lamp takes half a second to reach full brightness and then stays on.

CONTINUITY: Lamps keep their rows until the sixth second. Panels stay flat, blank and mid-grey.

ENDING STATE: As in @Image2, camera almost still inside the field of lights.

CONSTRAINTS: No people, brains, neurons, circuit patterns, cables, text, logos, screens, flicker, cuts or lens flare.
```

## P5. World, 12 seconds

```text
FORMAT: 12 seconds, 16:9, one continuous take, real-time speed.

REFERENCE ROLES:
@Video1 controls only the camera path, speed, framing and the position of the doors and buildings. Do not copy its flat grey shading.
@Image1 controls only materials, light, weather and atmosphere. Do not copy its camera position.
@Image2 controls only the closing composition. Do not copy its flat grey shading.

STARTING STATE: A wide plain at blue hour with low mist. Blank panels stand upright in the ground like free-standing doors. The nearest one is open, and a city street is visible through it.

TIMELINE:
0-2 seconds: The camera runs at the open door and passes through the frame.
2-5 seconds: A real city street, wet from rain, with tall plain buildings on both sides. The camera runs down the middle of the empty road and turns left once at a junction. Puddles break as if something ran through them.
5-9 seconds: The road lifts at its far end and becomes a grassy hillside. The buildings sink away behind.
9-12 seconds: The camera crests the hill. A calm open square of pale stone lies below, with blank panels standing around its edge.

CAMERA: Follow @Video1 exactly, including the left turn. Height stays at 1.5 metres above the ground.

LIGHT: Blue hour throughout. One warm light stays just ahead of the camera and reflects in the wet road.

CONTINUITY: Building edges stay straight. Buildings do not change shape. Panels stay blank and mid-grey.

ENDING STATE: As in @Image2, camera still above the square.

CONSTRAINTS: No people, vehicles, readable signs, text, logos, billboards, screens, famous landmarks, cuts, slow motion or lens flare.
```

## P6. Exchange, 12 seconds

```text
FORMAT: 12 seconds, 16:9, one continuous take, real-time speed.

REFERENCE ROLES:
@Video1 controls only the camera path, speed, framing and the position of the walls and panels. Do not copy its flat grey shading.
@Image1 controls only materials, light and atmosphere. Do not copy its camera position.
@Image2 controls only the closing composition. Do not copy its flat grey shading.

STARTING STATE: The floor of a deep narrow canyon of layered dark stone. Hundreds of blank panels are set flush into both walls in irregular rows. One small sphere of warm light hovers at the right wall, at shoulder height.

TIMELINE:
0-3 seconds: The camera runs forward along the canyon floor. The sphere crosses from the right wall to the left in a smooth arc and is absorbed by the stone. The stone glows softly where it entered.
3-7 seconds: Two more spheres leave the left wall and cross back, one after the other. Each leaves a thin fading line of light in the air.
7-10 seconds: Spheres cross at many depths down the canyon, each on its own arc, never colliding. Their lines form a loose, readable web.
10-12 seconds: The camera rises to half the canyon's height and looks along the web.

CAMERA: Follow @Video1 exactly. Level horizon. Start rising at the tenth second.

LIGHT: The spheres are the only light, orange to pink to violet. They move steadily and never pulse or flash.

CONTINUITY: Walls stay rigid. Panels stay flat, blank, mid-grey and fixed in the stone.

ENDING STATE: As in @Image2, camera at half height, the web of light stretching away.

CONSTRAINTS: No coins with markings, currency symbols, charts, arrows, numbers, text, logos, people, screens, cuts, slow motion or lens flare.
```

## P9. Library, 10 seconds

```text
FORMAT: 10 seconds, 16:9, one continuous take, real-time speed.

REFERENCE ROLES:
@Video1 controls only the camera path, speed, framing and the position of the rings and panels. Do not copy its flat grey shading.
@Image1 controls only materials, light and atmosphere. Do not copy its camera position.
@Image2 controls only the closing composition. Do not copy its flat grey shading.

STARTING STATE: The bottom of a tall round tower of dark limestone. Blank panels line the wall in neat rings all the way up. Far above is a small circle of pale sky.

TIMELINE:
0-2 seconds: The camera tilts up and starts to climb close to the wall.
2-8 seconds: It climbs faster and faster in a wide, smooth spiral. Rings brighten as it arrives, each one blending into the next as a single rising tide of light.
8-10 seconds: The circle of sky grows until it fills the frame. The camera leaves the tower and slows.

CAMERA: Follow @Video1 exactly. One constant turning direction, clockwise. No shake.

LIGHT: Warm light rises with the camera, orange at the bottom to violet at the top. Brightness changes gradually. No strobing, even at top speed.

CONTINUITY: Rings stay level, evenly spaced and circular. Panels stay flat, blank and mid-grey.

ENDING STATE: As in @Image2, open pre-dawn sky, a thin stone rim at the bottom edge.

CONSTRAINTS: No books, people, stairs, text, logos, screens, birds, cuts, slow motion or lens flare.
```
