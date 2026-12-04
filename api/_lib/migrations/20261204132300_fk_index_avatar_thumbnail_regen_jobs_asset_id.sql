-- Foreign-key index on avatar_thumbnail_regen_jobs.asset_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204132300_fk_index_avatar_thumbnail_regen_jobs_asset_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_avatar_thumbnail_regen_jobs_asset_id ON avatar_thumbnail_regen_jobs (asset_id);
