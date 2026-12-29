---
name: cad
description: Generate a real parametric CAD part (STEP, STL, GLB and a drawing) from a description with dimensions, using three.ws CAD Forge
---

# Make a CAD part

Make a functional part from the description the user typed after this command (for example
`/cad wall bracket for a 40 mm pipe, 4 mm thick, two M5 screw holes 60 mm apart`).

1. **Check the input.** CAD needs sizes. If the description has no dimensions, ask in one
   short line for the key sizes in millimetres and how the part mounts, and stop. For a
   character, an animal or an organic shape, suggest `/make-3d` instead.
2. **Generate.** Call the three-ws `cad_generate` tool with `prompt` set to the description.
   Use `form` `"object"` only for an everyday object made of several pieces (a lamp, a
   chair); leave it out for one manufacturable part. It takes 20 to 90 seconds.
3. **Print the result:** the STEP link (for Fusion, SolidWorks, FreeCAD, Onshape), the STL
   link (for printing), the GLB link, the drawing sheet and the design page with dimension
   sliders, plus the named parameters and their values.
4. **Refine on request.** For a change ("make it 5 mm thicker"), call `cad_generate` again
   with `parent_id` set to the design's id, the change as `prompt`, and `values` for any
   parameter the user set exactly. If the user edits the build123d program by hand, call
   `cad_rebuild` with the design `id` and their `code`.

## When something goes wrong

- A sign-in answer (`auth_required` or `sign_in_required`): open **Customize** in the Cursor
  sidebar, find the `three-ws` server, sign in, then run the command again.
- A kernel failure: show its message, then retry once with the dimensions written out more
  plainly.
