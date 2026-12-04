-- Foreign-key index on launcher_runs.agent_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204134500_fk_index_launcher_runs_agent_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_launcher_runs_agent_id ON launcher_runs (agent_id);
