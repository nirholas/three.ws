---
name: game-ready
description: Check a GLB against a triangle budget with three.ws, simplify and repair it for a game engine, and print the optimized model with its stats
---

# Make a model game-ready

Get the model at the URL the user typed after this command under a triangle budget for a
game or a real-time web scene. An optional number after the URL is the budget (for example
`/game-ready https://.../ship.glb 8000`); without one, use 10000 for a hero prop and say so.

1. **Check the input.** It must be one public `https://` URL ending in `.glb` or `.gltf`. If
   it is missing, ask for it in one short line and stop.
2. **Measure it.** Call the three-ws `inspect_model` tool with `url` set to the URL, and
   call `validate_model` with the same `url`. Report the triangle count, materials, texture
   sizes, and the number of validator errors and warnings.
3. **Decide.** If the model is already under the budget and has no validator errors, say
   so, skip to step 5 and do not change it.
4. **Simplify and repair.** Call `remesh_model` with `mesh_url` set to the URL, `operation`
   `"full"` (repair plus simplify) and `target_faces` set to the budget. Call
   `generation_status` with its `job_id`, waiting the `poll_after` seconds it returns, until
   it is done (usually 10 to 60 seconds). Then call `look_at_model` on the result with
   `views` `["three-quarter", "side"]` and say whether the silhouette survived. If it
   collapsed, offer one retry with a budget twice as high.
5. **Advise.** Call `optimize_model` with `url` set to the final GLB and list its top three
   suggestions (compression, texture sizes, draw calls) in one line each.
6. **Print the result:**

   ```
   Game-ready GLB:  <glb_url>
   Triangles:       <before> -> <after>
   Viewer:          https://three.ws/viewer?src=<glb_url, URL-encoded>
   ```

   For Unity or Unreal with a rigged model, mention that `remesh_model` with `operation`
   `"convert"` and `output_format` `"fbx"` keeps the skeleton and skin weights.

## When something goes wrong

- A sign-in answer (`auth_required` or `sign_in_required`): open **Customize** in the Cursor
  sidebar, find the `three-ws` server, sign in, then run the command again.
- A rate-limit answer: show the message as given, including when it resets. Do not loop.
