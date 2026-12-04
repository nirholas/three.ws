-- Foreign-key index on skill_ratings.skill_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204140600_fk_index_skill_ratings_skill_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_skill_ratings_skill_id ON skill_ratings (skill_id);
