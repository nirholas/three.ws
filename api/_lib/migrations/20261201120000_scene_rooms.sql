-- Migration: Scene Studio co-editing rooms (src/scene-studio/collab/, docs/scene-studio-co-editing.md).
-- Apply: node scripts/apply-migrations.mjs --apply --file 20261201120000_scene_rooms.sql
-- Idempotent.
--
-- A room is one shared Yjs scene document. The websocket server
-- (api/_lib/scene-collab-server.js) keeps it in memory while anyone is
-- connected and persists it here: `snapshot` is the merged document as of
-- `snapshot_update_id`, `scene_room_updates` is the append-only log of Yjs
-- updates after that point. Instances of the API read each other's rows from
-- the log, which is how two Cloud Run instances converge on one document.
-- Binary Yjs state is stored as base64 text (portable across the Neon HTTP driver and PGlite).
-- A link is a capability: only the sha256 of its token is stored.

create table if not exists scene_rooms (
	id                  text primary key,
	owner_id            uuid not null references users(id) on delete cascade,
	title               text not null default 'Untitled scene',
	snapshot            text,
	snapshot_update_id  bigint not null default 0,
	created_at          timestamptz not null default now(),
	updated_at          timestamptz not null default now()
);
create index if not exists scene_rooms_owner_idx on scene_rooms (owner_id, updated_at desc);

create table if not exists scene_room_links (
	token_hash  text primary key,
	room_id     text not null references scene_rooms(id) on delete cascade,
	role        text not null check (role in ('viewer', 'editor')),
	created_by  uuid references users(id) on delete set null,
	created_at  timestamptz not null default now(),
	revoked_at  timestamptz
);
create index if not exists scene_room_links_room_idx on scene_room_links (room_id);

create table if not exists scene_room_updates (
	id          bigserial primary key,
	room_id     text not null references scene_rooms(id) on delete cascade,
	update      text not null,
	instance    text not null,
	created_at  timestamptz not null default now()
);
create index if not exists scene_room_updates_room_idx on scene_room_updates (room_id, id);
