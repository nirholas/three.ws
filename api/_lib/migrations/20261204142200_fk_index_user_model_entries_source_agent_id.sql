-- Foreign-key index on user_model_entries.source_agent_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204142200_fk_index_user_model_entries_source_agent_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_user_model_entries_source_agent_id ON user_model_entries (source_agent_id);
