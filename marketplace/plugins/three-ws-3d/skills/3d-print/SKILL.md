---
name: 3d-print
description: Take a 3D model to a real 3D print with three.ws. Use when the user wants to 3D print something, asks for an STL, 3MF or G-code file, asks "will this print?", names a printer (Bambu, Prusa, Ender, Creality, Elegoo, Voron), wants a stand, a name, a keychain loop or a magnet hole on a model, wants a model larger than their printer, or wants a printed copy shipped. Covers text, photo, library and uploaded models, checking, preparing plates, a preview on the printer bed, slicing, and shipping.
when_to_use: User wants a physical object from a model, a prompt or a photo. For the model itself without printing, use generate-3d-model. For an exact mechanical part with dimensions, use cad_generate first, then this skill from step 3.
license: MIT
metadata:
  category: 3d/creative
  cross-platform-safe: "true"
  pack: three-ws-skills
---

# 3D print a model

Goal: the person ends up with a file their printer accepts, or a print on its way, and has seen it before anything heats up.

The tools are on `https://three.ws/mcp/3d` (sign in, or an API key from `https://three.ws/dashboard/api-keys`). Without MCP, the same steps are plain HTTP: see [Without MCP](#without-mcp).

## 1. Ask only what you need

- **Printer.** Which one do they own? Its name fits the plate to the bed. No printer: skip to [Have it shipped](#have-it-shipped).
- **Size.** The longest side in millimetres. If they do not know, suggest one: a keychain is about 40, a desk figure 80 to 120.

Do not ask about layer height, infill or orientation. The defaults are right for a first print.

## 2. Get a model

| They have | Use |
|---|---|
| An idea | `text_to_3d`, then poll `generation_status` |
| A photo | `image_to_3d`, then poll `generation_status` |
| Nothing special in mind | `search_catalog` with kind `object`: free CC0 models |
| A part with exact dimensions | `cad_generate` |
| Their own file | A public https GLB link, or have them drop an STL, 3MF, OBJ, PLY or GLB on `https://three.ws/print` |

For a prompt that prints well, ask for one solid object with a flat base and no thin or floating parts.

## 3. Check it

`print_analyze` gives a score and the smallest height each material survives at. Below that height, say what would be lost and offer a larger size.

## 4. Prepare the plates

`prepare_print_job` with one of `creation_id`, `catalog_id` or `glb_url`, plus `printer` and `size_mm`. It repairs the model, turns it to need less support, cuts it to fit with dowels when it is too big, and arranges the plates.

Changes it can make on the way:

| They want | Pass |
|---|---|
| A name on it, a trophy, a plaque | `stand_text: "Ana 2026"` |
| A plain stand | `stand: "round"` or `"square"` |
| A keychain or an ornament | `loop: true` |
| A fridge magnet | `magnet_mm: [6, 2]` (diameter, depth of their magnet) |
| Less resin | `hollow_wall_mm: 2` (resin printers only) |
| A different side down | `turn_deg: [90, 0, 0]`, degrees around x, y, z |

## 5. Show it before printing

Always give the person `preview_url`. It opens the plate on their printer's bed, marks what needs support, and has every way to print it. Read out the `warnings` in plain words. Wait for a yes.

## 6. Get it to the printer

- **They use a slicer app** (always for Bambu Lab): give the link from `plates[].slicer_links`, or the STL.
- **They want a file to print as it is:** `slice_print_plate` with a plate's `stl_url`, the same printer, and `pla` or `petg`. It returns the G-code, the time and the grams. Put it on a USB stick or SD card, or send it from the preview page to a Klipper or OctoPrint printer.
- **The three.ws printer server is connected** (you have `printer_status` and `send_print_file`): call `printer_status`, then `send_print_file` with the G-code link. It refuses a file that does not suit the printer. Unless its owner allowed starts, the person presses print themselves.
- **Several colours** on an AMS, MMU or tool changer: `prepare_color_print` instead of steps 4 to 6.

Say this once, before they start: the bed is empty, the right filament is loaded, and someone stays near for the first layer.

## Have it shipped

Open the model at `https://three.ws/print?creation=<id>` (or `?item=<catalog id>`) and point them to **Have it shipped to you**. It compares live prices from print shops, and they pay the shop there. You never place or pay for an order yourself.

## Rules

- Never give a G-code file for a printer the person did not name. A file for another printer can damage it.
- Never start a print without a clear yes in this conversation.
- Weapons and weapon parts are refused. Do not look for a way around it.
- Do not promise strength, food safety, or safety for small children. Printed parts are not certified.

## Without MCP

```bash
# printers and sizes
curl -s https://three.ws/api/print/job

# plates for a free library model, with a name on a stand
curl -s https://three.ws/api/print/job -H 'content-type: application/json' \
  -d '{"catalog_id":"object:brass_vase_01","printer":"prusa-mk4s","size_mm":120,"stand_text":"Ana"}'

# the printer's own file for one plate
curl -s --compressed https://three.ws/api/print/slice -H 'content-type: application/json' \
  -d '{"plate_url":"<stl_url>","printer":"prusa-mk4s","material":"pla"}' -D headers.txt -o plate-1.gcode
```

`glb_url` needs an API key; library models and public three.ws models do not. Field reference: `https://three.ws/docs/print`.
