# Eval: the simulation check over real OpenUSD exports (Newton baseline), 2026-12-08

**Status:** under evaluation. The simulation check (`workers/sim-validate`),
its API lane, the export report section and the download-menu panel are built
and tested; the GPU service is not deployed. These numbers are the Newton
baseline, run on a CPU host with sensors off. The NVIDIA engines (ovphysx for
physics, ovrtx for the sensor render) are licensed to run only on systems with
NVIDIA hardware (Product Specific Terms for Omniverse, D.2, section 8.15), so
they read `unavailable` here and only the deployed L4 service can run them. The
deploy and the service run are owner steps, listed in
[Reproduce](#reproduce). No ovphysx or ovrtx timing appears anywhere in this
document, and none will (NVIDIA Software License Agreement, section 8, item 9).

Work order: 875 (nvidia 25). Design:
[../builds/875-physics-checked-simready.md](../builds/875-physics-checked-simready.md).
Worker: [workers/sim-validate/README.md](../../../workers/sim-validate/README.md).
Exporter: [workers/usd-export/README.md](../../../workers/usd-export/README.md).
Raw results, one export per line:
[simready-physics-2026-12-08.json](./simready-physics-2026-12-08.json).
Export task ids: [simready-physics-2026-12-08-tasks.txt](./simready-physics-2026-12-08-tasks.txt).

## Headline

- **395 real exports checked; 365 were dropped; 155 passed (42%).** The other
  30 are not dropped by design: 13 buildings and 11 environments are static
  colliders, 4 plants and trees are static, and 2 rigged, animated people are
  kinematic.
- **Furniture passes most (14 of 18, 78%); vehicles least (1 of 26).**
- **Two causes:** the body is still moving after 6 s (`did_not_settle`, 195
  exports) and the body rests sunk into the floor (`penetrated_floor`, 45).
- **The exporter controls most of the sinking.** Its convex hulls carry up to
  thousands of points, and both engines cut a hull to 64 when they cook it. On
  24 failed exports, writing hulls already capped at 64 removed every
  `penetrated_floor` (22 to 0) and turned 7 into passes. That option is
  committed, off by default; turning it on for everyone is the owner's call.
- **The exporter labelled 15 people as 14 cm cameras,** because Forge's stored
  avatar framing says "facing the camera". The fix and its test are written and
  held for the owner, because they change what an existing prompt exports.

## What was measured

| | |
|---|---|
| Checker | `threews.sim.check.v2` (thresholds in [the worker README](../../../workers/sim-validate/README.md#thresholds)) |
| Engine | Newton 1.8.0 on Warp 1.20.0, XPBD solver, CPU, 240 Hz with 4 substeps, 10 iterations |
| Drops | 7 per asset from 20 cm: upright, tilted 17 degrees, on each side, upside down, and two seeded random orientations (seed 0); 6 s each |
| Pass | every drop comes to rest (0.05 m/s and 0.05 rad/s held for 0.5 s), rests no deeper than its penetration limit, never pushes a quarter of its smallest side through the floor, and gains no more than 10% energy |
| Sensors | off (the ovrtx render needs the L4 service) |
| Host | this shared 8-CPU machine, load 130 to 230 throughout |
| Run | 2026-12-08 from 07:47 UTC, in parallel shards |

## The sample

The exporter's own classifier sorts Forge creations into groups, and the
evaluation needs every group, not 300 sneakers. `eval_exports.py sample` read
the public Forge archive (`/api/forge-gallery?scope=archive&sort=fresh`, newest first), kept one
creation per distinct prompt, dropped prompts the classifier cannot place, and
kept up to 25 per group: 375 creations. `eval_exports.py export` sent each one
to the deployed `usd-export` worker with the creation's stored prompt and
category, exactly as the site does. All 375 exported. Five requests failed
once and succeeded on retry: four with "bufferView 4 reads past the end of the
binary chunk" while fetching the GLB, one with a worker "internal error". The
20 exports already in the bucket from earlier visitor requests were added,
for 395 in all.

## Results by class

| class (exporter group) | exports | labels | physics passed | failed | not applicable | unavailable or error | sensors passed |
|---|---|---|---|---|---|---|---|
| accessory | 15 | bag, glasses, jewelry | 8/15 (53%) | 7 | 0 | 0 | n/a |
| animal | 24 | bird, cat, creature, dog, fish, horse, reptile, rodent | 11/24 (46%) | 13 | 0 | 0 | n/a |
| apparel | 25 | garment | 16/25 (64%) | 9 | 0 | 0 | n/a |
| architecture | 13 | building | n/a | 0 | 13 | 0 | n/a |
| character | 27 | person | 6/25 (24%) | 19 | 2 | 0 | n/a |
| container | 26 | barrel, bottle, box, vase | 14/26 (54%) | 12 | 0 | 0 | n/a |
| electronics | 26 | camera, headphones, monitor, phone, speaker | 7/26 (27%) | 19 | 0 | 0 | n/a |
| environment | 11 | environment | n/a | 0 | 11 | 0 | n/a |
| equipment | 15 | gun, shield, staff, sword | 3/15 (20%) | 12 | 0 | 0 | n/a |
| food | 8 | fruit | 0/8 (0%) | 8 | 0 | 0 | n/a |
| footwear | 26 | shoe | 18/26 (69%) | 8 | 0 | 0 | n/a |
| furniture | 18 | bed, cabinet, chair, sofa, table | 14/18 (78%) | 4 | 0 | 0 | n/a |
| headwear | 26 | hat, helmet | 14/26 (54%) | 12 | 0 | 0 | n/a |
| instrument | 4 | musical instrument | 4/4 (100%) | 0 | 0 | 0 | n/a |
| kitchenware | 2 | pot | 0/2 (0%) | 2 | 0 | 0 | n/a |
| lighting | 5 | lamp | 2/5 (40%) | 3 | 0 | 0 | n/a |
| machine | 16 | device, robot | 8/16 (50%) | 8 | 0 | 0 | n/a |
| nature | 11 | crystal, rock | 6/11 (55%) | 5 | 0 | 0 | n/a |
| object | 2 | object | 2/2 (100%) | 0 | 0 | 0 | n/a |
| plant | 13 | mushroom, plant, tree | 0/9 (0%) | 9 | 4 | 0 | n/a |
| sports | 8 | ball | 1/8 (12%) | 7 | 0 | 0 | n/a |
| stationery | 1 | book | 0/1 (0%) | 1 | 0 | 0 | n/a |
| tableware | 16 | bowl, cup | 5/16 (31%) | 11 | 0 | 0 | n/a |
| tool | 12 | hammer, tool | 7/12 (58%) | 5 | 0 | 0 | n/a |
| toy | 19 | toy | 8/19 (42%) | 11 | 0 | 0 | n/a |
| vehicle | 26 | aircraft, bicycle, boat, bus, car, drone, spacecraft, tank | 1/26 (4%) | 25 | 0 | 0 | n/a |

"Passed" counts exports whose seven drops all passed, out of the exports that
were dropped. A class is the exporter's group, with its labels beside it.

## Why exports fail


| failure cause | exports |
|---|---|
| `did_not_settle` | 195 |
| `penetrated_floor` | 45 |

| engine | drop orientation | failed drops | causes |
|---|---|---|---|
| newton | random_0 | 90 | did_not_settle 76, penetrated_floor 17 |
| newton | random_1 | 119 | did_not_settle 111, penetrated_floor 17 |
| newton | side_x | 64 | did_not_settle 52, penetrated_floor 19 |
| newton | side_y | 74 | did_not_settle 69, penetrated_floor 15 |
| newton | tilt_17_x | 53 | did_not_settle 45, penetrated_floor 12 |
| newton | upright | 57 | did_not_settle 51, penetrated_floor 10 |
| newton | upside_down | 95 | did_not_settle 86, penetrated_floor 23 |

An export can fail for both causes, and a drop can carry both, so the counts
overlap. Upside-down and random drops fail most: they make the body tip or
roll onto a face its hulls describe worst.

### Still moving after 6 s (`did_not_settle`)

490 drops did not come to rest. Their speeds at the last frame:

| at 6 s | drops |
|---|---|
| under both rest limits (0.05 m/s, 0.05 rad/s), but not for a full 0.5 s | 218 |
| clearly moving (0.1 m/s or more, or 0.5 rad/s or more) | 114 |
| under the speed limit, turning a little over its limit | 128 |
| between those | 30 |

- 165 exports fail on `did_not_settle` alone. For 79 of them, every failed
  drop ends under both limits: they are settling, or flickering in and out of
  rest, when time runs out.
- 164 of the 490 drops are bodies under 1 kg.
- The median hull count is 17 for passing exports and 16 for failing ones, so
  hull count does not explain it.

Newton's XPBD solver, as configured here, has no damping and no sleeping, and a
light body on a few contact points keeps a small jitter. PhysX has both. The
rest rule is left as it is: whether these are the simulator's jitter or the
asset's fault is exactly what the ovphysx numbers from the deployed service
will show (same assets, same drops, a second engine), and changing the rule
before that would make the baseline meaningless. The 114 clearly moving drops
are real: wheels and round bodies rolling, thin bodies rocking on an edge.

### Sunk into the floor (`penetrated_floor`)

45 exports rest deeper than their limit in at least one drop. Of the 113
failed drops with this cause, 111 are rest depth and 2 are an impact-only pass
through. The cause is in the exporter; see the hull limit below.

## The checker rule changed once, from v1 to v2

The first run (checker v1, 115 exports, 2026-12-08 morning) read penetration at
the deepest instant of the whole drop. That failed a figure that dipped 1.4 cm
while toppling over and then rested 2 mm under the floor, which is solver slop,
not a broken asset. Checker v2 reads penetration over the final 0.5 s, when the
body is at rest, and separately fails anything that pushes a quarter of its
smallest side through the floor at any instant (a part going through, whatever
happens after). The rest rule did not change.

On the 115 exports both checkers ran, with the same seed (the engine is
deterministic):

| | v1 | v2 |
|---|---|---|
| passed | 40 of 102 | 47 of 102 |
| `penetrated_floor` | 25 | 9 |
| `did_not_settle` | 52 | 52 |

16 exports changed cause, every one by losing `penetrated_floor`. Committed in
`e2087c034f` with its tests.

## What the exporter controls

Task 7 of the order: fix what the exporter controls, test first, and leave any
change that alters existing exports for callers who did not ask to the owner,
with before and after numbers.

### 1. Hulls over the engines' 64-vertex limit (opt-in committed, default is the owner's)

CoACD writes convex hulls with as many points as the shape needs: a curved
chair's largest hull had 3,579. PhysX cooks every convex hull down to 64
vertices, and Newton does the same on import (`Mesh.MAX_HULL_VERTICES`). The
simulated hull is then a smaller shape inside the one in the file, and the body
rests on the smaller shape: the chair rested exactly on the floor by its
reduced hulls while its authored hulls read 8.55 cm below it.

Commit `85ab24fc32` adds `hull_vertex_limit` to the exporter: each hull is cut
to at most that many of its own points (Qhull's `TA` option) before it is
written, so what the engines simulate is what the file says. It is off unless a
request asks for it, and a request without it keeps its task id byte for byte
(pinned by `test_hull_limit.py`); the existing 20 tests in `test_export.py`
pass unedited.

Before and after on 24 failed exports from this run, re-exported locally from
their stored GLBs with the same prompt and category, both checked in Newton:

| export | label | default hulls | hulls capped at 64 | mass default | mass capped | hulls reduced |
|---|---|---|---|---|---|---|
| `1fe5600d6bb3` | aircraft | failed (penetrated_floor), 2/7 | passed, 7/7 | 1373.77 kg | 1373.77 kg | 11 of 11 |
| `3c68f5310d4b` | ball | failed (penetrated_floor), 3/7 | passed, 7/7 | 0.5624 kg | 0.5624 kg | 1 of 1 |
| `3233704e1de1` | bird | failed (penetrated_floor), 5/7 | passed, 7/7 | 9.556 kg | 9.1922 kg | 17 of 17 |
| `371a30e5e159` | bird | failed (did_not_settle, penetrated_floor), 5/7 | failed (did_not_settle), 6/7 | 7.8379 kg | 7.8379 kg | 4 of 4 |
| `16d9a0ee1ae1` | boat | failed (did_not_settle, penetrated_floor), 3/7 | failed (did_not_settle), 3/7 | 4230.37 kg | 4230.37 kg | 20 of 24 |
| `2279a27abc37` | boat | failed (did_not_settle, penetrated_floor), 3/7 | failed (did_not_settle), 3/7 | 8989.21 kg | 8801.22 kg | 24 of 24 |
| `1d5a8689c035` | bus | failed (did_not_settle, penetrated_floor), 1/7 | failed (did_not_settle), 1/7 | 6830.13 kg | 6724.01 kg | 15 of 15 |
| `f149d19c6f7d` | camera | failed (did_not_settle), 5/7 | failed (did_not_settle), 5/7 | 0.063 kg | 0.0613 kg | 13 of 13 |
| `1b51536c16ed` | car | failed (did_not_settle, penetrated_floor), 3/7 | failed (did_not_settle), 3/7 | 1237.16 kg | 1226.21 kg | 24 of 24 |
| `6ef7271385b5` | chair | failed (penetrated_floor), 3/7 | passed, 7/7 | 26.6743 kg | 26.6743 kg | 8 of 8 |
| `48a9b711e298` | creature | failed (did_not_settle, penetrated_floor), 2/7 | failed (did_not_settle), 2/7 | 36049.7 kg | 36049.7 kg | 23 of 24 |
| `3ec057e8f0e0` | garment | failed (did_not_settle), 2/7 | failed (did_not_settle), 2/7 | 10.4842 kg | 10.26 kg | 24 of 24 |
| `562766c94cff` | gun | failed (did_not_settle, penetrated_floor), 4/7 | failed (did_not_settle), 6/7 | 68.2334 kg | 67.0582 kg | 13 of 15 |
| `2a81414b2c99` | lamp | failed (penetrated_floor), 6/7 | failed (did_not_settle), 6/7 | 23.6152 kg | 23.6152 kg | 8 of 9 |
| `0db7651062df` | person | failed (did_not_settle, penetrated_floor), 0/7 | failed (did_not_settle), 3/7 | 131.631 kg | 125.176 kg | 14 of 14 |
| `5ff1cd000576` | person | failed (did_not_settle, penetrated_floor), 5/7 | failed (did_not_settle), 5/7 | 216.885 kg | 212.528 kg | 22 of 24 |
| `590cfef8bd0e` | phone | failed (did_not_settle, penetrated_floor), 4/7 | failed (did_not_settle), 5/7 | 0.1996 kg | 0.1996 kg | 1 of 1 |
| `59841889f738` | robot | failed (penetrated_floor), 5/7 | passed, 7/7 | 169.724 kg | 169.724 kg | 22 of 23 |
| `150f194c743d` | spacecraft | failed (did_not_settle, penetrated_floor), 0/7 | failed (did_not_settle), 3/7 | 2239.38 kg | 2175.31 kg | 11 of 11 |
| `1578f274efdb` | spacecraft | failed (did_not_settle, penetrated_floor), 3/7 | failed (did_not_settle), 3/7 | 2383.01 kg | 2331.19 kg | 10 of 10 |
| `6f7c22b64379` | spacecraft | failed (did_not_settle, penetrated_floor), 3/7 | failed (did_not_settle), 3/7 | 1245.96 kg | 1245.96 kg | 10 of 10 |
| `7296355ba38f` | staff | failed (did_not_settle, penetrated_floor), 0/7 | failed (did_not_settle), 0/7 | 641.934 kg | 641.934 kg | 6 of 6 |
| `48f88647dfe9` | table | failed (penetrated_floor), 5/7 | passed, 7/7 | 57.2735 kg | 57.2735 kg | 6 of 6 |
| `6aaaba90e8f4` | vase | failed (penetrated_floor), 4/7 | passed, 7/7 | 8.1934 kg | 8.1934 kg | 7 of 7 |

| over the 24 | default hulls | capped at 64 |
|---|---|---|
| passed | 0 | 7 |
| `penetrated_floor` | 22 | 0 |
| `did_not_settle` | 16 | 17 |
| drops passed | 76 of 168 | 108 of 168 |
| mass change | | 0% median, -4.9% at most |

The cap removes the sinking; it does not touch `did_not_settle` (one lamp that
used to sink now rocks instead). A capped hull is inscribed in the original,
so the mass from hull volume drops by up to 5%. Making it the default changes
every new export, so it needs `EXPORTER_VERSION` bumped (new task ids, the old
cached exports untouched) and `hull_vertex_limit=64` as the request default:
that is the owner's decision, recorded in the owner actions.

### 2. Camera framing read as the subject (fix written, held for the owner)

Forge stores the framing it adds to a prompt. The avatar library's framing
(`AVATAR_FRAMING` in `api/_lib/seed-prompts.js`) reads "full body visible from
head to feet, standing straight and facing the camera, ...". The classifier
takes the first clause that names a known object. For "a cricketer in whites
with pads, gloves and a bat held down at the side, full body visible ... facing
the camera, ..." no clause names a known object until "camera", so the
cricketer was exported as a camera: 14 cm tall and 63 g, a pocket-sized prop
in a simulator.

The status records of all 395 exports carry the exact prompt each request
sent. 17 are labelled `camera`. One is a real film camera. 15 are people
(royal guard, astronomer, fencer, stage magician, terraforming engineer,
exobiologist, forest hunter, colony farmer, a young man in a hoodie, stonemason,
station medic, elven archer, orc chieftain, cricketer, hazmat technician), each
scaled to 14 cm and 59 to 118 g. The last is a chat message pasted as a prompt
("Act as a senior Three.js developer ...").

The fix: words that say where the camera is ("facing the camera", "camera
angle") or what the picture leaves out ("no hands, no people", "without a
hat") are removed before matching, and "full body" joins the person phrases,
where it only decides when the subject's own words named nothing known. Its
test (`test_framing.py`, 6 cases) fails on the committed classifier for the
reason above and passes with the fix; `test_export.py` and
`test_hull_limit.py` pass unchanged with it.

Before and after over the 395 stored prompts:

| | exports |
|---|---|
| unchanged | 379 |
| person labelled camera (0.14 m) becomes person (1.75 m) | 15 |
| the pasted chat message: camera becomes rodent (it mentions a mouse) | 1 |

Three of the 15 were re-exported locally with the fix from their stored GLBs and
dropped in Newton, before and after:

| export | before | after |
|---|---|---|
| cricketer (`f149d19c6f7d`) | camera, 0.14 m, 63 g: failed (`did_not_settle`), 5 of 7 drops | person, 1.75 m, 134.8 kg: passed, 7 of 7 |
| royal guard (`14af00e20f91`) | camera, 0.14 m, 81 g: failed (`did_not_settle`), 5 of 7 | person, 1.75 m, 173.6 kg: passed, 7 of 7 |
| young man in a hoodie (`8efc8735febd`) | camera, 0.14 m, 59 g: failed (`did_not_settle`), 4 of 7 | person, 1.75 m, 153.2 kg: failed (`penetrated_floor`), 3 of 7 |

At the right size two of the three pass. The masses come from hull volume at
the person density and read heavy for a 1.75 m figure (convex hulls fill the
gaps between arms and body); that is the same mass rule every person export
already uses, so the fix does not change it.

Because it changes what an existing prompt exports, it is not committed. The
patch (classifier and test) is held at
`.git/work-orders/held/875-usd-export-framing-classifier.patch` and applies
cleanly to `main`; applying it also needs an `EXPORTER_VERSION` bump so cached
exports of those prompts are redone.

### 3. Seen, not changed

- **People named by a word the table does not know take the first accessory
  word instead.** A hiker "in a large framed backpack" is a bag; so are a
  climber with a chalk bag and a commuter with a laptop bag. The table has 30
  person words; occupations and roles are open-ended. Widening it changes
  existing exports too, so it is listed for the owner with the camera fix.
- **25 of the 27 people are unrigged figures, exported as dynamic rigid
  bodies.** A standing figure on two small feet is the hardest shape to rest:
  6 of 25 passed.
- **One export is older than its classifier.** A go-kart exported before
  `ff76f16954` (karts as 1.8 m vehicles) is still served from the cache as a
  generic object, because the exporter version did not change with that fix.
- **The five transient export failures** did not reproduce: each GLB downloads
  and decodes with every accessor intact, and the retry succeeded.

## Time

Newton on this host's CPU, seven 6 s drops per asset: median 132 s, max 483 s,
over 365 assets, with the machine's load average between 130 and 230 on 8 CPUs.
The v1 run, under lighter load, had a median of 39 s. This is Newton's own time
and nothing else; no ovphysx or ovrtx timing is recorded or published.

## What the deployed service adds

On the L4 service the same command runs ovphysx beside Newton (the two must
agree, or the check says so) and renders each asset with ovrtx from four
cameras to confirm the semantic labels come back. Those results replace the
"unavailable" engine and the "off" sensors here; their pass rates will be
added to this document. Their timing will not.

## Reproduce

Everything an agent could run is in this document. From `workers/sim-validate/`
with its requirements installed (Python 3.12, `pip install -r
requirements.txt`; the NVIDIA packages install but report `unavailable` off an
NVIDIA host):

```
# the sample and the exports (needs the worker key; read, never printed)
python eval_exports.py sample --per-group 25 --out sample.json
USD_EXPORT_KEY="$(node ../../scripts/read-service-env.mjs '^GCP_RECONSTRUCTION_KEY$' --raw)" \
  python eval_exports.py export --creations sample.json \
  --worker https://usd-export-service-lp642k3kpa-uc.a.run.app --tasks-out tasks.txt

# this run: Newton only, CPU, sensors off, over the committed task list
python eval_exports.py check --local --engines newton --no-sensors --seed 0 \
  --tasks ../../docs/nvidia/evals/simready-physics-2026-12-08-tasks.txt --out eval.json
python eval_exports.py report eval.json
```

The owner's service run, after the deploy in
[the worker README](../../../workers/sim-validate/README.md#deploy):

```
URL=$(gcloud run services describe sim-validate --region europe-west4 --format='value(status.url)')
SIM_KEY="$(node ../../scripts/read-service-env.mjs '^GCP_RECONSTRUCTION_KEY$' --raw)" \
  python eval_exports.py check --service "$URL" \
  --tasks ../../docs/nvidia/evals/simready-physics-2026-12-08-tasks.txt --out eval-service.json
python eval_exports.py report eval-service.json
```

## Every export

`drops passed` is out of seven. Exports that were not dropped (static or
kinematic bodies) read `not_applicable` with the reason.

| export | class | label | physics | causes | drops passed |
|---|---|---|---|---|---|
| `3f4596540b9b` | accessory | bag | failed | did_not_settle | newton 6/7 |
| `477742a5384f` | accessory | bag | passed |  | newton 7/7 |
| `5f2d03beeb9a` | accessory | bag | failed | did_not_settle | newton 3/7 |
| `6d9e1603c8b1` | accessory | bag | passed |  | newton 7/7 |
| `848286f28973` | accessory | bag | failed | did_not_settle | newton 5/7 |
| `a88760190720` | accessory | bag | passed |  | newton 7/7 |
| `b2be6db24668` | accessory | bag | passed |  | newton 7/7 |
| `0abc55116197` | accessory | glasses | passed |  | newton 7/7 |
| `0dea799b932a` | accessory | glasses | passed |  | newton 7/7 |
| `5075d0f8a224` | accessory | glasses | failed | did_not_settle | newton 5/7 |
| `2124c1fc017a` | accessory | jewelry | failed | did_not_settle | newton 5/7 |
| `41fd97dc569a` | accessory | jewelry | failed | did_not_settle | newton 5/7 |
| `65ebe9297ec0` | accessory | jewelry | failed | did_not_settle | newton 3/7 |
| `6d813a29b4be` | accessory | jewelry | passed |  | newton 7/7 |
| `b842fc6873ee` | accessory | jewelry | passed |  | newton 7/7 |
| `3233704e1de1` | animal | bird | failed | penetrated_floor | newton 5/7 |
| `371a30e5e159` | animal | bird | failed | did_not_settle, penetrated_floor | newton 5/7 |
| `5ce7b358b2d7` | animal | bird | failed | did_not_settle | newton 6/7 |
| `a3348426ade8` | animal | bird | failed | did_not_settle | newton 5/7 |
| `abdbd9b999a2` | animal | bird | passed |  | newton 7/7 |
| `35c5d06de593` | animal | cat | passed |  | newton 7/7 |
| `5cc4fce671df` | animal | cat | failed | did_not_settle | newton 6/7 |
| `8b1abada0595` | animal | cat | failed | did_not_settle | newton 6/7 |
| `48a9b711e298` | animal | creature | failed | did_not_settle, penetrated_floor | newton 2/7 |
| `ae36ed76afb2` | animal | creature | failed | did_not_settle | newton 3/7 |
| `221f5178e19c` | animal | dog | passed |  | newton 7/7 |
| `418123655a1a` | animal | dog | failed | did_not_settle | newton 4/7 |
| `5064b38283a0` | animal | dog | passed |  | newton 7/7 |
| `532b197d9df6` | animal | dog | passed |  | newton 7/7 |
| `afb04381c1ae` | animal | dog | passed |  | newton 7/7 |
| `bee6341918f1` | animal | fish | passed |  | newton 7/7 |
| `09b91f08bbac` | animal | horse | passed |  | newton 7/7 |
| `7efef159c04b` | animal | horse | failed | did_not_settle | newton 6/7 |
| `093137cb0cde` | animal | reptile | failed | did_not_settle | newton 6/7 |
| `64af0b6bc715` | animal | reptile | passed |  | newton 7/7 |
| `a3f0f15dba74` | animal | reptile | passed |  | newton 7/7 |
| `ff045eccbb00` | animal | reptile | failed | did_not_settle, penetrated_floor | newton 5/7 |
| `593c90a00cc2` | animal | rodent | failed | did_not_settle | newton 5/7 |
| `621a839b0684` | animal | rodent | passed |  | newton 7/7 |
| `10ad438bfece` | apparel | garment | passed |  | newton 7/7 |
| `2e6b942613b4` | apparel | garment | passed |  | newton 7/7 |
| `3139cb979bee` | apparel | garment | passed |  | newton 7/7 |
| `371e0da14c19` | apparel | garment | passed |  | newton 7/7 |
| `3b00b4ecc8b9` | apparel | garment | passed |  | newton 7/7 |
| `3ec057e8f0e0` | apparel | garment | failed | did_not_settle | newton 2/7 |
| `4027a815115b` | apparel | garment | passed |  | newton 7/7 |
| `43f0a7091e7e` | apparel | garment | failed | did_not_settle | newton 5/7 |
| `5d01a40abbc6` | apparel | garment | passed |  | newton 7/7 |
| `5efe9f6e20d5` | apparel | garment | failed | did_not_settle | newton 4/7 |
| `76d7d573c384` | apparel | garment | passed |  | newton 7/7 |
| `7969fb053cf4` | apparel | garment | passed |  | newton 7/7 |
| `7fd0fc0803a6` | apparel | garment | failed | did_not_settle | newton 6/7 |
| `8766748af6a5` | apparel | garment | passed |  | newton 7/7 |
| `89c90fb70cc0` | apparel | garment | passed |  | newton 7/7 |
| `8c928e91add2` | apparel | garment | passed |  | newton 7/7 |
| `8ee39eb37653` | apparel | garment | passed |  | newton 7/7 |
| `a8996b4dfbd2` | apparel | garment | failed | did_not_settle | newton 5/7 |
| `c802d36bfe39` | apparel | garment | failed | did_not_settle, penetrated_floor | newton 0/7 |
| `d19b8a5d52eb` | apparel | garment | failed | did_not_settle | newton 5/7 |
| `d2cc09c146ba` | apparel | garment | failed | did_not_settle | newton 4/7 |
| `d6a46e3070eb` | apparel | garment | failed | did_not_settle | newton 6/7 |
| `ed1c9d52aed0` | apparel | garment | passed |  | newton 7/7 |
| `f9c65d9a539e` | apparel | garment | passed |  | newton 7/7 |
| `fb8f0e69325d` | apparel | garment | passed |  | newton 7/7 |
| `1067d1af80ef` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `1877136e361d` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `1fdbabe6b408` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `32475bb66f9c` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `40efcd386b91` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `6898147ecab4` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `93f93b047612` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `9c3c8e6364ce` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `a995a297daf4` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `afca600186aa` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `d7996b5005ca` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `e5074416063e` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `f3e90ab5aee3` | architecture | building | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `0db173ccccd2` | character | person | failed | did_not_settle | newton 2/7 |
| `0db7651062df` | character | person | failed | did_not_settle, penetrated_floor | newton 0/7 |
| `115cb7104949` | character | person | failed | did_not_settle | newton 6/7 |
| `1a2242b995f4` | character | person | failed | did_not_settle | newton 3/7 |
| `1bcd6f9923f6` | character | person | passed |  | newton 7/7 |
| `2c21b78c1195` | character | person | passed |  | newton 7/7 |
| `37ced647117c` | character | person | failed | did_not_settle | newton 6/7 |
| `3ce370d61515` | character | person | passed |  | newton 7/7 |
| `436fd7741d70` | character | person | not_applicable | kinematic rigid body: an animated character is driven by its animation, not dropped |  |
| `488b029c3728` | character | person | failed | did_not_settle | newton 1/7 |
| `5a152433afde` | character | person | failed | did_not_settle | newton 4/7 |
| `5ff1cd000576` | character | person | failed | did_not_settle, penetrated_floor | newton 5/7 |
| `6985520dcb31` | character | person | failed | did_not_settle | newton 1/7 |
| `6bdd63e8f0e7` | character | person | passed |  | newton 7/7 |
| `6e74b2087be8` | character | person | passed |  | newton 7/7 |
| `9deb8a48d581` | character | person | failed | did_not_settle | newton 4/7 |
| `a699c0b0c7b5` | character | person | failed | did_not_settle | newton 4/7 |
| `b5df23e40974` | character | person | failed | did_not_settle, penetrated_floor | newton 6/7 |
| `cf256e86134a` | character | person | failed | did_not_settle | newton 6/7 |
| `d2044347d32d` | character | person | failed | did_not_settle | newton 1/7 |
| `da0840b72d87` | character | person | failed | did_not_settle | newton 2/7 |
| `dd128d7ca0c6` | character | person | passed |  | newton 7/7 |
| `e6102d391dfb` | character | person | failed | did_not_settle | newton 5/7 |
| `ec4707b9a0e4` | character | person | failed | did_not_settle | newton 5/7 |
| `f428557d39f4` | character | person | failed | did_not_settle, penetrated_floor | newton 5/7 |
| `f560aa7aaaa8` | character | person | not_applicable | kinematic rigid body: an animated character is driven by its animation, not dropped |  |
| `fbcda9f8634a` | character | person | failed | did_not_settle | newton 3/7 |
| `23e52a654283` | container | barrel | failed | did_not_settle | newton 3/7 |
| `0dfda0b58bf2` | container | bottle | failed | did_not_settle | newton 6/7 |
| `0393c43c2fc1` | container | box | passed |  | newton 7/7 |
| `0c1076742592` | container | box | failed | did_not_settle | newton 6/7 |
| `0d14af3331e5` | container | box | passed |  | newton 7/7 |
| `1e573454949c` | container | box | failed | did_not_settle | newton 6/7 |
| `28543bba17a2` | container | box | passed |  | newton 7/7 |
| `29faba5f2b15` | container | box | passed |  | newton 7/7 |
| `35a7eae97764` | container | box | passed |  | newton 7/7 |
| `7ecfe1cd3698` | container | box | passed |  | newton 7/7 |
| `8aed65e4d699` | container | box | passed |  | newton 7/7 |
| `958bb4a274ba` | container | box | failed | did_not_settle | newton 6/7 |
| `a10457ecbe5d` | container | box | passed |  | newton 7/7 |
| `af9aeaa16e35` | container | box | failed | did_not_settle | newton 5/7 |
| `b6bec6fc2860` | container | box | passed |  | newton 7/7 |
| `d9d756bcd186` | container | box | passed |  | newton 7/7 |
| `db86383a0ef4` | container | box | passed |  | newton 7/7 |
| `dc78d0ff37ce` | container | box | passed |  | newton 7/7 |
| `f580528f4db7` | container | box | passed |  | newton 7/7 |
| `fca8497d0bc0` | container | box | failed | penetrated_floor | newton 6/7 |
| `fef59ecb88ba` | container | box | passed |  | newton 7/7 |
| `18c128329f3a` | container | vase | failed | did_not_settle | newton 2/7 |
| `6aaaba90e8f4` | container | vase | failed | penetrated_floor | newton 4/7 |
| `73a0679f2324` | container | vase | failed | did_not_settle | newton 2/7 |
| `a48d72b07802` | container | vase | failed | did_not_settle | newton 3/7 |
| `c0dd3ef67e81` | container | vase | failed | did_not_settle | newton 2/7 |
| `14af00e20f91` | electronics | camera | failed | did_not_settle | newton 5/7 |
| `26f1889fa9cd` | electronics | camera | failed | did_not_settle | newton 5/7 |
| `36316f901232` | electronics | camera | failed | did_not_settle | newton 6/7 |
| `3d0267507371` | electronics | camera | failed | did_not_settle | newton 5/7 |
| `3eb3ec360ea6` | electronics | camera | failed | did_not_settle | newton 6/7 |
| `48b9da1c8a04` | electronics | camera | failed | did_not_settle | newton 6/7 |
| `6ab31b88839e` | electronics | camera | failed | did_not_settle | newton 5/7 |
| `7657bd739b90` | electronics | camera | failed | did_not_settle | newton 6/7 |
| `8efc8735febd` | electronics | camera | failed | did_not_settle | newton 4/7 |
| `b70b1cf01de9` | electronics | camera | failed | did_not_settle | newton 5/7 |
| `baab743640b8` | electronics | camera | failed | did_not_settle | newton 4/7 |
| `bb2df238747c` | electronics | camera | failed | did_not_settle | newton 6/7 |
| `bd48887e2a62` | electronics | camera | failed | did_not_settle | newton 4/7 |
| `c3282387b65b` | electronics | camera | passed |  | newton 7/7 |
| `ecefa0a29ef7` | electronics | camera | passed |  | newton 7/7 |
| `f149d19c6f7d` | electronics | camera | failed | did_not_settle | newton 5/7 |
| `f43f08ab1c8a` | electronics | camera | failed | did_not_settle | newton 5/7 |
| `72fa39c929e1` | electronics | headphones | failed | did_not_settle | newton 6/7 |
| `891456fb05e8` | electronics | headphones | passed |  | newton 7/7 |
| `b940d6483b7b` | electronics | headphones | passed |  | newton 7/7 |
| `6aaf7f091dee` | electronics | monitor | passed |  | newton 7/7 |
| `a88f53a45842` | electronics | monitor | failed | did_not_settle | newton 6/7 |
| `c9479c0414d8` | electronics | monitor | passed |  | newton 7/7 |
| `dfca0a82b4a8` | electronics | monitor | failed | did_not_settle | newton 6/7 |
| `590cfef8bd0e` | electronics | phone | failed | did_not_settle, penetrated_floor | newton 4/7 |
| `97989069ce71` | electronics | speaker | passed |  | newton 7/7 |
| `07c71bbb3a13` | environment | environment | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `0e80e2bd0b9a` | environment | environment | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `1fffb24dace0` | environment | environment | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `5476b849f753` | environment | environment | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `664705dad01a` | environment | environment | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `6e060014fde8` | environment | environment | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `aa75e4cbd97b` | environment | environment | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `b8dc2ba4d2fa` | environment | environment | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `ccb066b8328e` | environment | environment | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `dcabe0ef1584` | environment | environment | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `f91fcab092ec` | environment | environment | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `389067f17a27` | equipment | gun | failed | did_not_settle | newton 4/7 |
| `562766c94cff` | equipment | gun | failed | did_not_settle, penetrated_floor | newton 4/7 |
| `87cdedf01556` | equipment | gun | passed |  | newton 7/7 |
| `399a49f80837` | equipment | shield | failed | did_not_settle | newton 6/7 |
| `92b22fe91b50` | equipment | shield | failed | did_not_settle | newton 3/7 |
| `6511302fbe49` | equipment | staff | failed | did_not_settle | newton 6/7 |
| `7296355ba38f` | equipment | staff | failed | did_not_settle, penetrated_floor | newton 0/7 |
| `8a6e68e27583` | equipment | staff | failed | did_not_settle | newton 6/7 |
| `1c4a3f406c1e` | equipment | sword | passed |  | newton 7/7 |
| `50c3d0c14c20` | equipment | sword | failed | did_not_settle | newton 3/7 |
| `7f4fe9d09143` | equipment | sword | failed | did_not_settle | newton 3/7 |
| `82ebbe534a18` | equipment | sword | failed | did_not_settle | newton 6/7 |
| `bbc1b67f4b66` | equipment | sword | passed |  | newton 7/7 |
| `c804184706a6` | equipment | sword | failed | did_not_settle | newton 4/7 |
| `ca3111459a28` | equipment | sword | failed | did_not_settle | newton 4/7 |
| `08864c4d25ac` | food | fruit | failed | did_not_settle | newton 3/7 |
| `1bbc2395be80` | food | fruit | failed | did_not_settle | newton 4/7 |
| `55b542bf8291` | food | fruit | failed | did_not_settle | newton 6/7 |
| `5afaf7ff50a4` | food | fruit | failed | did_not_settle | newton 4/7 |
| `6604e2e8d548` | food | fruit | failed | did_not_settle | newton 5/7 |
| `b73895c80bc7` | food | fruit | failed | did_not_settle | newton 3/7 |
| `b86c29b11539` | food | fruit | failed | did_not_settle | newton 4/7 |
| `e62ec4f74c9b` | food | fruit | failed | did_not_settle | newton 5/7 |
| `1435e8f8af5e` | footwear | shoe | passed |  | newton 7/7 |
| `16d6da13a6e4` | footwear | shoe | failed | did_not_settle | newton 5/7 |
| `20a2edcaa3cc` | footwear | shoe | failed | did_not_settle | newton 6/7 |
| `240bc8af9cbd` | footwear | shoe | passed |  | newton 7/7 |
| `2d73ad594ac4` | footwear | shoe | failed | did_not_settle | newton 6/7 |
| `2d74ebbd0a27` | footwear | shoe | passed |  | newton 7/7 |
| `34ce8444bfe4` | footwear | shoe | passed |  | newton 7/7 |
| `7794ab380860` | footwear | shoe | passed |  | newton 7/7 |
| `8e176a078e2c` | footwear | shoe | passed |  | newton 7/7 |
| `905ed6eab70a` | footwear | shoe | passed |  | newton 7/7 |
| `90f08621af60` | footwear | shoe | passed |  | newton 7/7 |
| `9951acbfe4c6` | footwear | shoe | failed | did_not_settle | newton 3/7 |
| `9df14937fb24` | footwear | shoe | passed |  | newton 7/7 |
| `ab7c440a01c7` | footwear | shoe | failed | did_not_settle | newton 6/7 |
| `b81c42401e98` | footwear | shoe | passed |  | newton 7/7 |
| `c41871fcb202` | footwear | shoe | passed |  | newton 7/7 |
| `d28b6319c373` | footwear | shoe | failed | did_not_settle | newton 6/7 |
| `d60e061cc7ff` | footwear | shoe | passed |  | newton 7/7 |
| `df841ccb2ecc` | footwear | shoe | passed |  | newton 7/7 |
| `e1f24163a499` | footwear | shoe | failed | did_not_settle | newton 6/7 |
| `e50888f23404` | footwear | shoe | passed |  | newton 7/7 |
| `f4b7d9748f75` | footwear | shoe | failed | did_not_settle | newton 6/7 |
| `f6b5b4a05a9b` | footwear | shoe | passed |  | newton 7/7 |
| `f72b4a833d77` | footwear | shoe | passed |  | newton 7/7 |
| `fa9aad7d9cbf` | footwear | shoe | passed |  | newton 7/7 |
| `fcd7affd6787` | footwear | shoe | passed |  | newton 7/7 |
| `e8ea4f7f092d` | furniture | bed | passed |  | newton 7/7 |
| `488ff562a393` | furniture | cabinet | passed |  | newton 7/7 |
| `0e9a51b22d0e` | furniture | chair | passed |  | newton 7/7 |
| `3bf2d46cb0ca` | furniture | chair | passed |  | newton 7/7 |
| `61b119144774` | furniture | chair | passed |  | newton 7/7 |
| `6ef7271385b5` | furniture | chair | failed | penetrated_floor | newton 3/7 |
| `6f6a157bcf6d` | furniture | chair | passed |  | newton 7/7 |
| `8169d4d50b11` | furniture | chair | passed |  | newton 7/7 |
| `c4b2d11348e5` | furniture | chair | failed | penetrated_floor | newton 3/7 |
| `caf9b70569c7` | furniture | chair | failed | did_not_settle, penetrated_floor | newton 5/7 |
| `d3310f0a4994` | furniture | chair | passed |  | newton 7/7 |
| `e85bf3c4832d` | furniture | chair | passed |  | newton 7/7 |
| `ee498158144c` | furniture | chair | passed |  | newton 7/7 |
| `f9732bfa30f2` | furniture | chair | passed |  | newton 7/7 |
| `fa21f0fb6a69` | furniture | chair | passed |  | newton 7/7 |
| `49685e8ba4dd` | furniture | sofa | passed |  | newton 7/7 |
| `1de5b46e7322` | furniture | table | passed |  | newton 7/7 |
| `48f88647dfe9` | furniture | table | failed | penetrated_floor | newton 5/7 |
| `08d3d0602672` | headwear | hat | failed | did_not_settle | newton 6/7 |
| `091e2e69655c` | headwear | hat | passed |  | newton 7/7 |
| `13c0647b5b31` | headwear | hat | failed | did_not_settle | newton 5/7 |
| `2281087ebd88` | headwear | hat | failed | did_not_settle | newton 6/7 |
| `2663f471daa2` | headwear | hat | failed | did_not_settle | newton 6/7 |
| `33e90212c0fc` | headwear | hat | passed |  | newton 7/7 |
| `34173000bfa0` | headwear | hat | passed |  | newton 7/7 |
| `44d995f42e4b` | headwear | hat | failed | did_not_settle | newton 4/7 |
| `626de75d2f95` | headwear | hat | failed | did_not_settle | newton 6/7 |
| `7ad4fc447155` | headwear | hat | failed | did_not_settle | newton 5/7 |
| `b03cbc684ec4` | headwear | hat | passed |  | newton 7/7 |
| `b15c7e173a1d` | headwear | hat | failed | did_not_settle | newton 6/7 |
| `e16ee332890f` | headwear | hat | passed |  | newton 7/7 |
| `0d322c4afbe7` | headwear | helmet | passed |  | newton 7/7 |
| `12cd84afa7cd` | headwear | helmet | passed |  | newton 7/7 |
| `33c6788e1a32` | headwear | helmet | failed | did_not_settle | newton 5/7 |
| `380368fff1cf` | headwear | helmet | failed | did_not_settle | newton 6/7 |
| `48c18e45fad3` | headwear | helmet | passed |  | newton 7/7 |
| `61a496118e21` | headwear | helmet | passed |  | newton 7/7 |
| `6e3dcb0e8120` | headwear | helmet | passed |  | newton 7/7 |
| `79b3a7a96959` | headwear | helmet | failed | did_not_settle | newton 6/7 |
| `966b9de0bc60` | headwear | helmet | passed |  | newton 7/7 |
| `ed4eb7154d2a` | headwear | helmet | passed |  | newton 7/7 |
| `ef3c7220d73e` | headwear | helmet | failed | did_not_settle | newton 3/7 |
| `f33d53380697` | headwear | helmet | passed |  | newton 7/7 |
| `f7a110deb45e` | headwear | helmet | passed |  | newton 7/7 |
| `40b24d2fa8b8` | instrument | musical instrument | passed |  | newton 7/7 |
| `4fb3f7351334` | instrument | musical instrument | passed |  | newton 7/7 |
| `537f568396e5` | instrument | musical instrument | passed |  | newton 7/7 |
| `7a0fb1bf40cc` | instrument | musical instrument | passed |  | newton 7/7 |
| `80e64db39cd6` | kitchenware | pot | failed | did_not_settle | newton 6/7 |
| `a3b6621db6b3` | kitchenware | pot | failed | did_not_settle | newton 6/7 |
| `1c4851234ff7` | lighting | lamp | failed | did_not_settle | newton 1/7 |
| `2a81414b2c99` | lighting | lamp | failed | penetrated_floor | newton 6/7 |
| `2ab8909ae8ae` | lighting | lamp | passed |  | newton 7/7 |
| `6998fe125b91` | lighting | lamp | failed | did_not_settle | newton 6/7 |
| `cbc8f8cf68f6` | lighting | lamp | passed |  | newton 7/7 |
| `96e272755383` | machine | device | passed |  | newton 7/7 |
| `9812f8c778aa` | machine | device | failed | did_not_settle | newton 5/7 |
| `a2b52a8b16a7` | machine | device | passed |  | newton 7/7 |
| `c001e034d077` | machine | device | passed |  | newton 7/7 |
| `d70e73b742a0` | machine | device | passed |  | newton 7/7 |
| `259550ff2e95` | machine | robot | failed | did_not_settle | newton 2/7 |
| `45aabdcb8450` | machine | robot | passed |  | newton 7/7 |
| `54a5c3388a7a` | machine | robot | passed |  | newton 7/7 |
| `59841889f738` | machine | robot | failed | penetrated_floor | newton 5/7 |
| `8ab39f2ead47` | machine | robot | failed | penetrated_floor | newton 3/7 |
| `aca12d2fdb5e` | machine | robot | passed |  | newton 7/7 |
| `b0572af919be` | machine | robot | failed | did_not_settle | newton 3/7 |
| `c4cb4fd38697` | machine | robot | failed | did_not_settle | newton 6/7 |
| `d30063d5875e` | machine | robot | failed | did_not_settle | newton 4/7 |
| `d639991e5e22` | machine | robot | failed | penetrated_floor | newton 4/7 |
| `e4883623946d` | machine | robot | passed |  | newton 7/7 |
| `4b8f1b42902e` | nature | crystal | passed |  | newton 7/7 |
| `669e7851a7b4` | nature | crystal | failed | did_not_settle | newton 6/7 |
| `9d3761f6ef1e` | nature | crystal | failed | did_not_settle | newton 5/7 |
| `ef5d968bd05b` | nature | crystal | failed | did_not_settle | newton 3/7 |
| `1345bf62db76` | nature | rock | passed |  | newton 7/7 |
| `2bcd537f0687` | nature | rock | failed | did_not_settle | newton 4/7 |
| `43b218718adb` | nature | rock | passed |  | newton 7/7 |
| `53c273a92bb1` | nature | rock | passed |  | newton 7/7 |
| `8a4a0d12718a` | nature | rock | failed | did_not_settle | newton 4/7 |
| `accdb23e1003` | nature | rock | passed |  | newton 7/7 |
| `d3e254479e42` | nature | rock | passed |  | newton 7/7 |
| `34496e855bac` | object | object | passed |  | newton 7/7 |
| `81473bb562aa` | object | object | passed |  | newton 7/7 |
| `6dd2c2318148` | plant | mushroom | failed | did_not_settle | newton 4/7 |
| `6fa2b64dc1a6` | plant | mushroom | failed | did_not_settle | newton 3/7 |
| `fd96b974c915` | plant | mushroom | failed | did_not_settle | newton 6/7 |
| `0082d6d1c94d` | plant | plant | failed | did_not_settle | newton 3/7 |
| `30feb2d98e6e` | plant | plant | failed | did_not_settle | newton 5/7 |
| `7e468c2b0ebc` | plant | plant | failed | did_not_settle | newton 6/7 |
| `ad464e350dde` | plant | plant | failed | penetrated_floor | newton 5/7 |
| `e0a373a9e78b` | plant | plant | failed | did_not_settle | newton 5/7 |
| `efe1f08d2cd2` | plant | plant | failed | did_not_settle, penetrated_floor | newton 4/7 |
| `2f5d7c5d2e49` | plant | tree | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `456d1684fb62` | plant | tree | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `a513e70a16f2` | plant | tree | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `b6fd148efc83` | plant | tree | not_applicable | static collider by design (architecture, terrain or a tree never moves), so it is not dropped |  |
| `2d77f76c3a82` | sports | ball | failed | penetrated_floor | newton 6/7 |
| `3c68f5310d4b` | sports | ball | failed | penetrated_floor | newton 3/7 |
| `695758678aec` | sports | ball | passed |  | newton 7/7 |
| `6d777c65847f` | sports | ball | failed | did_not_settle | newton 5/7 |
| `74bffcaa58ca` | sports | ball | failed | did_not_settle | newton 6/7 |
| `7bbec25d9e00` | sports | ball | failed | penetrated_floor | newton 6/7 |
| `7e93da969ce8` | sports | ball | failed | did_not_settle | newton 4/7 |
| `9d30c3c3f364` | sports | ball | failed | did_not_settle | newton 5/7 |
| `99fcd8be4fb7` | stationery | book | failed | did_not_settle | newton 5/7 |
| `01c680c19fc1` | tableware | bowl | failed | did_not_settle | newton 4/7 |
| `3d0d3fc5dc06` | tableware | bowl | passed |  | newton 7/7 |
| `52052413ed1e` | tableware | bowl | passed |  | newton 7/7 |
| `5539f864072d` | tableware | bowl | failed | did_not_settle | newton 0/7 |
| `5a015efa2ed5` | tableware | bowl | failed | did_not_settle | newton 6/7 |
| `7030432e5d60` | tableware | bowl | failed | did_not_settle | newton 6/7 |
| `e983009aca8f` | tableware | bowl | passed |  | newton 7/7 |
| `1ab604a8845c` | tableware | cup | failed | did_not_settle | newton 4/7 |
| `24ac932fe91f` | tableware | cup | failed | did_not_settle | newton 6/7 |
| `330b8293e14b` | tableware | cup | passed |  | newton 7/7 |
| `3a27ab4a2dec` | tableware | cup | failed | did_not_settle | newton 6/7 |
| `65a1262aa2e9` | tableware | cup | failed | did_not_settle | newton 4/7 |
| `9561a05a49a1` | tableware | cup | passed |  | newton 7/7 |
| `b318eb333496` | tableware | cup | failed | did_not_settle | newton 3/7 |
| `c47776189f7c` | tableware | cup | failed | did_not_settle | newton 5/7 |
| `d1593a716d68` | tableware | cup | failed | did_not_settle | newton 4/7 |
| `18494090ce47` | tool | hammer | failed | did_not_settle | newton 6/7 |
| `6d6a78386f62` | tool | hammer | failed | did_not_settle | newton 5/7 |
| `7f3a6d6a8212` | tool | hammer | failed | did_not_settle | newton 6/7 |
| `8b92e2201f86` | tool | hammer | failed | did_not_settle | newton 4/7 |
| `c839979afd09` | tool | hammer | failed | did_not_settle | newton 3/7 |
| `eb315893e6be` | tool | hammer | passed |  | newton 7/7 |
| `388b362613a8` | tool | tool | passed |  | newton 7/7 |
| `8a967650933d` | tool | tool | passed |  | newton 7/7 |
| `997754d6a5f2` | tool | tool | passed |  | newton 7/7 |
| `99c8fa7fd7c2` | tool | tool | passed |  | newton 7/7 |
| `b43690a570c1` | tool | tool | passed |  | newton 7/7 |
| `de94bb5ccae6` | tool | tool | passed |  | newton 7/7 |
| `14995c124b59` | toy | toy | passed |  | newton 7/7 |
| `18bf82786953` | toy | toy | passed |  | newton 7/7 |
| `1ed861d3ad7d` | toy | toy | failed | did_not_settle | newton 6/7 |
| `4f2730e23a87` | toy | toy | failed | did_not_settle | newton 4/7 |
| `562036391a4e` | toy | toy | passed |  | newton 7/7 |
| `5b7d24f6207e` | toy | toy | passed |  | newton 7/7 |
| `672e7029df69` | toy | toy | failed | did_not_settle | newton 5/7 |
| `6bfcacbfc8ee` | toy | toy | failed | did_not_settle | newton 2/7 |
| `80090c0a2d55` | toy | toy | passed |  | newton 7/7 |
| `92d7a0d4d792` | toy | toy | failed | did_not_settle | newton 4/7 |
| `9ccaf22e81a7` | toy | toy | passed |  | newton 7/7 |
| `9db606d6ec3a` | toy | toy | passed |  | newton 7/7 |
| `9f4e92ec2e67` | toy | toy | failed | did_not_settle | newton 3/7 |
| `a2c618cb8c99` | toy | toy | failed | did_not_settle | newton 6/7 |
| `b16e7be91013` | toy | toy | failed | did_not_settle | newton 6/7 |
| `b3732f2db511` | toy | toy | passed |  | newton 7/7 |
| `ca8a91643a77` | toy | toy | failed | did_not_settle | newton 6/7 |
| `d048434e073c` | toy | toy | failed | did_not_settle | newton 4/7 |
| `ec3803b4f9e9` | toy | toy | failed | did_not_settle | newton 6/7 |
| `1fe5600d6bb3` | vehicle | aircraft | failed | penetrated_floor | newton 2/7 |
| `68798c8fe50f` | vehicle | aircraft | failed | did_not_settle, penetrated_floor | newton 3/7 |
| `69170246c50e` | vehicle | aircraft | failed | did_not_settle, penetrated_floor | newton 5/7 |
| `6648dc3abea1` | vehicle | bicycle | passed |  | newton 7/7 |
| `16d9a0ee1ae1` | vehicle | boat | failed | did_not_settle, penetrated_floor | newton 3/7 |
| `2279a27abc37` | vehicle | boat | failed | did_not_settle, penetrated_floor | newton 3/7 |
| `64130b717c80` | vehicle | boat | failed | did_not_settle, penetrated_floor | newton 3/7 |
| `c0d88f377f4e` | vehicle | boat | failed | did_not_settle | newton 6/7 |
| `1d5a8689c035` | vehicle | bus | failed | did_not_settle, penetrated_floor | newton 1/7 |
| `8a6c9acfc39d` | vehicle | bus | failed | did_not_settle, penetrated_floor | newton 1/7 |
| `bc8586084ecc` | vehicle | bus | failed | did_not_settle, penetrated_floor | newton 1/7 |
| `de6490970b57` | vehicle | bus | failed | did_not_settle, penetrated_floor | newton 0/7 |
| `18133bfe830b` | vehicle | car | failed | did_not_settle | newton 4/7 |
| `1b51536c16ed` | vehicle | car | failed | did_not_settle, penetrated_floor | newton 3/7 |
| `3913925da9bf` | vehicle | car | failed | did_not_settle, penetrated_floor | newton 1/7 |
| `544e85e54218` | vehicle | car | failed | did_not_settle, penetrated_floor | newton 3/7 |
| `c9d91d4eda55` | vehicle | car | failed | did_not_settle, penetrated_floor | newton 4/7 |
| `d4ff74c09b29` | vehicle | car | failed | did_not_settle | newton 6/7 |
| `f1b971e1a84d` | vehicle | car | failed | did_not_settle | newton 3/7 |
| `f5a239d9586a` | vehicle | car | failed | did_not_settle, penetrated_floor | newton 3/7 |
| `2941069108da` | vehicle | drone | failed | did_not_settle | newton 6/7 |
| `150f194c743d` | vehicle | spacecraft | failed | did_not_settle, penetrated_floor | newton 0/7 |
| `1578f274efdb` | vehicle | spacecraft | failed | did_not_settle, penetrated_floor | newton 3/7 |
| `6f7c22b64379` | vehicle | spacecraft | failed | did_not_settle, penetrated_floor | newton 3/7 |
| `3a210017d02d` | vehicle | tank | failed | did_not_settle | newton 3/7 |
| `82b00584bf5d` | vehicle | tank | failed | did_not_settle | newton 5/7 |
