# three.ws

You can make and find 3D models through the `three-ws` MCP server.

- **Look before you make.** Call `search_catalog` first. A finished asset is better than a new draft, and it is instant.
- **Pick one tool.** `forge_free` for an object, `forge_avatar` for a character that will move, `rig_mesh` for a GLB the user already has, `refine_model` to change one you made.
- **Send an `idempotency_key`** with every generation and use the same key when you retry.
- **Wait properly.** A `pending` answer has a `job_id`. Call `get_job` after the `eta_seconds` it gives. After ten minutes, stop and give the user the job id.
- **Check the result.** Call `look_at_model` before you say a model is done. Say what is wrong if something is.
- **Only share real links.** Every URL you print must come from a tool answer.
- **Signing in.** Making a model needs a three.ws account. If a call answers `sign_in_required`, ask the user to run `/mcp auth three-ws`.
- **Privacy.** Anyone with a model's link can open it. Keep private details out of prompts.
