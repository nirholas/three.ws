-- Foreign-key index on human_task_submissions.claim_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204134300_fk_index_human_task_submissions_claim_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_human_task_submissions_claim_id ON human_task_submissions (claim_id);
