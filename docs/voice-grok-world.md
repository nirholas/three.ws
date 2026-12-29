# Talk a 3D world into existence with Grok Voice

[/voice/grok/world](https://three.ws/voice/grok/world) is a conversation with Grok in which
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
  `response.function_call_arguments.done`,
  [`GrokRealtime`](../packages/agent-3d/src/voice/grok-realtime.js) hands the
  call to the page, and the small JSON it returns goes back as a
  `function_call_output`.
- **Search runs inside xAI.** World sessions also carry xAI's own
  `x_search` and `web_search` tools. xAI runs them itself and the client never
  sees those calls, so "what's the weather in Austin, light the scene to match"
  is one turn: Grok searches, then calls `set_lighting`. Image and video
  understanding stay off.
- **The xAI key never reaches the browser.** The broker mints a
  short-lived client secret, exactly as on `/voice/grok`, on the visitor's own
  saved xAI key ([your own xAI key](voice-grok.md#your-own-xai-key)).
- **Models come from the free studio MCP server** (`/api/mcp-studio`):
  `search_catalog` for ready-made CC0 objects (instant) and `forge_free` for a
  model made from words. In world mode the broker also hands the page a
  short-lived studio token so the visitor's browser can make models on their
  account.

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

The speaking rules follow the persona and its safety
and crisis instructions: one or two short sentences, find before make, keep
talking while a model is made, never claim an object is there before its tool
said `placed`.

## Limits

| Limit | Value |
|-------|-------|
| Objects in the scene | 12 (models still loading count) |
| New models per conversation | 3 (each with one retry) |
| Model generations per account per day | 10 |
| Talk time | 10 minutes, then a fixed spoken goodbye |
| Voice sessions | 20 per user per hour |

A refusal is one plain sentence the voice can read out, for example "The world
builder can make 3 new models in one conversation, and they are used up.
Ready-made objects from the catalog still work." Prompts to `forge_free` go
through Forge's own content checks; a refused prompt comes back as a sentence.

Visitors talk on their own saved xAI key, so every session minute is billed
to the visitor's own xAI account at xAI's published voice price. xAI bills
`x_search` and `web_search` calls to the same key, on its own pricing page.

## Walk it

**Walk** (beside Share world) hands the avatar to the visitor
([stage-walker.js](../packages/agent-3d/src/world/stage-walker.js), through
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
  over the same boxes ([walk-nav.js](../packages/agent-3d/src/world/walk-nav.js)): A*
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

**Share world** packs the scene into the link's fragment (`#w=...`): catalog objects by catalog id,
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
visitor's microphone, into a WebM that downloads when it ends.

## Without a key or signed out

`GET /api/voice/grok/session` says whether voice is
configured for this visitor. A signed-in visitor who saved their own xAI key
builds on that key. A signed-in visitor without one gets a paste-your-key
form right on the page:
the value is checked for the shape of an xAI key in the browser and again on
the server, saved to the account, cleared from the input as soon as the save
returns, and then the status is read again so Start talking is ready with no
reload. A signed-out visitor is asked to sign in and comes straight back to
the form. If xAI refuses the saved key when a session starts, the broker
answers `503 grok_voice_key_rejected` with `key_source: "own"` and a sentence
that names the visitor's key, and the page shows the form again with xAI's
reason. If the status cannot be read at all, the page says the service is
unreachable.
A broker `503` during connect switches the page to that state with no reload.
A shared world link still opens in every state.

## What xAI's docs say

Reference: [xAI speech-to-speech docs](https://docs.x.ai/developers/model-capabilities/audio/speech-to-speech).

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
  message tells Grok a model finished; `force_message`
  (`role: "assistant"`, `content: [{ type: "output_text" }]`, no
  `response.create`) speaks the fixed goodbye line verbatim.
