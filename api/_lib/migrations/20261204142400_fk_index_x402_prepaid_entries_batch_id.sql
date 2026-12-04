-- Foreign-key index on x402_prepaid_entries.batch_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204142400_fk_index_x402_prepaid_entries_batch_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_x402_prepaid_entries_batch_id ON x402_prepaid_entries (batch_id);
