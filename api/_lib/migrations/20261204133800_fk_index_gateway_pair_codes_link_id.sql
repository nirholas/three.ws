-- Foreign-key index on gateway_pair_codes.link_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204133800_fk_index_gateway_pair_codes_link_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_gateway_pair_codes_link_id ON gateway_pair_codes (link_id);
