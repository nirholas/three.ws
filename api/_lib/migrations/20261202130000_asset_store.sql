-- Migration: team asset store (api/_lib/asset-store/, docs/asset-store.md).
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261202130000_asset_store.sql
-- Idempotent.
--
-- A workspace is a team library. Its assets have immutable versions; a scene
-- refers to an asset by id plus a version policy (pinned or latest) and picks up
-- a new version when the policy says so, the way a USD reference resolves.
--
--   workspaces / workspace_members   who is in the team and what they may do
--   workspace_invites                capability links (only the sha256 is stored)
--   workspace_assets                 the library entry: class, tags, license, search text
--   workspace_asset_versions         one immutable row per published version
--   workspace_asset_refs             where an asset is used, so an update can find every scene

create table if not exists workspaces (
	id          uuid primary key default gen_random_uuid(),
	name        text not null check (char_length(name) between 1 and 80),
	owner_id    uuid not null references users(id) on delete cascade,
	created_at  timestamptz not null default now(),
	updated_at  timestamptz not null default now()
);
create index if not exists workspaces_owner_idx on workspaces (owner_id);

create table if not exists workspace_members (
	workspace_id  uuid not null references workspaces(id) on delete cascade,
	user_id       uuid not null references users(id) on delete cascade,
	role          text not null check (role in ('owner', 'editor', 'viewer')),
	added_by      uuid references users(id) on delete set null,
	created_at    timestamptz not null default now(),
	primary key (workspace_id, user_id)
);
create index if not exists workspace_members_user_idx on workspace_members (user_id);
-- Exactly one owner per workspace, enforced by the schema.
create unique index if not exists workspace_members_one_owner on workspace_members (workspace_id) where role = 'owner';

create table if not exists workspace_invites (
	token_hash    text primary key,
	workspace_id  uuid not null references workspaces(id) on delete cascade,
	role          text not null check (role in ('editor', 'viewer')),
	created_by    uuid references users(id) on delete set null,
	created_at    timestamptz not null default now(),
	expires_at    timestamptz not null default (now() + interval '14 days'),
	revoked_at    timestamptz
);
create index if not exists workspace_invites_ws_idx on workspace_invites (workspace_id);

create table if not exists workspace_assets (
	id              uuid primary key default gen_random_uuid(),
	workspace_id    uuid not null references workspaces(id) on delete cascade,
	name            text not null check (char_length(name) between 1 and 120),
	description     text not null default '',
	class           text not null default 'prop',
	tags            text[] not null default '{}',
	license         text not null default 'proprietary',
	attribution     text not null default '',
	latest_version  integer not null default 0,
	embedding       jsonb,
	embedder        text,
	embedded_text   text,
	archived_at     timestamptz,
	created_by      uuid references users(id) on delete set null,
	created_at      timestamptz not null default now(),
	updated_at      timestamptz not null default now()
);
create index if not exists workspace_assets_ws_idx on workspace_assets (workspace_id, updated_at desc);
create index if not exists workspace_assets_class_idx on workspace_assets (workspace_id, class);

create table if not exists workspace_asset_versions (
	asset_id       uuid not null references workspace_assets(id) on delete cascade,
	version        integer not null check (version >= 1),
	label          text not null default '',
	note           text not null default '',
	glb_url        text not null,
	storage_key    text,
	sha256         text not null,
	size_bytes     bigint not null,
	thumbnail_url  text,
	polycount      integer not null default 0,
	bbox           jsonb,
	license        text not null,
	attribution    text not null default '',
	lineage        jsonb not null default '{}'::jsonb,
	created_by     uuid references users(id) on delete set null,
	created_at     timestamptz not null default now(),
	primary key (asset_id, version)
);

-- A published version never changes. Deleting a whole asset (cascade) is allowed;
-- editing a published row is not, so a pinned reference can never drift.
create or replace function workspace_asset_versions_immutable() returns trigger as $$
begin
	raise exception 'workspace_asset_versions rows are immutable (asset %, version %)', old.asset_id, old.version;
end;
$$ language plpgsql;

drop trigger if exists workspace_asset_versions_no_update on workspace_asset_versions;
create trigger workspace_asset_versions_no_update
	before update on workspace_asset_versions
	for each row execute function workspace_asset_versions_immutable();

create table if not exists workspace_asset_refs (
	id               uuid primary key default gen_random_uuid(),
	workspace_id     uuid not null references workspaces(id) on delete cascade,
	asset_id         uuid not null references workspace_assets(id) on delete cascade,
	surface          text not null check (surface in ('scene-studio', 'twin', 'synthetic-data', 'product-shots', 'external')),
	scene_key        text not null,
	scene_label      text not null default '',
	object_key       text not null,
	policy           text not null check (policy in ('pinned', 'latest')),
	pinned_version   integer check (pinned_version >= 1),
	applied_version  integer not null check (applied_version >= 1),
	registered_by    uuid references users(id) on delete set null,
	updated_at       timestamptz not null default now(),
	check (policy = 'latest' or pinned_version is not null),
	unique (surface, scene_key, object_key)
);
create index if not exists workspace_asset_refs_asset_idx on workspace_asset_refs (asset_id);
create index if not exists workspace_asset_refs_ws_idx on workspace_asset_refs (workspace_id);
