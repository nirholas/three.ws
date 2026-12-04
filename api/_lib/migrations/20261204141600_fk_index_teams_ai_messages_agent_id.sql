-- Foreign-key index on teams_ai_messages.agent_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204141600_fk_index_teams_ai_messages_agent_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_teams_ai_messages_agent_id ON teams_ai_messages (agent_id);
