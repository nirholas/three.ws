# Team asset store

A workspace is a shared 3D library for a team. Assets have immutable versions. A scene refers to an asset by id plus a version policy and is offered the new version when the asset changes, the way a USD reference resolves. Page: `/workspace`. Scene Studio tab: Assets. REST: `/api/workspaces/*`. MCP: `list_workspaces`, `search_workspace_assets`, `get_workspace_asset`.

## Roles

- **owner**: exactly one per workspace (a partial unique index enforces it). Renames, manages members and invite links.
- **editor**: adds assets, publishes versions, edits metadata, archives, registers scene references, exports USD.
- **viewer**: searches, reads, downloads and resolves references.

A non-member gets 404 for everything in a workspace, so ids do not leak. Invite links carry a random token. Only its sha256 is stored, links expire after 14 days and can be revoked.

## Versions

Each publish writes one row to `workspace_asset_versions`: label, note, license, attribution, GLB link and sha256, size, polycount, bounding box, thumbnail and lineage (forge prompt, scan source, source link, catalog id, remix parent, previous version). A database trigger rejects any UPDATE on a version row, so a pinned reference can never drift. Publishing the exact bytes of the newest version is refused (409 `unchanged`). The server reads the GLB itself and records the facts, so a caller never supplies them.

Where object storage is configured, bytes are stored under a content-addressed key. Without it (a local run) a version keeps the public link it was read from plus the hash, and browser uploads answer 503 `storage_unavailable`.

## Reference policies

A reference is `{ asset_id, policy, pinned_version, applied_version }`.

- `latest`: follows the asset. If a newer version exists the state is `update_available` and the scene offers it.
- `pinned`: stays on `pinned_version`. A newer version is only informational (`newer_exists`). If the scene shows a different version than the pin the state is `repin_needed`.
- `missing`: the asset or workspace is gone, with a `reason`.

Resolution is pure code in `api/_lib/asset-store/policy.js` (`targetVersion`, `applyUpdate`, `setPolicy`) and is shared by the server and the editor. Nothing updates by itself: the editor offers, the person applies.

## Scene Studio

Placing an asset stores `object.userData.asset = { workspace_id, asset_id, name, policy, pinned_version, applied_version }`. It travels through the saved scene and the shared Yjs document. The Assets tab lists what each scene object follows, shows "N models have a version waiting" with Update all, and swaps a model in place keeping its uuid, name and transform as one undoable edit (Edit, Undo steps back). The scene registers its references with `POST /:id/references/sync` (surface `scene-studio`, scene key `room:<id>` when co-editing) so `GET /:id/assets/:assetId/references` lists every scene that uses an asset. The tab re-checks on scene change, on tab focus and every 45 seconds. The replace command is not persisted into the editor's optional saved history.

## Search

`GET /:id/assets?q=&class=&license=&min_polycount=&max_polycount=&tag=&limit=&cursor=`. Text search always works. When an embedding backend answers, results are re-ranked by meaning and the response says `mode: "hybrid"`; otherwise `mode: "text"`; with no query `mode: "browse"`. Filters apply to the newest version.

## REST

Every response is `{ data, meta }`. Errors use the v1 error shape.

- `GET /api/workspaces`, `POST /api/workspaces`
- `GET|PATCH /:id`, `GET /:id/members`, `PATCH|DELETE /:id/members/:userId`
- `POST|DELETE /:id/invites`, `GET /invites/:token`, `POST /invites/:token/accept`
- `GET|POST /:id/assets`, `GET|PATCH /:id/assets/:assetId`, `POST /:id/assets/:assetId/versions`
- `GET /:id/assets/:assetId/references`, `POST /:id/references/sync`, `POST /references/resolve`
- `POST /:id/uploads` (presigned GLB upload), `POST /:id/export/usd` (zip plus an `x-usd-report` header)

Publishing is limited to 60 per hour and exports to 20 per hour per user.

## OpenUSD export

`POST /:id/export/usd` takes instances `{ asset_id, name, policy, pinned_version, applied_version, matrix }` and returns a zip: a `scene.usda` that references one payload per distinct asset version (`assets/<asset>_v<n>.usda`, carrying the geometry, materials and UVs from the GLB) with each instance's transform. Several instances of one asset share one payload. `scripts/asset-usd-check.py` validates a package with `usd-core` (composition, resolved references, stage metrics) and exits non-zero on any error. It also compares what each instance really composes to: one asset version must give one geometry, and two different assets must not give identical geometry (that is a wrapper that loaded the wrong file).

## Data

Migration `api/_lib/migrations/20261202130000_asset_store.sql` creates `workspaces`, `workspace_members`, `workspace_invites`, `workspace_assets`, `workspace_asset_versions` and `workspace_asset_refs`. Apply with `npm run db:status` first, then `node scripts/apply-migrations.mjs --apply --file 20261202130000_asset_store.sql`.

## Tests

- `tests/asset-store-policy.test.js`: version policy resolution.
- `tests/asset-store.test.js`: routes, roles, immutability, search, export.
- `tests/e2e/asset-store.spec.js`: browser proof, run with `npx playwright test --config=playwright.asset-store.config.js` (starts `scripts/asset-store-dev-server.mjs`, the real handlers on an in-process Postgres).
