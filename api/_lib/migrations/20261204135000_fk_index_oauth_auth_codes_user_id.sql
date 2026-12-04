-- Foreign-key index on oauth_auth_codes.user_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204135000_fk_index_oauth_auth_codes_user_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_oauth_auth_codes_user_id ON oauth_auth_codes (user_id);
