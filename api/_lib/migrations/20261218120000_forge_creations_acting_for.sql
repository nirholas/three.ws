-- Migration: remember which X user a service account made a creation for.
-- Apply: node scripts/apply-migrations.mjs --apply --file 20261218120000_forge_creations_acting_for.sql
-- Idempotent. Additive: one nullable column and one partial index.
--
-- The "Forge in X Chat" bot holds one three.ws API key, owned by a service
-- account listed in FORGE_SERVICE_ACCOUNT_IDS, and makes models for many X
-- users with it. It names the person on each request
-- (x-three-acting-for: x:<numeric X user id>, api/_lib/acting-for.js) and the
-- subject is stored here. The row stays owned by the service account until the
-- X user signs in with the same X account and claims it (POST
-- /api/forge/claim-x), which moves it to them and sets this back to NULL.
-- NULL for every creation made any other way.

alter table forge_creations
	add column if not exists acting_for text;

-- The bot's listing (acting_for + owner, newest first) and the claim's
-- lookup both start from the subject; only service rows carry one.
create index if not exists idx_forge_creations_acting_for
	on forge_creations (acting_for, created_at desc)
	where acting_for is not null;
