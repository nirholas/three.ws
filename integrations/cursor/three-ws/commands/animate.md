---
name: animate
description: Put a motion on a rigged humanoid GLB with three.ws, from the preset library or generated from a description
---

# Animate a character

Animate the rigged model at the URL the user typed after this command with the motion that
follows it (for example `/animate https://.../hero.glb wave hello`).

1. **Check the input.** It must start with one public `https://` URL ending in `.glb`, then a
   motion. If either is missing, ask in one short line and stop. The model must be a rigged
   humanoid: if the user is not sure, or a call below says there is no skeleton, run `/rig`
   on it first.
2. **Try the library.** Call the three-ws `list_animations` tool and look for a preset that
   matches the motion (idle, walk, run, wave, dance and so on).
3. **Apply it.** If a preset fits, call `apply_animation` with `model_url` set to the URL,
   `animation` set to the preset name and `format` `"glb"`. Several motions at once go in
   `animations` (up to 8). If no preset fits, call `text_to_animation` with `prompt` set to
   the motion, `model_url`, `duration_seconds` 4 and `format` `"glb"`.
4. **Print the result:** the animated GLB when one was baked, otherwise the clip JSON in a
   code block with one line on loading it with three.js `AnimationMixer`, plus
   `https://three.ws/pose?src=<GLB URL, URL-encoded>` to preview poses. Mention that
   `/embed <animated GLB>` gives an `<agent-3d>` that plays it.

## When something goes wrong

- A sign-in answer (`auth_required` or `sign_in_required`): open **Customize** in the Cursor
  sidebar, find the `three-ws` server, sign in, then run the command again.
- A bake that falls back to clip JSON is expected for heavy textured rigs; hand over the
  clip and the pose link.
