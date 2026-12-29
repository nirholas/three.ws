---
name: scene
description: Generate an interactive Three.js scene from a sentence with three.ws Scene Forge, with a GLB, a USDZ, a play link and View in AR
---

# Make an interactive 3D scene

Build a scene from the description the user typed after this command (a room, a diorama, a
toy, a small game, an interactive explainer).

1. **Check the input.** If there is no description, ask for one in one short line and stop.
   For one detailed object, suggest `/make-3d`; for a dimensioned part, `/cad`.
2. **Generate.** Call the three-ws `scene_forge_generate` tool with `prompt` set to the
   description. The compiler checks layout, framing, grounding, collisions and lighting and
   repairs the scene before it is saved. It takes 30 to 120 seconds.
3. **Print the result:** the play link (opens on any phone, with View in AR), the permalink
   page, the GLB and USDZ links, and the scene script in a `js` code block if the user is
   working on a three.js project.
4. **Refine on request.** Call `scene_forge_generate` again with `parent_id` set to the
   scene's id and the change as `prompt`. To check or render a script the user edited, call
   `three_live_validate` or `three_live_render` with their `code`; to save it, call
   `scene_forge_compile` with `code`.

## When something goes wrong

- A sign-in answer (`auth_required` or `sign_in_required`): open **Customize** in the Cursor
  sidebar, find the `three-ws` server, sign in, then run the command again.
- Compiler diagnostics that survive repair: show them with their codes (TL100 to TL606) and
  offer one refinement that addresses the first.
