# Scene Studio co-editing

Real-time co-editing for [Scene Studio](./scene-studio.md): several people edit one scene at once, see each other's selections and pointers, pin comments to objects, undo only their own work, and the Scene Agent shows up as a named collaborator.

Start it from the **Collab** tab at [/scene](https://three.ws/scene): sign in, press **Start co-editing**, then copy an editor or viewer link. A link looks like `/scene?room=<id>&k=<invite token>`. The room owner (the account that started it) needs no token.

## What you get

- **One shared scene.** Adds, removes, moves, renames, material, geometry, light and background changes reach everyone almost at once.
- **Presence.** Avatars and names in the bar over the viewport, a selection outline in each person's color on whatever they have selected, and a live pointer label that follows the surface they point at and tracks your camera.
- **Pinned comments.** Press **Add comment**, click a mesh, write. Threads support replies, `@name` mentions (the mentioned person gets a toast), resolve and reopen. A pin is stored in the object's local space, so it follows the object when it moves.
- **Per-person undo.** Undo and redo (Edit menu, Ctrl+Z) step back your own edits only. A collaborator's work is never undone by your Ctrl+Z.
- **The agent as a collaborator.** While the Agent tab runs a prompt, the Scene Agent appears in the people list with what it is doing, its edits are attributed to it in the activity feed, and its screenshotted versions land in a version history shared by the whole room.
- **Invite links with roles.** Editor links edit. Viewer links watch and read comments; the server drops a viewer's document writes whatever the client sends. The owner can revoke every link of a room at once.
- **Offline merge.** Edits made while disconnected merge on reconnect (CRDT), nothing is overwritten.

## Not shared, on purpose

- **Scripts.** An object's attached script is not synced. A script runs as the viewer of the page, so a peer must never be able to push one into your editor.
- **Environment texture and the editor camera.** Local to each person.
- **Selection.** Carried by presence, not by the document.

## Access and saving

- The room owner is recognized by their signed-in session. Everyone else needs a live invite link, which carries a role of viewer or editor.
- A viewer's client may ask for the current scene, but the server discards every write it sends.
- Edits are saved as you work, so a room is still there when everyone has left and somebody opens the link again.

## Limits

- 64 MB for a single change.
- Revoking a room's links closes the live connections they let in, within 15 seconds.
- Large pasted textures are inlined in the materials map, which makes a scene heavy to sync. Prefer URL-backed textures for big images.
- Comment pins need a mesh to anchor to; empty space cannot be pinned.
