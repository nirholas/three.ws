-- Foreign-key index on telegram_login_tokens.result_user_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204141800_fk_index_telegram_login_tokens_result_user_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_telegram_login_tokens_result_user_id ON telegram_login_tokens (result_user_id);
