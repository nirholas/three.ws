---
name: print
description: Check whether a GLB can be 3D printed with three.ws, repair it into a closed solid, and print STL and multi-color 3MF files
---

# Prepare a model for 3D printing

Get the model at the URL the user typed after this command ready to print. An optional
height in millimetres may follow the URL.

1. **Check the input.** It must be one public `https://` URL ending in `.glb`, or a three.ws
   creation id. If it is missing, ask for it in one short line and stop.
2. **Measure it.** Call the three-ws `print_analyze` tool with `glb_url` set to the URL (or
   `creation_id`). Report the printability score, whether it is a closed solid, the number
   of separate bodies and holes, the thinnest wall, and the smallest height each material
   can hold its detail at. If the user gave a height below that minimum for their
   material, say so plainly.
3. **Repair if needed.** If it is not a closed solid or has holes, call `remesh_model` with
   `mesh_url` set to the URL and `operation` `"repair"`, collect it with
   `generation_status` (waiting `poll_after` seconds between calls), then call
   `print_analyze` on the repaired GLB and report the new score.
4. **Export.** Call `remesh_model` with `mesh_url` set to the printable GLB, `operation`
   `"convert"` and `output_format` `"stl"`, and collect it with `generation_status`.
5. **Color printers.** If the model has color and the user has a multi-filament printer
   (Bambu AMS, Prusa MMU, a tool changer), call `prepare_color_print` with `glb_url`, the
   height as `size_mm` when they gave one, and `filaments` 4 (or `palette` with the hex
   colors of the spools they named). It returns a 3MF with OrcaSlicer and Bambu Studio links.
6. **Print the result:** the STL link, the 3MF link and slicer links when made, and the
   printability score before and after.

Nothing here orders a print or costs money; the files are for the user's own printer or
slicer.

## When something goes wrong

- A sign-in answer (`auth_required` or `sign_in_required`): open **Customize** in the Cursor
  sidebar, find the `three-ws` server, sign in, then run the command again.
- `prepare_color_print` refuses a model without color: say so and offer the STL only.
