# Navmesh and walk_to: avatars walk around obstacles

Avatars on three.ws can walk to a goal along a path that goes around walls,
props and pillars instead of pushing straight at the point. One navmesh baker
and one path follower serve four ways of asking:

- **Click** the floor in Scene Studio's Play mode, or tap the map on `/walk`.
- **An agent** in Scene Studio's Agent tab calls `walk_to`.
- **An MCP client** calls `walk_session_open`, `walk_to` and `walk_state` on
  the main `/api/mcp` server.
- **Your voice**: say "walk to the old shade tree" to Grok on `/walk`.

## Baking

`src/shared/navmesh/` bakes with Recast/Detour
([`@recast-navigation/core`](https://github.com/isaac-mason/recast-navigation-js)
and `/generators` 0.44, MIT, WebAssembly). The library is lazy-imported, so a
page that never bakes or walks never downloads it.

```js
import { bakeNavmesh, findPath, closestPoint, walkTo } from '/src/shared/navmesh/index.js';

const { navmesh, debugGeometry, bytes, stats } = await bakeNavmesh(scene, {
	agentRadius: 0.3, // m kept clear of walls
	agentHeight: 1.7, // m of headroom needed
	maxClimb: 0.35, // tallest step, m
	maxSlope: 45, // steepest walkable slope, degrees
	cellSize: 0.1, // bake resolution, m (smaller is finer and slower)
});
```

| Parameter | Default | Range | Effect |
|---|---|---|---|
| `agentRadius` | 0.3 m | 0.05 to 3 | Clearance from walls; corridors narrower than twice this close |
| `agentHeight` | 1.7 m | 0.2 to 6 | Low ceilings below this are not walkable |
| `maxClimb` | 0.35 m | 0 to 3 | Steps up to this height are walkable |
| `maxSlope` | 45° | 0 to 85 | Steeper surfaces are walls |
| `cellSize` | 0.1 m | 0.02 to 2 | Voxel size; cost grows with (area / cellSize²) |

What goes into a bake: every visible static mesh. Flat enough surfaces become
floor, steep ones walls. Objects marked `blocked`, and dynamic or kinematic
physics bodies, become solid blocks at least 1.5 times the agent height, so a
flat rug marked `blocked` is walked around. Avatars never go in: skinned
models (every part of the model, including a hat on a bone), and anything
with an `agent` or `character` component.

Bakes estimated over 50 ms run in a Web Worker (`bake.worker.js`); smaller
ones run inline. `stats` reports `ms` (the Recast bake), `totalMs` (including
geometry collection and the worker hop), `navTriangles`, `bytes`, `cells`,
`walkableMeshes`, `obstacles` and `worker`.

Measured on Node 24 with warm WASM:

| Scene | Cells | Bake |
|---|---|---|
| 20 m floor with one wall (the unit test scene) | 40,000 | about 120 ms |
| Flat 23 m disc, `cellSize` 0.1 | 52,900 | about 230 ms |
| `/walk` gallery world (walls and pedestals), in the page's worker | 66,010 | 345 to 630 ms |
| Rolling `/walk` terrain, `cellSize` 0.1 | 52,900 | 1.6 to 3.6 s |

Cost follows cell count and terrain relief, not triangle count.

`bytes` is Detour's own navmesh export. `loadNavmesh(bytes)` (or
`loadNavmeshJSON(navmesh.toJSON())`, which is `{ v: 1, bytes: base64, params,
stats }`) restores it without baking again, which is how a saved scene keeps
its navmesh.

Errors are `NavmeshBakeError` with a `code`: `empty_scene` (no meshes),
`no_walkable_area` (nothing flat enough or wide enough), `bake_failed`.

## Querying

```js
const path = findPath(navmesh, from, to); // [{ x, y, z }, ...] or { unreachable: true, nearest, reason }
const onMesh = closestPoint(navmesh, point, { maxSnap: 1 });
```

`findPath` snaps the start up to 2 m and the goal up to `maxSnap` (1 m by
default) onto the navmesh. When there is no way through it returns
`{ unreachable: true, nearest, reason }`, where `reason` is
`start_off_navmesh`, `goal_off_navmesh` or `blocked` (Detour found only a
partial path), and `nearest` is the closest point you can reach.

## walkTo

```js
const result = await walkTo(avatar, target, { navmesh, speed: 1.4, onStep, signal });
// { status: 'arrived', distance_m, path_m, ms }
```

The avatar follows the path with look-ahead steering, eases into the goal and
turns to its heading. With `character` (a `PhysicsWorld` character
controller) it moves through the controller, so collisions stay real. With a
`stateMachine` (or `avatar.userData.stateMachine`) it fires `walk` when it
starts and `walk-end` when it stops. It rejects a `WalkError` with `code`
`unreachable` (plus `nearest` and `reason`), `cancelled` (the signal
aborted), `stuck` (no progress for 2 s: something is in the way that was not
there at bake time) or `no_navmesh`.

## The navigable component

Scene objects carry their navigation setting as plain JSON in
`userData.components.navigable` (the shared scene-component registry in
`src/shared/scene-components/`):

| `mode` | Meaning |
|---|---|
| (absent) | Automatic: floor where flat, wall where steep |
| `walkable` | Always floor, even under a parent set otherwise |
| `blocked` | A solid obstacle, however flat |
| `ignore` | Not part of the navmesh at all |

Scene Forge's `navigable: true | 'walkable' | 'blocked'` trait means the same
thing (`true` is `walkable`). At runtime the component starts one shared
`NavigationService` (`runtime.services.get('navigation')`), which loads the
navmesh saved in `scene.userData.navmesh` or bakes on start, and walks avatars
from the runtime's update loop. When a world uses the `/play` crowd's
`NavGraph` (`src/game/npc/nav-graph.js`), `attachToNavGraph(navGraph,
navmesh)` registers the bake so its `findPath()` upgrades in place.

## Scene Studio

The **Navigation** tab in [Scene Studio](./scene-studio.md):

- **Bake navmesh** with the five parameters above. The bake is saved with the
  scene (`scene.userData.navmesh`), so autosave, the project file and Play
  carry it, and Edit > Undo removes it.
- **Show navmesh** draws the walkable surface over the scene as an editor
  helper (never saved).
- **Stats**: walkable triangles, size, bake time, static meshes and obstacles.
  A note appears when the scenery changed since the bake; moving an avatar or
  a light does not count.
- **Selected object**: Automatic, Walkable floor, Obstacle or Leave out.

In **Play**, clicking the floor walks the scene's avatar there: the first
object with an `agent` component, else the first skinned model. A hint in the
corner says what is happening ("Walking…", "Arrived: 9.6 m in 6.9 s", or why
it cannot). If the model has clips named like `Idle` and `Walk`, they
crossfade as it starts and stops. The player runs the shared scene-component
runtime through the `runtimeFactory` option the vendored `APP.Player` takes
(see `src/scene-studio/vendor/README.md`); the publish zip runs without it.

The **Agent** tab gains two tools:

- `bake_navmesh({ agent_radius?, agent_height?, max_climb?, max_slope?, cell_size? })`
- `walk_to({ object?, target?, x?, y?, z? })`: `object` is the walker's name or
  uuid (default: the scene avatar), `target` the object to walk up to, or give
  a point. The walk plays out in the viewport and lands as one undoable edit.
  A scene with no navmesh is baked first.

## /walk

Every `/walk` environment is baked once, in a worker, when it loads, and cached
by environment name: the terrain as a 0.5 m grid plus every collider from
`public/environments/index.json` (`WALK_BAKE_PARAMS` in `src/walk-navmesh.js`:
radius 0.35 m, cell 0.1 m). A minimap tap, a remote-control `move` and a
voice `walk_to` all plan on it and feed the path's corners to the normal
waypoint locomotion, so the avatar walks, faces and animates exactly as
before, just around things. Until the bake is ready (or if it fails) moves go
in a straight line as they always did. Steering the avatar yourself (keys or
stick) cancels the walk.

Named places are the environment's landmarks (`dialogue.json`), the NPCs by
name, and, in a world with no landmarks, compass points ("5 metres north").

## Remote control and MCP

The control API (`api/walk/control/[action].js`) takes a place as well as a
point and reports how the walk went:

```bash
# Owner auth (session cookie, or a Bearer API key / OAuth token)
curl -s -X POST https://three.ws/api/walk/control/session -H "authorization: Bearer $THREEWS_KEY" \
  -H 'content-type: application/json' -d '{"env":"gallery"}'
# -> { sessionId, controlToken, controlUrl: "/temporary?control=...&ck=...", expiresAt }

curl -s -X POST https://three.ws/api/walk/control/move -H "authorization: Bearer $CONTROL_TOKEN" \
  -H 'content-type: application/json' -d '{"sessionId":"...","place":"the north exhibit"}'

curl -s "https://three.ws/api/walk/control/state?sessionId=..." -H "authorization: Bearer $CONTROL_TOKEN"
# -> { ..., navigation: { status: "walking" | "arrived" | "unreachable" | "cancelled" | "stuck", place, reason, target, seq } }
```

The page opened at `controlUrl` drains the queue every second and sends its
navigation status back on the next poll, so `state` is at most a second
behind. The avatar moves only while that page is open; `connected` in `state`
says whether it is.

The main MCP server (`https://three.ws/api/mcp`, scopes `avatars:write` and
`avatars:read`) wraps the same queue:

| Tool | Arguments | Returns |
|---|---|---|
| `walk_session_open` | `avatar_id?`, `env?`, `label?` | `control_url` to open in a browser, `session_id`, `expires_at` |
| `walk_to` | `session_id`, `place` or `x` and `z`, `speed?` | `queued`, `page_connected` |
| `walk_state` | `session_id` | Position, `navigation.status`, `connected` |

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"walk_to","arguments":{"session_id":"8c1e...","place":"the old shade tree"}}}
```

`walk_to` returns as soon as the command is queued; poll `walk_state` for
`arrived` or `unreachable`.

## Voice: "walk to the old shade tree"

`/walk` has a **Talk** button. It opens a Grok Voice realtime session
(`GrokRealtime`, the same client as [/voice/grok](./voice-grok.md)) with three
function tools that run in your browser (`src/voice/walk-tools.js`):

| Tool | Does | Answers |
|---|---|---|
| `walk_to({ place?, x?, z? })` | Plans and starts the walk | At once: `{ status: 'walking', place, distance_m, eta_s }`, or `unknown_place` with the known places, or `unreachable` |
| `list_places()` | Landmarks and people in this world, with distances | `{ world, places: [...] }` |
| `stop_walking()` | Stops where the avatar stands | `{ status: 'stopped' }` |

Grok keeps talking while the avatar walks. It is never told the avatar
arrived until the walk really resolved: the page then adds a system note
("arrived at the old shade tree", "stopped: something is in the way") and asks
for a reply. **Type instead** sends the same text as a typed user turn, for
when you cannot or would rather not speak.

Talk goes through the same session broker as `/voice/grok`
(`api/voice/grok/session.js`), which runs a signed-in visitor's session on
their own saved xAI key (Provider keys in account settings). Without one it
answers `503 grok_voice_not_configured`, and the Talk panel says how to add a
key and points to the minimap and the control API. Nothing pretends to listen.

### Prove it live without a key

```bash
node -e "import('./api/_lib/grok-voice.js').then((m) => m.mintClientSecret({ apiKey: 'xai-dummy-no-key' })).catch((e) => console.log(e.status, e.code, e.message))"
# 503 grok_voice_key_rejected xAI rejected the server key (400): Incorrect API key provided. ...

curl -s -w ' HTTP %{http_code}\n' -X POST https://api.x.ai/v1/realtime/client_secrets \
  -H 'content-type: application/json' -d '{"expires_after":{"seconds":300}}'
# {"code":"The request does not have valid authentication credentials","error":"No credentials presented. ..."} HTTP 401
```

Both answers were recorded on 2026-12-19: the broker's real client reached
xAI with the documented request, and xAI refused the dummy key (400) and the
missing key (401). The tool round trip (`response.function_call_arguments.done`
answered by `function_call_output` and `response.create`, a duplicate
`call_id`, bad JSON in `arguments`, a barge-in during a tool) is driven with
the documented event shapes in `tests/grok-voice-walk-tools.test.js`, using
`tests/fixtures/grok-world/xai-realtime-function-events.json`.

## Tests

```bash
npx vitest run tests/navmesh.test.js tests/navmesh-walk.test.js tests/scene-components.test.js \
  tests/scene-studio-navigation.test.js tests/walk-control-nav.test.js tests/grok-voice-walk-tools.test.js
```

- `navmesh.test.js`: a path around a wall (sampled every 5 cm, never inside
  it, clearance kept), a sealed room is `unreachable` with `nearest`, bytes
  round trip, `blocked` / `ignore` / avatar handling, `walkTo` events,
  cancel, stuck, NavGraph upgrade, the component on the runtime.
- `navmesh-walk.test.js`: the real `/walk` environments bake and route around
  their colliders; places, compass fallback, the navigator's states.
- `scene-studio-navigation.test.js`: the Agent tools on a real vendored
  `Editor`, undo, the stale note, Play click-to-walk, the clip crossfade.
- `walk-control-nav.test.js`: place moves, `nav_state` round trip, the MCP
  tools' annotations, scopes and results.

## Related

- [Scene Studio](./scene-studio.md)
- [Grok Voice realtime](./voice-grok.md)
- [MCP](./mcp.md)
