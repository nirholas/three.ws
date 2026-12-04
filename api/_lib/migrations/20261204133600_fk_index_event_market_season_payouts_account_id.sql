-- Foreign-key index on event_market_season_payouts.account_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204133600_fk_index_event_market_season_payouts_account_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_event_market_season_payouts_account_id ON event_market_season_payouts (account_id);
