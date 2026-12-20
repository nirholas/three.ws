# Talk a 3D world into existence with Grok Voice

[/voice/grok/world](/voice/grok/world) is a conversation with Grok in which
Grok builds a 3D scene around its own avatar while it talks. "Put a wooden
table here" and a table appears. "Put a lamp on it" and a lamp lands on the
table. "Make it night" and the light falls. "Do a little dance" and the avatar
dances. Ask about something happening right now and Grok looks it up on X or
the web before it builds. No typing is needed, and typing works too.

Then walk it: press **Walk** and walk the avatar through the world you just
described, in third person, with WASD or the arrow keys on a computer or the
on-screen pad on a phone. Or say "walk over to the lamp" and Grok walks there
itself, around whatever is in the way, and turns to face it.

It runs on Grok Voice realtime (xAI's speech-to-speech model,
`grok-voice-latest`), the same session broker and lip-synced avatar as
[/voice/grok](voice-grok.md), plus realtime function tools that the visitor's
own browser runs against the 3D scene.

## How a turn works

```
visitor          browser (/voice/grok/world)                 three.ws                    xAI
───────          ───────────────────────────                 ────────                    ───
                 POST /api/voice/grok/session {mode:"world"} ─▶ signed in, rate limited
                                                               mint client secret ──────▶ /v1/realtime/client_secrets
                 ◀─ { client_secret, session{instructions, tools}, studio_token }
                 open wss://api.x.ai/v1/realtime ────────────────────────────────────────▶
                 session.update { tools: 8 function tools + x_search + web_search } ─────▶
"put a table" ─▶ mic PCM16 16 kHz ───────────────────────────────────────────────────────▶
                 ◀──────────────────────────────── response.function_call_arguments.done
                 find_object {query:"wooden table"}
                   POST /api/mcp-studio search_catalog ──────▶ CC0 catalog (Poly Haven)
                   <agent-3d>.addProp(glb) : load, size, place, scale in
                 conversation.item.create function_call_output ──────────────────────────▶
                 response.create ────────────────────────────────────────────────────────▶
                 ◀──────────────────────────── reply audio 24 kHz + transcript ("There it is.")
```

- **The browser runs the world tools.** Placement happens in the visitor's own
  scene, so a server-side tool could find a model but never put it in front of
  this visitor. The tools are realtime function tools: Grok sends
  `response.function_call_arguments.done`, `GrokRealtime` hands the call to
  [src/voice/world-tools.js](../src/voice/world-tools.js), and the small JSON
  it returns goes back as a `function_call_output`.
- **Search runs inside xAI.** World sessions also carry xAI's own
  `x_search` and `web_search` tools. xAI runs them itself and the client never
  sees those calls, so "what's the weather in Austin, light the scene to match"
  is one turn: Grok searches, then calls `set_lighting`. Image and video
  understanding stay off.
- **The xAI key never reaches the browser.** The broker
  ([api/voice/grok/session.js](../api/voice/grok/session.js)) mints a
  short-lived client secret, exactly as on `/voice/grok`, on the visitor's own
  saved xAI key; the server key serves only internal testers
  ([docs/voice-grok.md](voice-grok.md#your-own-xai-key)).
- **Models come from the free studio MCP server** (`/api/mcp-studio`):
  `search_catalog` for ready-made CC0 objects (instant) and `forge_free` for a
  model made from words. In world mode the broker also hands this site's own
  page a short-lived studio token (`api/_lib/grok-world-token.js`: audience
  `/api/mcp-studio` only, client `grok-world`, 11 minutes) so the visitor's
  browser can make models on their account. It is sent only to the page's own
  origin, never with cookies.

## The tools

| Tool | What Grok can do | Notes |
|------|------------------|-------|
| `find_object` | Find a ready-made object in the catalog and place it at once | Always tried first. Returns `placed` with alternatives, `no_exact_match` with the closest three, or `not_found`. A model whose host refuses cross-origin loading is skipped and the next match placed. |
| `make_object` | Make a new model from a description | Answers `making` at once so Grok keeps talking; the browser follows the job (`check_job`) and places the model when it is done, then tells Grok, which says it is ready (after the visitor finishes speaking, never over them). A failed status check keeps following the same job, and a place in the image waiting line is kept by asking again with the same idempotency key. One retry of a failed generation, then an honest failure. Needs a signed-in visitor. |
| `place_object` | Move an object: left, right, front, behind, center, or on top of another | Whatever rests on it moves with it. |
| `remove_object` | Remove one object and anything resting on it | |
| `clear_world` | Remove everything | |
| `walk_to` | Walk the avatar over to an object (`target`: a prop id or name, or `start`) | Plans a route around every other object, walks it with the walk clip and turns to face the object; something resting on another object is reached at what holds it. Answers `arrived` (with `distance_m`) only once the avatar is there, a few seconds later, or `blocked`, `no_path`, or `stopped` when the visitor took over with the keys or the pad. Works in walk mode and in the orbit view. |
| `perform` | Make the avatar wave, bow, nod, shrug, think, point, clap, cheer, celebrate, flex, jump, backflip, dance, shuffle or samba | Clips from the shared animation library, retargeted to any rig. Dances play for 8 s, then the avatar settles back to idle. A rig that cannot take a clip says so, and a visitor whose device asks for reduced motion gets no moves. |
| `set_lighting` | Day, sunset, night or studio light | Built-in viewer presets only; the model can never hand the viewer a URL. |
| `x_search`, `web_search` | Look something up before building | Run by xAI, not by the page. |

Tool schemas live in one place,
[src/voice/world-tools.js](../src/voice/world-tools.js) (`WORLD_TOOL_SCHEMAS`,
`WORLD_SERVER_TOOLS`), imported by both the page and the broker
(`buildSessionConfig` in [api/_lib/grok-voice.js](../api/_lib/grok-voice.js)).
The speaking rules (`WORLD_INSTRUCTIONS`) follow the persona and its safety
and crisis instructions: one or two short sentences, find before make, keep
talking while a model is made, never claim an object is there before its tool
said `placed`.

## Limits

| Limit | Value | Enforced by |
|-------|-------|-------------|
| Objects in the scene | 12 | `PropStage` in [src/world/prop-stage.js](../src/world/prop-stage.js) (models still loading count) |
| New models per conversation | 3 (each with one retry, so 6 generation calls per studio token) | the page, and the studio on the token's `jti` (`grokWorldMakeSession`) |
| Model generations per account per day | 10 | the studio (`grokWorldMakeUserDaily`), before its own hourly quota |
| Generations per request | 1 (a JSON-RPC batch with two or more is refused, so a batch cannot slip past the caps above) | the studio |
| Talk time | 10 minutes, then a fixed spoken goodbye | the page (`force_message`, no generation) |
| Voice sessions | 20 per user per hour | the broker (`grokVoiceSessionUser`) |

A refusal is one plain sentence the voice can read out, for example "The world
builder can make 3 new models in one conversation, and they are used up.
Ready-made objects from the catalog still work." Prompts to `forge_free` go
through Forge's own content checks; a refused prompt comes back as a sentence.

Visitors talk on their own saved xAI key, so every session minute is billed
to the visitor's own xAI account at xAI's published voice price (the platform
key serves only internal testers). Every mint attempt is recorded in
`usage_events` under `xai-voice` with `meta.mode: "world"`. xAI bills
`x_search` and `web_search` calls to the same key, on its own pricing page.

## Walk it

**Walk** (beside Share world) hands the avatar to the visitor
([src/world/stage-walker.js](../src/world/stage-walker.js), through
`<agent-3d>.enterWalk()`):

| Input | What it does |
|-------|--------------|
| `W` `A` `S` `D` or the arrow keys | Walk, relative to the camera: `W` walks away from it. The avatar turns to face where it walks. |
| `Shift` | Jog instead of walk (the library's `jog` clip). |
| Drag the stage | Turn the follow camera around the avatar and tilt it. The wheel or a pinch moves it in and out. |
| The pad (phones and tablets) | Shown bottom left on a touch screen in walk mode; how far it is pushed is how fast the avatar walks. |
| `Esc`, **Exit walk** or **Walk** again | Back to the orbit view: the camera eases to where it was and refits the scene. The avatar stays where it walked to. |

- **Collision.** Every object on the floor is its footprint box (objects are
  never rotated), the avatar is a circle a fifth of its height across, and
  each step pushes the circle out of any box it overlaps, so the avatar slides
  along a sofa instead of sticking to it. Something flatter than about 10 cm,
  a rug, is walked over. Objects resting on others add nothing: what holds
  them is already in the way.
- **The stage** is a disc around where the avatar started, at least three
  avatar heights across in radius and grown to hold every object with room to
  walk past it. A faint ring on the floor marks its edge in walk mode and
  glows when the avatar walks into it.
- **Routes** (`walk_to`, and `walkTo()` on the element) are planned on a grid
  over the same boxes ([src/world/walk-nav.js](../src/world/walk-nav.js)): A*
  to the nearest spot the avatar can stand at the object, then straightened
  into a few legs checked against the real boxes. A walled-in object answers
  `no_path`; an avatar that stops making progress answers `blocked`.
- **Building while walking.** Grok keeps placing objects around the spot where
  the avatar started (PropStage reads the walker's layout), so "on the left"
  means the same place wherever the avatar stands, and a shared link rebuilds
  exactly what was built. An object that lands where the avatar stands nudges
  it aside.
- **Shared links.** Walk needs no Grok session: a shared world opens with a
  **Walk it** button in its banner for anyone, signed in or not.
- **Limits** are unchanged: 12 objects, 3 new models and 10 minutes of talk
  per session. Walking is free and has no time limit.

## Props on any `<agent-3d>`

The scene methods the world builder uses are public on the web component, so
any embed can place models around an avatar:

```js
const agent = document.querySelector('agent-3d');
const table = await agent.addProp('https://example.com/table.glb', { title: 'Table', slot: 'right' });
await agent.addProp('https://example.com/lamp.glb', { title: 'Lamp', onTopOf: table });
await agent.setLighting('sunset');
await agent.performClip('wave');
```

`addProp`, `moveProp`, `removeProp`, `clearProps`, `getProps`, `setLighting`,
`performClip` and `stageCanvas` are documented in
[web-component.md](web-component.md#props-around-the-avatar), and the walking
methods (`enterWalk`, `walkInput`, `walkTo`, `exitWalk`, `walkState`) in
[web-component.md](web-component.md#walking-among-the-props).

## Share a world

**Share world** packs the scene into the link's fragment (`#w=...`,
[src/world/share.js](../src/world/share.js)): catalog objects by catalog id,
made models by URL, each with its slot, what it rests on and its size, plus
the light. Anyone who opens the link sees the same scene and can keep building
on it with their own Grok session; a visitor without one can still turn it
and share it again. The fragment never reaches a server.

A link never names a model host for a catalog object (the id is looked up
again through `get_catalog_item`), and a made model travels only when it is
on a host three.ws serves models from. A crafted link cannot make the page
load a model from anywhere else; such entries are dropped. Titles reach Grok in
tool results, so a catalog object takes the catalog's own title on replay and
a link's title is reduced to plain words. Switching avatars
carries the world over to the new body the same way.

## Record a clip

**Record 30 s** captures the stage canvas (with the light's sky painted behind
it and a small three.ws watermark) plus both voices, Grok's reply and the
visitor's microphone, into a WebM that downloads when it ends
([src/voice/world-recorder.js](../src/voice/world-recorder.js)). The shot
list for the launch clip is
[docs/x-posts/2026-12-grok-talk-a-world-clip.md](x-posts/2026-12-grok-talk-a-world-clip.md).

## Without a key or signed out

The page never fakes Grok. `GET /api/voice/grok/session` says whether voice is
configured for this visitor. A signed-in visitor who saved their own xAI key
builds on that key. A signed-in visitor without one gets a paste-your-key
form right on the page ([src/voice/xai-key-form.js](../src/voice/xai-key-form.js)):
the value is checked for the shape of an xAI key in the browser and again on
the server, saved with `PATCH /api/user/provider-keys` (the same encrypted
store as account settings), cleared from the input as soon as the save
returns, and then the status is read again so Start talking is ready with no
reload. A signed-out visitor is asked to sign in and comes straight back to
the form. If xAI refuses the saved key when a session starts, the broker
answers `503 grok_voice_key_rejected` with `key_source: "own"` and a sentence
that names the visitor's key, and the page shows the form again with xAI's
reason. If the status cannot be read at all, the page says the service is
unreachable.
A broker `503` during connect switches the page to that state with no reload.
A shared world link still opens in every state.

## What xAI's docs say (read 2026-12-18 and 2026-12-19)

Source pages: `docs.x.ai/developers/model-capabilities/audio/speech-to-speech`
(now served at `docs.grok.com/developers/model-capabilities/audio/speech-to-speech`),
sections "Using tools with Grok Speech to Speech API", "Handling function call
responses" and "Parallel tool calling", and the realtime schema
`docs.x.ai/voice-realtime.ws.json`.

- **Function tools in realtime: yes.** `session.update` carries
  `tools: [{ type: "function", name, description, parameters }]`. There is no
  `tool_choice`, so none is sent. Grok sends
  `response.function_call_arguments.done` with `name`, `call_id` and
  `arguments`; the client answers `conversation.item.create` with a
  `function_call_output` item for that `call_id`, then one `response.create`
  after every parallel call has answered.
- **Server-side tools in realtime: yes.** `web_search` (`allowed_domains`,
  `excluded_domains`, `enable_image_understanding`, `location`), `x_search`
  (`allowed_x_handles`, `excluded_x_handles`, `from_date`, `to_date`, image and
  video understanding flags), `file_search` and `mcp` (`server_url`,
  `server_label`, `allowed_tools`, `authorization`, `headers`) run inside xAI;
  no client events are documented for them. A native `mcp` tool cannot place a
  model in the visitor's scene, which is why the world tools are browser
  function tools.
- **An invalid tool configuration** is answered with an `error` event and the
  previous configuration stays active. For the first `session.update` that
  would mean a session with no tools and no instructions, so `GrokRealtime`
  resends the config once without the server-side tools when that happens and
  the page says live search is off for the session.
- **Mid-session injection: yes.** `conversation.item.create` with a `system`
  message (schema) tells Grok a model finished; `force_message`
  (`role: "assistant"`, `content: [{ type: "output_text" }]`, no
  `response.create`) speaks the fixed goodbye line verbatim.

## Prove it

Without a key, against the dev server (`npx vite --port 3201 --strictPort`):

```bash
node scripts/verify-voice-grok-world.mjs --base http://127.0.0.1:3201
```

This drives `/voice/grok/world` in headless Chromium (SwiftShader WebGL). The
session broker answers with the real `buildSessionConfig` output, xAI's socket
is answered at the network boundary with the documented event shapes, and the
studio calls go to the real `/api/mcp-studio` and the real CC0 catalog. The
script types the starter lines, asserts each object lands in the scene and in
the activity feed, measures the time from the tool call to the prop on screen,
and saves screenshots and a JSON report under `prompts/grok-world/_generated/`
(`--out <dir>` to put them elsewhere).

It then walks the world: "Walk over to the lamp" must leave the avatar standing
at the table under the lamp; Walk turns walk mode on; held keys must move the
avatar; driving it into the sofa must stop it at the edge of whatever it walks
into without ever entering any object; jogging for the edge must keep it inside
the stage; `Esc` must hand the camera back. The shared link is then walked by
a visitor with no Grok session (the banner's **Walk it**), and on a 390 px
touch screen with the on-screen pad (`--no-phone` skips that step).

Live, on a server with Grok Voice enabled and a signed-in browser profile:

```bash
node scripts/verify-voice-grok-world.mjs --base https://three.ws --live --profile <chromium user-data-dir signed in to three.ws>
```

Live on your own machine, for the team's internal runs (the key never leaves
the process, and both servers listen on 127.0.0.1 only):

```bash
( set -a; . ~/.config/xai/env; set +a; OUT=/tmp/grok-world node scripts/grok-world-local-server.mjs ) &
VITE_NO_HMR=1 DEV_API_PROXY=http://127.0.0.1:3391 npx vite --host 127.0.0.1 --port 3392 --strictPort &
VOICE_SESSION_COOKIE=<"admin" or "byok" from /tmp/grok-world/sessions.json> \
  node scripts/verify-voice-grok-world.mjs --base http://localhost:3392 --live
```

`grok-world-local-server.mjs` runs the real server on a throwaway database
with an internal account, an account with its own saved xAI key and one with
none, a bundled avatar, and the CC0 catalog read from production's public
manifests. Load the page once before the run: Vite bundles its dependencies
on the first visit and, with hot reload off, does not reload the page for it.
Measured on 2026-12-20: all eight lines and the share link pass on the
platform key and on an account's own key, with a median of about half a
second from Grok's tool call to the model on stage
([internal test log](ops/grok-internal-testing.md), row 18).

Tests: [tests/grok-world-tools.test.js](../tests/grok-world-tools.test.js),
[tests/grok-world-props.test.js](../tests/grok-world-props.test.js),
[tests/grok-world-share.test.js](../tests/grok-world-share.test.js),
[tests/grok-world-session.test.js](../tests/grok-world-session.test.js),
[tests/grok-world-studio-caps.test.js](../tests/grok-world-studio-caps.test.js),
[tests/grok-world-walk-nav.test.js](../tests/grok-world-walk-nav.test.js),
[tests/grok-world-walker.test.js](../tests/grok-world-walker.test.js) and
[tests/grok-voice-realtime-tools.test.js](../tests/grok-voice-realtime-tools.test.js).

## Extend it

Add a tool in three places: its schema in `WORLD_TOOL_SCHEMAS`, its case in
`createWorldTools().run`, and a line in `WORLD_INSTRUCTIONS` if Grok needs to
know when to use it. The broker picks the schema up on the next deploy, and
the tests above pin the shape. Keep results small (ids, names, statuses):
whatever a tool returns is read by the model, not the visitor.
