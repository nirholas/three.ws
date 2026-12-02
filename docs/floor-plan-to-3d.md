# Floor Plan to 3D: turn a floor plan image into an editable 3D model

**Page:** [/floor-plan-to-3d](https://three.ws/floor-plan-to-3d) · **API:** `POST /api/floorplan?action=analyze`, `POST /api/floorplan?action=save`, `GET /api/floorplan?id=` · **Code:** `src/floorplan/` (vectorizer, plan model, 3D builder), `src/floor-plan-to-3d.js` (page)

Drop a floor plan image or a clean sketch and get walls, doors, windows and
named rooms as a 3D model you can orbit, cut away and walk through. Anything
the tracer gets wrong is fixed in a 2D plan editor beside the 3D view, and
the result downloads as a GLB, opens in [Scene Studio](https://three.ws/scene),
saves to a share link, or exports as an OpenUSD package for NVIDIA Omniverse
and Isaac Sim.

## How to use it

1. Open [/floor-plan-to-3d](https://three.ws/floor-plan-to-3d) and drop a plan
   (PNG, JPEG, WebP, SVG or PDF, up to 20 MB), paste one from the clipboard,
   or press **Try a sample apartment**. A PDF is rasterized from its first
   page in the browser (`src/floorplan/pdf-raster.js`, pdf.js legacy build)
   at 2800 px on the long side before tracing.
2. The page traces the drawing in your browser and, at the same time, asks the
   vision chain for room names and any overall dimensions written on the
   drawing. The three steps (trace, read names, build 3D) show as they finish.
3. Check the plan on the left. Fix it with the tools below; the 3D view on the
   right rebuilds as you edit, furnished room by room (see **Furniture**
   below).
4. Set the scale if the stats bar says it is a guess: press **C**, click the
   two ends of a length you know (a dimension line, a wall), and type the
   length in metres or feet.
5. **Walk through** drops you into the largest room at eye height (1.6 m).
   W A S D or the arrow keys move, the mouse looks (pointer lock), Shift
   hurries, Esc stops. On touch screens, drag to look and use the arrow pad.
6. Export: **Download GLB**, **Open in Scene Studio**, **Save and share**
   (needs a free account), or **Export OpenUSD**.

## Editor

Tools (keyboard shortcut in brackets):

- **Select (V):** click a wall, door, window or room. Drag a wall to slide it
  across its own direction (Shift frees the direction); walls joined to it at
  corners and T-junctions stay attached, and doors and windows on every moved
  wall keep their place. Drag a selected wall's end handle to move a corner.
  Drag a door or window to slide it along its wall. Double-click a room to
  name it.
- **Wall (W):** click corner to corner. Double-click, Esc, or clicking the
  first corner finishes the chain. Corners snap to wall ends, onto walls
  (T-junctions) and square to the last corner within 8 degrees; Shift turns
  snapping off.
- **Door (D)** and **Window (N):** click a wall to add a 0.9 m door or a 1.2 m
  window centred where you clicked. A preview follows the pointer.
- **Name (L):** click inside a room to type its name. Room names can also be
  edited in the Rooms list.
- **Scale (C):** two clicks, or press-drag-release, then type the length.
- **Delete / Backspace** removes the selection (a wall takes its doors and
  windows with it; a room loses its name). **Ctrl+Z** undoes, **Ctrl+Shift+Z**
  or **Ctrl+Y** redoes (100 steps). **H** shows or hides the drawing, **F**
  fits the view. Scroll or pinch zooms, and dragging empty space pans (also
  the middle or right button, or Space held).

Rooms are recomputed from the walls and openings after every edit: a room is
any enclosed space, so drawing the missing wall of an open room closes it.
Floors are coloured by what the room name says it is (living, bedroom,
kitchen, bath, utility, circulation, outdoor).

## How the tracing works

All of it runs in a Web Worker (`src/floorplan/vectorize.js`) on the image's
pixels; nothing waits on a GPU and the drawing is never stored.

1. The image is rasterised onto white (so transparent PNGs and SVGs work) at
   1000 to 1600 px on the long side.
2. Otsu thresholding separates ink from paper; a distance transform measures
   stroke thickness, and the dominant thick strokes are taken as walls.
3. Wall ink is thinned to centre lines, traced, simplified, snapped to the
   axes, and merged (collinear pieces, and the two faces of a double-line
   wall).
4. Junctions are closed. A gap between two wall ends is read as a door when it
   is door-sized and as a window when thin glazing lines cross it.
5. Rooms are flood-filled on a coarse grid with doors and windows treated as
   closed, then squared up.

**Scale** comes from, in order: the overall dimensions written on the
drawing (when the vision reading agrees with the wall footprint within 15%
on both axes), the median door width (0.85 m), or the wall thickness
(0.2 m). Calibrating by hand overrides all three. With no signal at all the
drawing is assumed to span about 12 m and the page says so.

**Room names** come from one call to the free-first vision chain
(`api/_lib/vision.js`, the same chain Forge uses). Only a downscaled JPEG is
sent. If every lane is down the call answers 503 and rooms are numbered
instead; the rest of the page is unaffected. A drawing that reads as a photo,
render, elevation or section, or that yields fewer than three walls, gets a
"does not look like a floor plan" screen with the choice to trace it by hand.

## 3D model

`src/floorplan/build3d.js` turns the plan into a `THREE.Group` in metres, Y
up, centred on the walls: wall pieces between openings, lintels over doors,
sills and glass in windows, door leaves, room floors and a slab. Doors are
2.1 m and window sills 0.9 m; wall height defaults to 2.7 m and is set with
the **Walls** slider (2.2 to 4.5 m). **Cutaway** rebuilds at 1.2 m so every
room is visible from above. Walking collides against the wall segments with a
0.22 m radius, in sub-steps so nothing tunnels through a thin wall.

### Furniture

**Furniture** (on by default) furnishes every room for its kind with real 3D
models, using the same layout engine as the home configurator
(`src/homes/layout.js` and `src/homes/furnish.js`, described in
[home-configurator.md](home-configurator.md)). The kind comes from the room
name, so a room named Bedroom gets a bed, nightstand and wardrobe, a Kitchen
gets a refrigerator, stove and a cabinet run sized to the wall, a Bath gets a
toilet, sink and tub, and a Living room gets a sofa, coffee table, armchair
and dining table when it is large enough. Pieces stay clear of doors and are
skipped where they do not fit. The models are the published sample home's set
(`GET /api/homes?plan=two-bed-apartment`, one model per role, each slimmed to
25,000 triangles and 1024 px WebP textures by `npm run homes -- slim`), and the
layout is recomputed for this plan after every edit; the downloads load once
and are reused. Furniture is solid when walking (each piece is a collision
footprint beside the walls). The note beside the button reports how many
pieces were placed; unnamed rooms get a prompt to name them, and a failed
furniture download says so without affecting the house. The GLB and OpenUSD
exports stay the architectural shell.

A real PDF (the sample plan printed to US letter) goes from drop to a traced,
furnished 3D house in 25 to 30 s under software GL, with the furniture done
about 2 s after the 3D view: `node scripts/homes-pdf-timing.mjs <scratch-dir>`
with Vite on :3199. Room names come from `/api/floorplan?action=analyze`, so
point Vite at an API that has its vision settings (production, or a local
server started with them); without them the rooms stay numbered and only a
few pieces are placed.

## Saving, sharing and OpenUSD

**Save and share** needs a three.ws account. It stores the plan JSON and the
GLB and gives a link (`/floor-plan-to-3d?p=<id>`) that opens the plan for
anyone, editable, with the 3D view and every export. The original drawing is
not part of a saved plan. Signing in from the prompt keeps your work: the plan
and drawing wait in session storage for 30 minutes and come back after the
sign-in.

**Export OpenUSD** saves first if needed, then sends the saved GLB to the
OpenUSD exporter (`POST /api/forge/export-usd`, see
[OpenUSD export](./openusd-export.md)) with the building's size, and offers the
USDZ, a USD package (.zip), the USDA text and the validation report, ready for
Omniverse and Isaac Sim. The building is labelled `building`, which makes it a
static collider on its exact walls: it stays put when the simulation starts,
and a robot or a walking character can pass through every doorway (convex
collision hulls would have filled them). Every door leaf is exported on its
own hinge node with joint data in its glTF `extras`, so in the OpenUSD file
each door is a rigid body on a revolute joint that closes into its doorway and
opens to 90 degrees, with hinge damping
([details](./openusd-export.md#hinged-parts-doors)).

## API

```
GET  /api/floorplan                     discovery doc
GET  /api/floorplan?id=<uuid>           { id, name, plan, glb_url, created_at }
POST /api/floorplan?action=analyze      { image: "data:image/jpeg;base64,..." }   (max 4 MB)
     -> { is_floor_plan, rooms: [{ name, point: [y, x] }], footprint: { width_m, depth_m } | null, units, provider }
POST /api/floorplan?action=save         { plan, glb: "<base64 GLB>" }              (account required, GLB max 24 MB)
     -> { id, url, glb_url }
```

`point` is on a 0 to 1000 grid, `[y, x]`, origin top-left. Errors are
`{ error, error_description }`; a signed-out save is 401 `sign_in_required`
with a `sign_in_url`. Analyze is limited to 40 calls per IP per hour and save
to 60 per account per hour.

### Plan format

```json
{
  "v": 1,
  "name": "Sample apartment",
  "width": 1400, "height": 1000,
  "pxPerM": 72.4, "scaleSource": "doors",
  "wallHeight": 2.7,
  "walls":    [{ "id": "w1", "x1": 100, "y1": 120, "x2": 900, "y2": 120, "t": 12 }],
  "openings": [{ "id": "o1", "type": "door", "x1": 300, "y1": 120, "x2": 362, "y2": 120 }],
  "labels":   [{ "name": "Kitchen", "x": 420, "y": 260 }]
}
```

Coordinates are pixels of the traced image. `scaleSource` is `doors`,
`dimensions`, `walls`, `calibrated`, or null when the scale is a guess.
`validatePlan` in `src/floorplan/plan.js` is the single validator used by the
page and the API.

## Development

- Tests: `npx vitest run tests/floorplan-plan.test.js tests/floorplan-vectorize.test.js tests/floorplan-pdf-raster.test.js tests/homes-furnish.test.js`.
- Browser proof: run `PORT=8131 node --env-file=.env server/index.mjs` and
  `DEV_API_PROXY=http://127.0.0.1:8131 npx vite --port 3131`, then
  `node scripts/floorplan-browser-proof.mjs --base=http://localhost:3131 --out=<dir>`.
  It loads the sample, renames a room, draws and undoes a wall, places a door,
  toggles the cutaway, walks, downloads the GLB and checks the signed-out save,
  and fails on any console error. Plain `npm run dev` proxies `/api` to
  production.
