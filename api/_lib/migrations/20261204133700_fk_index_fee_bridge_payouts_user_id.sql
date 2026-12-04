-- Foreign-key index on fee_bridge_payouts.user_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204133700_fk_index_fee_bridge_payouts_user_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_fee_bridge_payouts_user_id ON fee_bridge_payouts (user_id);
