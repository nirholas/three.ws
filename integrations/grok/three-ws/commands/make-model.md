---
description: Make one 3D model with three.ws, check a render of it, and print its links
argument-hint: <what to model>
---

# Make a model

The user wants: $ARGUMENTS

If that is empty, ask what to make and stop.

1. Search the catalog with `search_catalog`. If an asset is the same thing the user described, offer it first.
2. Otherwise start `forge_free`. Send a prompt that names one object, its material and its style, plus an `idempotency_key` you make up. A retry uses the same key.
3. While the job is pending, call `get_job` at the pace it asks for. Give up after ten minutes and hand over the job id.
4. Render the finished GLB with `look_at_model` and tell the user plainly what you see. If something is broken, suggest one fix with `refine_model` and wait for a yes.
5. Finish with the GLB link, the viewer link and the embed code, copied exactly from the tool's answer.

If a tool says `sign_in_required`, ask the user to open `/mcps`, select `three-ws` and press `i`. If it reports a limit, repeat its message and stop.
