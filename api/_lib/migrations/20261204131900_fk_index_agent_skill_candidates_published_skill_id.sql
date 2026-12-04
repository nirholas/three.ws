-- Foreign-key index on agent_skill_candidates.published_skill_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204131900_fk_index_agent_skill_candidates_published_skill_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_agent_skill_candidates_published_skill_id ON agent_skill_candidates (published_skill_id);
