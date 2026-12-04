-- Foreign-key index on agent_mail_sends.message_row_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204131300_fk_index_agent_mail_sends_message_row_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_agent_mail_sends_message_row_id ON agent_mail_sends (message_row_id);
