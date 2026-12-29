---
name: ar
description: Turn a GLB into a one-tap "View in your space" AR link with three.ws, for iPhone, Android and a QR code on desktop
---

# Put a model in AR

Make an AR link for the model at the URL the user typed after this command.

1. **Check the input.** It must be one public `https://` URL ending in `.glb` or `.gltf`. If
   it is missing, ask for it in one short line and stop.
2. **What is it?** If the user said it is a character or the URL came from `/rig`, use
   `kind` `"avatar"`; otherwise `"model"`. When unsure, call `look_at_model` on it with
   `views` `["front"]` and decide from the render.
3. **Export.** Call the three-ws `export_ar` tool with `glb_url` set to the URL, `kind`, and a
   short `title` naming the object.
4. **Print the result:** the AR link (it opens Quick Look on iPhone and iPad, Scene Viewer or
   WebXR on Android, and a QR code on a desktop), the viewer link, and for an avatar the
   `irlUrl` living-agent link. Tell the user to open the AR link on their phone, or scan the
   QR code from the desktop page.
