-- Foreign-key index on team_scim_access_tokens.client_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204141500_fk_index_team_scim_access_tokens_client_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_team_scim_access_tokens_client_id ON team_scim_access_tokens (client_id);
