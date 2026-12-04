-- Foreign-key index on subscription_checkouts.plan_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204141000_fk_index_subscription_checkouts_plan_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_subscription_checkouts_plan_id ON subscription_checkouts (plan_id);
