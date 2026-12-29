---
description: Give a humanoid GLB a skeleton with three.ws so it can be posed and animated
argument-hint: <https URL of a .glb>
---

# Rig a model

Model: $ARGUMENTS

1. You need a public `https://` link to a GLB. Without one, ask for it and stop.
2. Render the model with `look_at_model`. The rig fits a standing figure with a head, two arms and two legs. For anything else, explain that and continue only if the user insists.
3. Start `rig_mesh` with the link and an `idempotency_key`. Collect the result with `get_job` if it is pending.
4. Print the rigged GLB and viewer links from the answer, then `https://three.ws/pose?src=` followed by the URL-encoded GLB link. The original file is not changed.

If the job fails, pass on the reason it gives. If a tool says `sign_in_required`, ask the user to open `/mcps`, select `three-ws` and press `i`.
