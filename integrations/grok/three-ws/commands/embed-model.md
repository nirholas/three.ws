---
description: Write the HTML that shows a GLB on a web page
argument-hint: <https URL of a .glb>
---

# Embed a model

Model: $ARGUMENTS

1. You need a public `https://` link to a GLB. Without one, ask for it and stop.
2. Find out what it is with `look_at_model`, or ask the user.
3. For a character, follow the `embed-three-ws-avatar` skill and use the pinned script tag it gives. For an object, use Google's `<model-viewer>` with `camera-controls` and a short `alt` text that says what the model shows.
4. Print the HTML in one code block. Give the element a fixed height, and load its script once per page.
5. If a project is open, offer to add the code to a page the user picks.

The site that hosts the GLB must allow other sites to load it (CORS). Links from three.ws already do.
