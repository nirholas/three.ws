-- Foreign-key index on usage_events.api_key_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204130200_fk_index_usage_events_api_key_id.sql
-- CONCURRENTLY so a large live table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_usage_events_api_key_id ON usage_events (api_key_id);
