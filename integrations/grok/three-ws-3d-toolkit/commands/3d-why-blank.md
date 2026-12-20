---
name: 3d-why-blank
description: Find out why a three.js or React Three Fiber canvas is blank, black or wrong - screenshot the running page and run the probe checks.
argument-hint: <dev server URL, e.g. http://localhost:5173/>
---

Find out why the 3D canvas is blank and fix it. The arguments, if any: $ARGUMENTS

Do every step below in this one turn. Do not stop after the diagnosis to say what you will do next: make the edit, re-check, and only then reply.

1. Use the URL given. If none was given, find the dev server URL (check running terminals, `package.json` scripts, or the Vite/Next default ports 5173 and 3000) and confirm it responds.
2. Call `screenshot_scene` with that URL and `probe: true`.
3. Look at the screenshot, then read the findings in order. The first `error` finding is usually the cause. Also read the console errors and failed requests.
4. Find the code responsible in the workspace and fix it by editing the file with your file-editing tool. Code that only appears in your reply changes nothing. Common fixes: give the canvas parent a height, start the render loop, fix the asset path, move the camera from the model's bounds, add lights or an environment map, set the texture color space.
5. Call `screenshot_scene` again and confirm the model is now visible and the probe is clean. If it still reports the same error, or says the page is unchanged, your edit did not reach the page: read the file again, write the fix, and check again. Do not report success until a new screenshot shows a clean probe.

Stay on this problem. Fix what makes the canvas blank or wrong, and nothing else; mention other issues you notice (a heavy model, warnings) at the end without fixing them. If the project's own files disagree (a script that is not there, a README that is out of date), do not investigate them: the page at the URL is what matters.
