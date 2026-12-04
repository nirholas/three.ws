-- Foreign-key index on event_market_entrant_notices.account_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204133200_fk_index_event_market_entrant_notices_account_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_event_market_entrant_notices_account_id ON event_market_entrant_notices (account_id);
