-- Foreign-key index on microsoft_surface_events.user_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204134800_fk_index_microsoft_surface_events_user_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_microsoft_surface_events_user_id ON microsoft_surface_events (user_id);
