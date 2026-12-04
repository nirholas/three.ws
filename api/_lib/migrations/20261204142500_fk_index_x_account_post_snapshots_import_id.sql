-- Foreign-key index on x_account_post_snapshots.import_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204142500_fk_index_x_account_post_snapshots_import_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_x_account_post_snapshots_import_id ON x_account_post_snapshots (import_id);
