---
name: inspect
description: Validate a GLB or glTF against the Khronos spec with three.ws, report what is in it, and list how to make it lighter
---

# Inspect a model

Report on the model at the URL the user typed after this command.

1. **Check the input.** It must be one public `https://` URL ending in `.glb` or `.gltf`. If it
   is missing, ask for it in one short line and stop. A local file path will not work; the
   model has to be reachable on the web.
2. **Validate.** Call the three-ws `validate_model` tool with `url` set to the URL. Report the
   error and warning counts and the first five errors with their pointers.
3. **Measure.** Call `inspect_model` with the same `url`. Report meshes, triangles, vertices,
   materials, textures and their sizes, animations, and extensions used.
4. **Advise.** Call `optimize_model` with the same `url` and list its suggestions, largest
   saving first, one line each.
5. **Look at it.** Call `look_at_model` with `glb_url` set to the URL and `views`
   `["front", "three-quarter"]`, and say in one sentence what it shows.

Finish with one line: ship it as is, or the single change that would help most (for
example `/game-ready` for a heavy mesh, or `remesh_model` with `operation` `"repair"` for
validator errors in the geometry).
