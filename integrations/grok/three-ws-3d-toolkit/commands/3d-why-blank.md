---
name: 3d-why-blank
description: Find out why a three.js or React Three Fiber canvas is blank, black or wrong - screenshot the running page and run the probe checks.
argument-hint: <dev server URL, e.g. http://localhost:5173/>
---

Find out why the 3D canvas is blank. The arguments, if any: $ARGUMENTS

1. Use the URL given. If none was given, find the dev server URL (check running terminals, `package.json` scripts, or the Vite/Next default ports 5173 and 3000) and confirm it responds.
2. Call `screenshot_scene` with that URL and `probe: true`.
3. Look at the screenshot, then read the findings in order. The first `error` finding is usually the cause. Also read the console errors and failed requests.
4. Find the code responsible in the workspace and fix it. Common fixes: give the canvas parent a height, start the render loop, fix the asset path, move the camera from the model's bounds, add lights or an environment map, set the texture color space.
5. Call `screenshot_scene` again and confirm the model is now visible and the probe is clean. Do not report success without the new screenshot.
