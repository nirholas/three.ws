---
name: turntable
description: Render a turntable or camera-move video of a GLB with three.ws, to share, post or put on a product page
---

# Render a turntable

Make a short video of the model at the URL the user typed after this command.

1. **Check the input.** It must be one public `https://` URL ending in `.glb`. If it is
   missing, ask for it in one short line and stop.
2. **Render.** Call the three-ws `render_model_video` tool with `glb_url` set to the URL and
   `move` `"turntable"`. If the user asked for a cinematic camera move (push in, reveal),
   set `move` to it and `engine` `"grok"`; that returns a job with a `poll_url` to fetch
   until it is done, usually within two minutes.
3. **Print the result:** the animated turntable link (it plays in any `<img>` tag), the six
   still renders, and the MP4 and clip page for a Grok clip. For an MP4 of the turntable
   itself, point the user to the Video node at https://three.ws/forge/workflows.
