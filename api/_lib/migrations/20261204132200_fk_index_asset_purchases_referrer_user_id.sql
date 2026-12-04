-- Foreign-key index on asset_purchases.referrer_user_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204132200_fk_index_asset_purchases_referrer_user_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_asset_purchases_referrer_user_id ON asset_purchases (referrer_user_id);
