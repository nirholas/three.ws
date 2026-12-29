# three.ws 3D Studio for teams (Grok Bot)

A remote MCP server that gives a team's AI assistant a 3D production studio: Grok Bot in Slack or Microsoft Teams, Grok Build, Cursor, or any MCP client. Someone asks for a product in 3D, an edit, an AR link, a turntable or a game-ready rigged version, and the finished files come back in the thread.

| | |
|---|---|
| **Server URL** | `https://three.ws/api/mcp-studio/teams` |
| **OAuth server URL** | `https://three.ws/api/mcp-studio/teams?auth=oauth` (a connector setting, not a page: it answers 401 until signed in, which starts OAuth) |
| **How to connect page** | [`https://three.ws/api/mcp-studio/teams?connect`](https://three.ws/api/mcp-studio/teams?connect): the steps per client; also what a browser gets on either URL above |
| **Transport** | Streamable HTTP, JSON-RPC over `POST`; an MCP client's `GET` (SSE or `*/*`) answers 405, a browser's `GET` (`Accept: text/html`) gets the How to connect page |
| **Protocol** | MCP `2025-06-18` |
| **Auth** | OAuth 2.1 with PKCE and dynamic client registration (Grok Bot supports both), or a three.ws connector API key as `Authorization: Bearer` |
| **Workspace** | the three.ws account the connector signed in as |
| **Tools** | 12, listed anonymously; every call needs a signed-in workspace |
| **Payments** | none: no wallet, token, x402 or paid lane anywhere on this server |
| **Bot templates and skills** | public repo [`nirholas/three-ws-3d-studio`](https://github.com/nirholas/three-ws-3d-studio) |

## Connect it

**Grok Bot.** Connect apps, Add a custom connector: Name `three-ws-3d-studio`, Type Remote HTTPS, Server URL `https://three.ws/api/mcp-studio/teams?auth=oauth`, no headers, OAuth Client ID empty. Sign in with a free three.ws account and approve. Or tell the bot: "Add the MCP server https://three.ws/api/mcp-studio/teams?auth=oauth (call it three-ws-3d-studio)."

**Already added, not signed in.** Grok Bot: Connect apps, `three-ws-3d-studio`, Sign in. Claude Code: `claude mcp add --transport http three-ws-3d-studio "https://three.ws/api/mcp-studio/teams?auth=oauth"`, then `/mcp`, `three-ws-3d-studio`, Authenticate. An anonymous tool call answers `sign_in_required` with `sign_in_url` set to the How to connect page, `server_url` set to the OAuth server URL, and `sign_in_steps` with these steps per client.

**A connector key.** At [three.ws/dashboard/api](https://three.ws/dashboard/api) choose New key, For an AI agent. Use the plain URL and send `Authorization: Bearer sk_live_...`.

```bash
curl -s https://three.ws/api/mcp-studio/teams \
  -H "Authorization: Bearer $THREE_WS_API_KEY" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq '[.result.tools[].name]'
```

## Tools

| Tool | What it does | Built on |
|---|---|---|
| `create_model` | Text, 1 to 6 photos (`photo_subject` required), or a sketch plus a description. Returns the model or a pending `job_id`. | the free studio's `forge_free` and `/api/forge` |
| `get_job` | Status. When done: GLB, viewer and AR links, a turntable rendering in the background (`turntable_job_id`; `get_job` on it gives the MP4 and GIF links once they exist), a preview image (MCP image content), stats. | the studio's `get_job`, then the delivery pack |
| `edit_model` | Change a model in plain words; a new version anchored to the old one. | `refine_model` |
| `restyle_model` | `low_poly` (in-process decimation), `voxel`, `brick`, `voronoi` (stylize worker), `clay`, `toon`, `plush`, `metallic`, `wood`, `marble`, `glass`, `gold`, `custom`. | `/api/forge-remesh`, `/api/forge-stylize`, `refine_model` |
| `make_game_ready` | Polygon budget, LOD0 to LOD2 at 100, 50 and 25 percent, texture size, before and after stats, import steps for Unity, Unreal, Godot, three.js. | `/api/forge-remesh` triangle simplify (in-process, keeps textures and skins) |
| `rig_and_animate` | Auto-rig, then bake a motion from the 113-clip library. A model with a skeleton is animated directly. | `rig_mesh` |
| `make_printable` | Watertight STL at a height in mm, a colour 3MF, the repaired GLB and a printability report. | `/api/print/prepare` |
| `make_poster` | PNGs: `slack` 1200x675, `x` 1600x900, `instagram_square` 1080x1080, `instagram_portrait` 1080x1350, `story` 1080x1920, `product_page` 2000x2000 on white, `link_preview` 1200x630. | the CPU renderer |
| `make_turntable` | A seamless 360 degree loop, H.264 MP4 at 24 fps, 3 to 8 s: square 720x720, landscape 1280x720, portrait 720x1280, plus a GIF. A loop is about 120 CPU frames, more than one call may take, so it renders in the background in its own CPU pool: the result gives a `job_id`, and `get_job` answers with the file links once they exist. | the CPU renderer streamed into ffmpeg |
| `ar_link` | One link: Quick Look on iOS, Scene Viewer on Android, the viewer on a computer; plus a `<model-viewer>` product-page snippet. | `/api/ar` |
| `list_my_models` | The workspace's own finished models. | your account's models |
| `get_photo_upload_url` | A presigned PUT for one photo (PNG, JPEG or WebP, up to 8 MB) and the public URL to pass to `create_model`. | `/api/forge-upload` |

Generation results arrive as a pending job far more often than not, so the server's instructions and the plugin's `three-ws-3d-studio` skill tell the bot to keep calling `get_job` without asking anyone, and to repeat the original create, edit, restyle or rig call when a result answers `busy`, after `retry_after` seconds (the image step's waiting line keeps a place for a repeat; polling `get_job` does not move it). A finished job is delivered once and then answered from memory, so polling a done job re-renders nothing; `get_job` never starts a render either (a turntable lost to a restart answers `render_lost`, and the bot calls `make_turntable` again). A busy answer on `get_job` hands back the units the starting call spent, once per job. `rig_and_animate` checks the motion name before any rigging, and a fresh rig whose motion bake fails still comes back (`rigged_only`). Finished levels of detail and posters come back with `status: "partial"` when a later one fails. A read-only OAuth grant keeps `ar_link` and `list_my_models` only. `make_game_ready` and `make_poster` stay inside a 40 s call budget: what does not fit is named in the result (`status: "partial"`) for a repeat call, and finished files come back at once.

## Limits

| Allowance | Per day | Keyed on |
|---|---|---|
| New or regenerated models (`create_model`, `edit_model`, `restyle_model` with a look: clay, toon, plush, metallic, wood, marble, glass, gold, custom) | 25 | the workspace |
| Outputs (game-ready, printable, posters, turntables, rig and animate, `restyle_model` with `low_poly`, `voxel`, `brick` or `voronoi`) | 120 | the workspace |
| Photo upload links | 60 | the workspace |

Plus request-rate caps shared with the other three.ws MCP servers. When the renderers are full, a call waits up to 15 s, then answers busy. A refusal is a tool result that names the allowance, the maximum and the reset time. Requests refused by validation or the content policy spend nothing, and a call that is charged and then does no work (an input check inside the tool, a refused link, an offline lane, a generator that answered busy, a model that cannot be closed for printing) gets its unit back. A generation that ran and failed keeps the charge.

## Guards

- **SSRF.** Every URL argument must be `https` on the standard port, with no credentials, no bare IP and a public host name, and must resolve only to public addresses.
- **Content policy**: the free studio's classifier, plus real people's likenesses, buildable weapons and weapon parts (stricter for `make_printable`, which also re-checks the prompt a workspace's own model was made from), and other companies' logos on request.
- **Workspace isolation.** `get_job` refuses a job id from another workspace and one older than a day. `list_my_models` reads only the caller's account.
- **Idempotency.** `idempotency_key` on text prompts and edits, through the studio's store: the same key and arguments within 24 hours return the first job.
- **No paid lane.** The paid Game-Ready export (`/api/forge-gameready`) and the paid Forge tiers are never called.

## Privacy

Models are unlisted. Once a photo job finishes, the photos uploaded through `get_photo_upload_url` are deleted, and the copy of the photo the forge keeps as the model card's preview is replaced with a render of the model, for photos passed by link too. A failed or busy attempt keeps its photos, because the result tells the bot to try again with the same links. Every upload link the server hands out is recorded; a photo no finished job collects (a failed attempt that was not retried, a refused call, a bot that stopped polling, a photo never used) is deleted, with any forge copy of it on a model card, by an hourly clean-up once it is six hours old. See [the privacy policy, section 10f](https://three.ws/legal/privacy#studio-teams).

## Engine import notes: sources

- Unity glTFast: https://docs.unity3d.com/Packages/com.unity.cloud.gltfast@6.0/manual/installation.html and ImportEditor.html
- Unreal Engine 5 glTF (Interchange): https://dev.epicgames.com/documentation/en-us/unreal-engine/importing-gltf-files-into-unreal-engine; LOD import: https://dev.epicgames.com/documentation/en-us/unreal-engine/creating-and-using-lods-in-unreal-engine
- Godot 4 mesh LOD and visibility ranges: https://docs.godotengine.org/en/stable/tutorials/3d/mesh_lod.html, https://docs.godotengine.org/en/stable/tutorials/3d/visibility_ranges.html
- three.js LOD: https://threejs.org/docs/pages/LOD.html
- AR formats: https://developer.apple.com/augmented-reality/quick-look/, https://developers.google.com/ar/develop/scene-viewer, model-viewer 4.4.0
