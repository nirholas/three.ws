-- Foreign-key index on agora_activity.counterparty_citizen_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204132100_fk_index_agora_activity_counterparty_citizen_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_agora_activity_counterparty_citizen_id ON agora_activity (counterparty_citizen_id);
