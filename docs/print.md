# Print: from an idea to a print file or a parcel

[three.ws/print](https://three.ws/print) is the single starting point for 3D printing. Pick a model, then choose how to get it.

## Get a model

- **Free models.** Search the CC0 object library, or models the community shared.
- **Describe it.** Your words go to [Forge](./forge.md), which makes the model.
- **Photo.** One photo or several angles, also through Forge.
- **Upload or scan.** STL, 3MF, OBJ, PLY or GLB up to 100 MB. Phone scan apps export these; choose a mesh, not a point cloud. The file is converted in your browser, and uploading needs a free account.

Every model page has a **Print it** button that opens the same screen.

## See it before you print

- **On the printer** shows the prepared plate at true size on your printer's bed. Orange areas hang in the air and need support. Turn the model to look underneath.
- **Layers** appears once you make the printer file. Drag through the print layer by layer, or press Play. Walls, infill, bridges and supports each have their own colour.

An agent can send you straight to this view: `/print?job=<id>&plates=<n>&printer=<printer>` opens finished plates.

## Change it first

Under **Change it first** you can:

- put the model on a square or round stand, with up to 40 raised letters on the front of a square one (Latin, Greek and Cyrillic),
- add a loop on top for a keychain or an ornament,
- choose which side goes down, or let three.ws choose the one that needs the least support,
- make a hole underneath for a magnet,
- hollow it for a resin printer, with two drain holes,
- swap left and right.

When a change would not hold, such as a loop on a very thin tip, it is left out and the page says why. To change the shape itself, use [Forge](./forge.md) on the model first, or [CAD Forge](./cad-forge.md) for exact parts.

## Print it at home

Choose your printer and, if you like, a size. three.ws then:

1. closes holes and repairs the surface,
2. turns the model onto the side that needs the least support,
3. cuts it into parts when it is too big for the printer, with dowel holes and dowels to join them,
4. arranges everything on plates.

**Send to printer** opens each plate in the app you print from, and remembers your choice: OrcaSlicer, Bambu Studio, UltiMaker Cura, Creality Print, Elegoo Slicer, Snapmaker Orca, Flash Studio, Lychee Slicer or PreForm (Windows and Mac). For any other app, including PrusaSlicer, download the STL and open it there. The same menu is on every model page and in Forge's download menu, and behind the `•••` button on model cards in Forge, My models, Creations and the model library. Your slicer still adds supports and makes the G-code for your filament. Parts are single-colour; the colour lane is `POST /api/print/color`.

### Print without a slicer

For most listed printers, three.ws can make the printer's own file (G-code) for you. Open **Print without a slicer** under a plate, choose PLA or PETG and whether to add supports, and you get the print time and the grams of filament. The file is for a standard 0.4 mm nozzle on the printer you chose. A file for a different printer can damage yours.

Then either:

- **Save for USB or SD card**, and start it on the printer's screen. This works with every listed printer that has the option.
- **Connect my printer**, if it runs Klipper (Mainsail or Fluidd) or OctoPrint. You set it up once, and the page shows the steps. After that three.ws sends the file and, once you confirm the bed is empty, starts the print.

Good to know:

- Connecting needs Chrome or Edge on the same network as the printer. The browser asks for permission first. Firefox and Safari do not allow it, so save the file instead.
- The printer's address and key stay in your browser. Your browser talks to the printer directly; three.ws never connects to it.
- Bambu Lab printers take jobs from Bambu Studio only: use **Send to printer**.
- Stay near the printer for the first layer.

Each file is checked before you get it: the temperatures, that the print stays on the bed, that the whole part is there, and that the heaters go off at the end. The slicing is done by [OrcaSlicer](https://github.com/OrcaSlicer/OrcaSlicer), unmodified.

## Have it shipped

The page shows live prices from Craftcloud's network of print shops, and you pay the shop on Craftcloud. To pay in USDC, use [Materialize](./materialize.md).

## API

`GET /api/print/job` lists the printers and size limits. `POST /api/print/job` prepares the plates:

```bash
curl -s https://three.ws/api/print/job \
  -H 'content-type: application/json' \
  -d '{"catalog_id":"object:brass_vase_01","printer":"prusa-mk4s","size_mm":180}'
```

| Field | Meaning |
|---|---|
| `creation_id`, `catalog_id`, `listing_id` or `glb_url` | The model. Exactly one. `glb_url` needs an account. `listing_id` is a [library model](./models.md) that is free, or that you bought or listed. |
| `size_mm` | Longest side, 5 to 1500. Omit to keep real size. |
| `printer` or `bed_mm` | A listed printer, or `[width, depth, height]`. |
| `orient` | Turn the model to need less support. Default `true`, or `false` with a stand, a loop or `turn_deg`. |
| `flat_base_mm` | Shave the bottom flat, 0 to 10. Default 0. |
| `dowels` | Join cut parts with dowels. Default `true`. |
| `stand` | `square` or `round`: a 3 mm stand that prints in one piece with the model. |
| `stand_text` | Up to 40 raised letters on the front of a square stand. |
| `loop` | A ring on top. Default `false`. |
| `magnet_mm` | `[diameter, depth]` of a magnet to make a hole for. |
| `hollow_wall_mm` | Hollow it with walls this thick, 1 to 20, and two drain holes. For resin. |
| `turn_deg` | Turn it yourself: degrees around `[x, y, z]`, z up. |
| `mirror` | Swap left and right. Default `false`. |

The answer has `plates[]` (an STL, a 3MF and slicer links each; a Mac opens Bambu Studio with `bambustudioopen://<encoded 3MF link>` instead), `parts[]`, `dowels[]`, the orientation chosen, `design` (what was changed), `finished_mm`, `preview_url` (absent for a paid model), and `warnings[]`. The [content policy](./materialize.md#content-policy) applies: a refused model answers `451`.

`POST /api/print/slice` turns one of those plates into G-code. Printers that support it have `"slices": true` in `GET /api/print/job`.

```bash
curl -s --compressed https://three.ws/api/print/slice \
  -H 'content-type: application/json' \
  -d '{"plate_url":"<stl_url from plates[]>","printer":"prusa-mk4s","material":"pla","supports":true}' \
  -D headers.txt -o plate-1.gcode
```

`material` is `pla` or `petg`. The `x-slice-report` header is JSON with `time_s`, `filament_g`, `layers`, `nozzle_c`, `bed_c` and `size_mm`. Only plates made by `POST /api/print/job` are accepted, and the G-code is not stored. A plate that cannot be sliced safely answers `422` with the reason.

## For AI agents

On the [3D server](./mcp.md), `https://three.ws/mcp/3d`:

- `prepare_print_job` is this page's preparation step, with the same fields.
- `slice_print_plate` turns a plate into G-code and returns a link, the time and the grams.
- `print_analyze` scores a model and gives the smallest size it survives at.
- `prepare_color_print` splits a coloured model into filaments for an AMS, MMU or tool changer.

The `3d-print` prompt on `/api/mcp-3d` and the [`3d-print` skill](../.agents/skills/3d-print/SKILL.md) walk an agent through the whole job. Agents always hand over the preview first; no tool here starts a printer.

To reach a printer at home, the person adds [`@three-ws/printer-mcp`](../packages/printer-mcp/README.md) on a computer on the same network: `npx -y @three-ws/printer-mcp`. It works with Klipper, OctoPrint and PrusaLink, checks every file before sending it, and starts a print only if its owner allowed that.

Code: page `pages/print.html` and `src/print-page.js`, file conversion `src/print-file.js`, endpoint `api/print/job.js`, geometry `api/_lib/print/build-steps.js`, the Send to printer menu `src/slicer-handoff.js`, the card menu `src/model-menu.js` (both on `src/popup-menu.js`, app marks in `src/slicer-icons.js`), the preview `src/print-stage.js` and `src/print-preview.js` with `src/gcode-layers.js`, the changes `api/_lib/print/design-steps.js`, the agent tools `api/_mcp3d/tools/print-job.js` and `print-slice.js`, printing without a slicer `src/home-print.js` and `src/home-printer.js` over `api/print/slice.js` and the [slicer worker](../workers/slicer/README.md).
