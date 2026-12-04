-- Foreign-key index on glance_widget_tokens.agent_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204133900_fk_index_glance_widget_tokens_agent_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_glance_widget_tokens_agent_id ON glance_widget_tokens (agent_id);
