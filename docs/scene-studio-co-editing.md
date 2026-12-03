# Scene Studio co-editing

Real-time co-editing for [Scene Studio](./scene-studio.md): several people edit one scene at once, see each other's selections and pointers, pin comments to objects, undo only their own work, and the Scene Agent shows up as a named collaborator.

Start it from the **Collab** tab at [/scene](https://three.ws/scene): sign in, press **Start co-editing**, then copy an editor or viewer link. A link looks like `/scene?room=<id>&k=<invite token>`. The room owner (the account that started it) needs no token.

## What you get

- **One shared scene.** Adds, removes, moves, renames, material, geometry, light and background changes reach everyone within about 150 ms on a normal connection (measured by the Playwright spec, under 200 ms in both directions).
- **Presence.** Avatars and names in the bar over the viewport, a selection outline in each person's color on whatever they have selected, and a live pointer label that follows the surface they point at and tracks your camera.
- **Pinned comments.** Press **Add comment**, click a mesh, write. Threads support replies, `@name` mentions (the mentioned person gets a toast), resolve and reopen. A pin is stored in the object's local space, so it follows the object when it moves.
- **Per-person undo.** Undo and redo (Edit menu, Ctrl+Z) step back your own edits only, through `Y.UndoManager` with your client as the tracked origin. A collaborator's work is never undone by your Ctrl+Z.
- **The agent as a collaborator.** While the Agent tab runs a prompt, the Scene Agent appears in the people list with what it is doing, its edits are attributed to it in the activity feed, and its screenshotted versions land in a version history shared by the whole room.
- **Invite links with roles.** Editor links edit. Viewer links watch and read comments; the server drops a viewer's document writes whatever the client sends. The owner can revoke every link of a room at once.
- **Offline merge.** Edits made while disconnected merge on reconnect (CRDT), nothing is overwritten.

## Not shared, on purpose

- **Scripts.** An object's attached script is not synced. A script runs as the viewer of the page, so a peer must never be able to push one into your editor.
- **Environment texture and the editor camera.** Local to each person.
- **Selection.** Carried by presence, not by the document.

## Architecture

```
src/scene-studio/collab/
  doc-schema.js   the one definition of the shared document layout (below)
  scene-sync.js   editor signals <-> Yjs document (the sibling-module pattern)
  presence.js     y-protocols awareness: names, selection outlines, 3D pointers
  comments.js     pinned threads on the `comments` map
  undo.js         Y.UndoManager wired into editor.undo / editor.redo
  collab.js       the session: join, Collab tab and bar, share links, agent bridge
  collab.css
api/_lib/scene-collab-server.js   websocket server (y-websocket wire protocol)
api/_lib/scene-collab-store.js    rooms, invite links, update log, snapshots
api/scene/rooms.js                REST: create a room, mint or revoke links, check a role
api/_lib/migrations/20261201120000_scene_rooms.sql
```

`vendor/**` is untouched. Local edits reach the document by listening to the editor's own signals (`objectAdded`, `objectChanged`, `objectRemoved`, `sceneGraphChanged`, `materialChanged`, `geometryChanged`, `sceneBackgroundChanged`, `sceneFogChanged`). Remote edits are applied with `editor.addObject` and `editor.removeObject` plus direct property writes, bypassing `editor.execute`, so a collaborator's change never lands on your undo stack. A flag around the remote application stops it echoing back.

### Transport

`GET /api/scene/collab/<room>[?k=<token>]` upgrades to a websocket speaking the standard y-websocket protocol (sync step 1/2, updates, awareness), so the stock `y-websocket` client works. The handler runs on the same Node HTTP server as everything else (`server/index.mjs` calls `attachSceneCollab`).

- **Access.** Room owner by session cookie, anyone else by a live invite token (stored as a sha256 hash, with a role of `viewer` or `editor`). The `Origin` header must match the host (extra hosts via `SCENE_COLLAB_ORIGINS`).
- **Viewers** may send sync step 1 (a state request) but every write message is discarded server-side.
- **Persistence.** Updates are batched every 250 ms into `scene_room_updates`. After 200 rows the log is compacted into a snapshot on `scene_rooms`. Rooms are held for 15 s after the last client leaves, and SIGTERM flushes every open room.
- **Multiple Cloud Run instances.** Each instance polls the log every second for rows written by other instances and applies them, so two instances serving one room converge within about a second.

### The shared document (the schema other modules build on)

Defined in `src/scene-studio/collab/doc-schema.js` (`SCHEMA_VERSION = 1`, accessor `docMaps(doc)`). After joining, the live `Y.Doc` is `editor.collab.doc`.

- `meta` `Y.Map`: `schema`, `seeded`, `title`.
- `objects` `Y.Map`: object uuid to a `Y.Map` with `kind` (`node` or `tree`), `parent` (uuid or `root`), `order`, `data` (JSON string), `pos`, `rot`, `scl` (arrays), `by` (last editor's name). A `tree` entry holds a whole top-level subtree (anything skinned or animated, so bones and clips keep their references). Transforms are separate keys so concurrent moves and renames both survive.
- `geometries` `Y.Map`: geometry uuid to `BufferGeometry.toJSON()` string.
- `materials` `Y.Map`: material uuid to `Material.toJSON()` string (textures inline).
- `scene` `Y.Map`: `background`, `fog` (JSON strings).
- `comments` `Y.Map`: id to `Y.Map` with `object` (uuid), `local` (pin point in object space), `author`, `color`, `body`, `at`, `mentions`, `resolved`, `replies` (`Y.Array`).
- `versions` `Y.Array`: shared agent version history (`id`, `label`, `at`, `by`, `kind`, `snapshot`, `screenshot`), capped at 20.
- `agents` `Y.Map`: name to `{name, color, activeUntil, action, runBy}`.
- `activity` `Y.Array`: `{by, kind, label, at}`, capped at 100.

Awareness (not stored): `{ user: {name, color, role}, selection: [uuid], cursor: [x, y, z] | null }`.

An asset store (a team library of reusable parts) can add its own top-level keys to the same document without touching these.

## Running and testing it locally

```bash
node scripts/scene-collab-dev-server.mjs --port 3377     # real handlers, in-process Postgres, prints session cookies
DEV_API_PROXY=http://127.0.0.1:3377 npm run dev          # vite proxies /api and the websocket there
npx playwright test --config=playwright.scene-collab.config.js   # two browser contexts, one room
npx vitest run tests/scene-collab.test.js                # server: roles, viewer drop, persistence, cross-instance, revoke
```

The dev server never touches the production database. The migration is applied to the in-process copy by the same schema loader the other isolated checks use; apply it to production with the normal migration step.

## Limits

- 64 MB per websocket message.
- One awareness client (cursor, name, selection) per connection, with a state of at most 16 KB. A connection cannot announce or erase another participant's presence.
- Revoking a room's links closes the live connections they let in: at once on the instance that served the revoke, and within 15 seconds on any other instance.
- Large pasted textures are inlined in the materials map, which makes a scene heavy to sync. Prefer URL-backed textures for big images.
- Comment pins need a mesh to anchor to; empty space cannot be pinned.
