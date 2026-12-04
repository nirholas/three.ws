-- Foreign-key index on knock_messages.companion_event_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204134400_fk_index_knock_messages_companion_event_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_knock_messages_companion_event_id ON knock_messages (companion_event_id);
