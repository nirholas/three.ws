---
name: texture
description: Paint a new texture onto a GLB from a description with three.ws, check it with a render, and print the retextured GLB
---

# Retexture a model

Repaint the model at the URL the user typed after this command, using the description that
follows the URL (for example `/texture https://.../chair.glb worn oak with brass studs`).

1. **Check the input.** It must start with one public `https://` URL ending in `.glb`, then a
   description of at least three words. If either is missing, ask for it in one short line
   and stop.
2. **Pick the material family.** If the description is clearly one family (metal, wood,
   fabric, plastic, glass, or a person's skin and clothes), set `material_class` to it
   (`person` for a character). Otherwise leave it out.
3. **Repaint.** Call the three-ws `retexture_model` tool with `mesh_url` set to the URL,
   `prompt` set to the description and `texture_size` 1024. To change one area only (a
   logo, a stain, one panel), tell the user that `retexture_region` takes a mask image of
   that area, and stop unless they give one.
4. **Wait for it.** Call `generation_status` with the `job_id`, waiting the `poll_after`
   seconds it returns between calls. A retexture usually takes 2 to 4 minutes. Tell the
   user the phase once. Stop after 10 minutes and give them the job id.
5. **Look at it.** Call `look_at_model` on the finished GLB with `views`
   `["front", "three-quarter", "back"]`. Say in one sentence whether the new surface matches
   the description, and name any view where it smears or tiles badly.
6. **Print the result:**

   ```
   Retextured GLB:  <glb_url>
   Viewer:          https://three.ws/viewer?src=<glb_url, URL-encoded>
   ```

## When something goes wrong

- A sign-in answer (`auth_required` or `sign_in_required`): open **Customize** in the Cursor
  sidebar, find the `three-ws` server, sign in, then run the command again.
- A rate-limit answer: show the message as given, including when it resets. Do not loop.
- `failed`: show the reason. A mesh with no UV layout cannot be textured; offer
  `remesh_model` with `operation` `"repair"` first.
