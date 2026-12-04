-- Foreign-key index on strategy_battle_entries.user_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204140800_fk_index_strategy_battle_entries_user_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_strategy_battle_entries_user_id ON strategy_battle_entries (user_id);
