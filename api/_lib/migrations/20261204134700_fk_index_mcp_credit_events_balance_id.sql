-- Foreign-key index on mcp_credit_events.balance_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204134700_fk_index_mcp_credit_events_balance_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mcp_credit_events_balance_id ON mcp_credit_events (balance_id);
