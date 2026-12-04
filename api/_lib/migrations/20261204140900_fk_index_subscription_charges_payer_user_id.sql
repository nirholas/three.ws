-- Foreign-key index on subscription_charges.payer_user_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204140900_fk_index_subscription_charges_payer_user_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_subscription_charges_payer_user_id ON subscription_charges (payer_user_id);
