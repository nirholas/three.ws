-- Foreign-key index on program_payouts.recipient_user_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204135700_fk_index_program_payouts_recipient_user_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_program_payouts_recipient_user_id ON program_payouts (recipient_user_id);
