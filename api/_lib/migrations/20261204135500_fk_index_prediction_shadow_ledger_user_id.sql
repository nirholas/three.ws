-- Foreign-key index on prediction_shadow_ledger.user_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204135500_fk_index_prediction_shadow_ledger_user_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_prediction_shadow_ledger_user_id ON prediction_shadow_ledger (user_id);
