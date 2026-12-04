-- Foreign-key index on revenue_reinvest_runs.agent_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204140100_fk_index_revenue_reinvest_runs_agent_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revenue_reinvest_runs_agent_id ON revenue_reinvest_runs (agent_id);
