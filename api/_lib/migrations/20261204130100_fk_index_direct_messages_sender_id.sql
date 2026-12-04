-- Foreign-key index on direct_messages.sender_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204130100_fk_index_direct_messages_sender_id.sql
-- CONCURRENTLY so a large live table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_direct_messages_sender_id ON direct_messages (sender_id);
