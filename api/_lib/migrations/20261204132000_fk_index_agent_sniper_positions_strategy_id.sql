-- Foreign-key index on agent_sniper_positions.strategy_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204132000_fk_index_agent_sniper_positions_strategy_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_agent_sniper_positions_strategy_id ON agent_sniper_positions (strategy_id);
