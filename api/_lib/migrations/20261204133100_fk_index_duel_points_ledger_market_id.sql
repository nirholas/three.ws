-- Foreign-key index on duel_points_ledger.market_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204133100_fk_index_duel_points_ledger_market_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_duel_points_ledger_market_id ON duel_points_ledger (market_id);
