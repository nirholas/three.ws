---
name: 3d-embed
description: Write working code to show a model on a web page - three.js, React Three Fiber, or model-viewer - with the camera framed to the model and the right decoders.
argument-hint: <model path> [three|r3f|model-viewer]
---

Add a 3D model to a web page. The arguments, if any: $ARGUMENTS

1. Identify the model and the target. If no target was given, choose from the project: `r3f` if it uses React with `@react-three/fiber`, `three` if it uses three.js, otherwise `model-viewer`.
2. Work out the URL the app will serve the model from (in Vite, Next.js and CRA, files in `public/` are served from `/`). Copy the model there if it is not served yet.
3. Call `generate_embed` with the model, the target and `model_url`.
4. Put the code into the project where the user wants it, install any missing packages at the versions the code names, and keep the attribution comment.
5. Start or reuse the dev server and call `screenshot_scene` with `probe: true` to confirm the model shows up. Fix and re-check until the probe is clean.
