-- Foreign-key index on home_satellite_codes.agent_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204134000_fk_index_home_satellite_codes_agent_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_home_satellite_codes_agent_id ON home_satellite_codes (agent_id);
