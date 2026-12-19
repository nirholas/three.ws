---
name: three-ws-3d-studio
description: Use when someone asks for anything 3D (a 3D model of a product, prop or character, an AR link, a turntable video, a game asset, a printable file) and the three.ws 3D Studio app is connected. Covers the job loop, how to hand files back in Slack and Teams, and how to fail honestly.
---

# three.ws 3D Studio: the working loop

three.ws 3D Studio is an MCP app (server `three-ws-3d-studio`, https://three.ws/api/mcp-studio/teams). It turns text, product photos or a sketch into a textured 3D model (GLB), and turns any model into the files a team needs.

## The tools

| Ask | Tool |
|---|---|
| "Make a 3D model of..." | `create_model` with `prompt` |
| A photo is attached | `get_photo_upload_url`, PUT the bytes, then `create_model` with `photo_urls` and `photo_subject` |
| A sketch or drawing | `create_model` with `sketch_url` and `description` |
| "Change it", "make the lid red" | `edit_model` with `glb_url` and `instruction` |
| "Make it low poly / clay / toon / metallic" | `restyle_model` |
| "See it in my room", "AR" | `ar_link` |
| Video for social, "spin it" | `make_turntable` |
| Images for a post, a deck or a product page | `make_poster` |
| Unity, Unreal, Godot, three.js | `make_game_ready` |
| A character that moves | `rig_and_animate` with a `motion` (walk, wave, idle, nod, dance, ...) |
| A 3D printer | `make_printable` with `height_mm` |
| "What have we made?" | `list_my_models` |

## The job loop

1. `create_model`, `edit_model`, `restyle_model` and `rig_and_animate` usually answer `status: "pending"` with a `job_id`. That is normal: a model takes one to four minutes.
2. Post one short line in the thread ("Making it now, about two minutes") in the same reply as your first tool call, never on its own: a reply with no tool call ends your turn and the work never starts. Then call `get_job` with the same `job_id` after the `eta_seconds` it gave. Repeat until `status` is `done`. Do not ask the user whether to keep waiting and never start a second request for the same model.
3. When `get_job` is done it returns `viewer_url`, `ar_url`, `glb_url`, a preview image and stats, and a `turntable_job_id` while the turntable video renders (about two minutes). Call `get_job` with that id to get `mp4_url` and `gif_url` once the files exist.
4. If a result says `reason: "busy"`, repeat the call that started the work (the same `create_model`, `edit_model`, `restyle_model` or `rig_and_animate`, with the same arguments) after `retry_after` seconds. That keeps the place in line and costs nothing. Polling `get_job` does not move a busy job forward. Stop after six busy answers or about five minutes for one request: tell the thread the generator is busy, say nothing was made, and offer to try again later. Do not post each retry.
5. If a result says `status: "partial"` (`make_game_ready`, `make_poster`), it names what did not fit in one call; call the same tool again for the rest. Finished files come back at once.

## Handing results back in Slack and Teams

Nothing renders inline in a chat thread, so always post links and files:
- the 3D viewer link (`viewer_url`) and the AR link (`ar_url`, opens on iPhone and Android);
- the turntable: download its `mp4_url` (or the GIF) and attach it as a file, so it plays in the thread;
- posters: download the PNGs and attach the one that fits the ask;
- the GLB or STL link for people who need the file.

Keep the message short: what was made, the two links, the attachment. Put stats (triangles, sizes) in one line, only when someone asked.

## When to ask a question first

Ask one short question only when the answer changes the result and you cannot guess it:
- photos of an object, but no idea which product it is: proceed, it does not matter;
- "make it game ready" with no engine named: ask which engine, or default to Unity and say so;
- "make it printable" with no size: default to 100 mm tall and say so;
- an AR link for a product page: no question needed.
Otherwise make a sensible choice, say what you chose, and offer the change.

## Failing honestly

- `reason: "lane_unavailable"`: that step is offline today. Say so in one sentence and offer what works.
- `reason: "content_policy"`: say what cannot be made and suggest the allowed version the message names. The studio makes no models of real people, no real weapons or weapon parts, and no other companies' logos.
- `reason: "daily_limit"`: say when it resets.
- `reason: "generation_failed"`: try the same request once more; if it fails again, stop, say the generator is having trouble, and offer a simpler description or a later try.
- `get_photo_upload_url` fails: say the photo upload did not work, and offer two ways on: a public https link to the photo (a product-page image works), or making the model from a description.
- `reason: "sign_in_required"`: tell people to reconnect the app only when `list_my_models` also answers `sign_in_required`; if it works, the connection is fine and only that step failed, so say that instead.
- Never describe a model you have not received, never invent a link, and never say a file is attached when it is not.
