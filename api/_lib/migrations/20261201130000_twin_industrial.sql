-- Migration: live industrial twin (docs/industrial-twin.md).
-- Apply: node scripts/apply-migrations.mjs --apply --file 20261201130000_twin_industrial.sql
-- Idempotent.
--
-- A twin connection is one plant source (an MQTT broker, an OPC UA server or a
-- Home Assistant house) bound to one 3D scene. `config` holds everything that
-- is not a secret; `secret_enc` holds the password, client key or token through
-- api/_lib/secret-box.js and is never returned by any read in
-- api/_lib/twin/store.js. `bindings` is the validated list from
-- src/twin/bindings.js (mesh node name to tag, with how the value shows).
--
-- twin_samples is downsampled at write time: one row per tag per minute with
-- count, min, max, sum and the last value, so a month of one tag is ~43k rows
-- and a sparkline never scans raw telemetry.

create table if not exists twin_connections (
	id            uuid primary key default gen_random_uuid(),
	user_id       uuid not null references users(id) on delete cascade,
	label         text not null,
	kind          text not null check (kind in ('mqtt', 'opcua', 'homeassistant')),
	config        jsonb not null default '{}'::jsonb,
	secret_enc    text,
	secret_fingerprint text,
	bindings      jsonb not null default '[]'::jsonb,
	scene         jsonb not null default '{}'::jsonb,
	asset_model   jsonb,
	status        text not null default 'pending' check (status in ('pending', 'connected', 'unreachable', 'auth_failed', 'revoked')),
	status_detail text,
	last_ok_at    timestamptz,
	created_at    timestamptz not null default now(),
	updated_at    timestamptz not null default now(),
	revoked_at    timestamptz
);
create index if not exists twin_connections_user_idx on twin_connections (user_id, created_at desc) where revoked_at is null;

create table if not exists twin_samples (
	twin_id    uuid not null references twin_connections(id) on delete cascade,
	tag        text not null,
	bucket     timestamptz not null,
	n          integer not null,
	min_value  double precision not null,
	max_value  double precision not null,
	sum_value  double precision not null,
	last_value double precision not null,
	last_at    timestamptz not null,
	primary key (twin_id, tag, bucket)
);
create index if not exists twin_samples_recent_idx on twin_samples (twin_id, bucket desc);

create table if not exists twin_write_log (
	id          uuid primary key default gen_random_uuid(),
	twin_id     uuid not null references twin_connections(id) on delete cascade,
	user_id     uuid not null references users(id) on delete cascade,
	approval_id uuid,
	tag         text not null,
	value       jsonb,
	outcome     text not null check (outcome in ('written', 'failed')),
	detail      text,
	created_at  timestamptz not null default now()
);
create index if not exists twin_write_log_twin_idx on twin_write_log (twin_id, created_at desc);
