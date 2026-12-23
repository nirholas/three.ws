---
name: image-to-3d
description: Reconstruct a textured 3D model from one photo, or two to four views of the same object, with three.ws, and check it with a render
---

# Turn photos into a 3D model

Reconstruct a model from the image URL or URLs the user typed after this command.

1. **Check the input.** One to four public `https://` image URLs (PNG, JPG or WebP) of the
   same object. If there are none, ask for them in one short line and stop. Several views
   (front, back, left, right) give a better back side than one photo.
2. **Clean the photo.** If an image has a busy background, call the three-ws
   `remove_background` tool with `image_url` set to it, collect it with
   `generation_status`, and use the cut-out instead.
3. **Reconstruct.** Call `image_to_3d` with `image_url` for one image or `image_urls` for
   several, and `tier` `"standard"` (`"high"` when the user asked for detail). Call
   `generation_status` with the `job_id`, waiting the `poll_after` seconds it returns,
   until it is done (usually 1 to 3 minutes). Stop after 10 minutes and give the job id.
4. **Look at it.** Call `look_at_model` on the finished GLB with `views`
   `["front", "back"]` and say in one sentence whether it matches the photos.
5. **Print the result:**

   ```
   GLB:     <glb_url>
   Viewer:  https://three.ws/viewer?src=<glb_url, URL-encoded>
   ```

## When something goes wrong

- A sign-in answer (`auth_required` or `sign_in_required`): open **Customize** in the Cursor
  sidebar, find the `three-ws` server, sign in, then run the command again.
- A rate-limit answer: show the message as given, including when it resets. Do not loop.
