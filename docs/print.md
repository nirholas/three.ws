# Print: from an idea to a print file or a parcel

[three.ws/print](https://three.ws/print) is the single starting point for 3D printing. Pick a model, then choose how to get it.

## Get a model

- **Free models.** Search the CC0 object library, or models the community shared.
- **Describe it.** Your words go to [Forge](./forge.md), which makes the model.
- **Photo.** One photo or several angles, also through Forge.
- **Upload or scan.** STL, 3MF, OBJ, PLY or GLB up to 100 MB. Phone scan apps export these; choose a mesh, not a point cloud. The file is converted in your browser, and uploading needs a free account.

Every model page has a **Print it** button that opens the same screen.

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
| `orient` | Turn the model to need less support. Default `true`. |
| `flat_base_mm` | Shave the bottom flat, 0 to 10. Default 0. |
| `dowels` | Join cut parts with dowels. Default `true`. |

The answer has `plates[]` (an STL, a 3MF and slicer links each; a Mac opens Bambu Studio with `bambustudioopen://<encoded 3MF link>` instead), `parts[]`, `dowels[]`, the orientation chosen, and `warnings[]`. The [content policy](./materialize.md#content-policy) applies: a refused model answers `451`.

`POST /api/print/slice` turns one of those plates into G-code. Printers that support it have `"slices": true` in `GET /api/print/job`.

```bash
curl -s --compressed https://three.ws/api/print/slice \
  -H 'content-type: application/json' \
  -d '{"plate_url":"<stl_url from plates[]>","printer":"prusa-mk4s","material":"pla","supports":true}' \
  -D headers.txt -o plate-1.gcode
```

`material` is `pla` or `petg`. The `x-slice-report` header is JSON with `time_s`, `filament_g`, `layers`, `nozzle_c`, `bed_c` and `size_mm`. Only plates made by `POST /api/print/job` are accepted, and the G-code is not stored. A plate that cannot be sliced safely answers `422` with the reason.

Code: page `pages/print.html` and `src/print-page.js`, file conversion `src/print-file.js`, endpoint `api/print/job.js`, geometry `api/_lib/print/build-steps.js`, the Send to printer menu `src/slicer-handoff.js`, the card menu `src/model-menu.js` (both on `src/popup-menu.js`, app marks in `src/slicer-icons.js`), printing without a slicer `src/home-print.js` and `src/home-printer.js` over `api/print/slice.js` and the [slicer worker](../workers/slicer/README.md).
