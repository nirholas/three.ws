-- Foreign-key index on agent_knowledge_jobs.doc_id for fast parent deletes and joins.
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261204130500_fk_index_agent_knowledge_jobs_doc_id.sql
-- CONCURRENTLY so a busy table keeps accepting writes. It must stay the only
-- statement in this file (it cannot run inside a transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_agent_knowledge_jobs_doc_id ON agent_knowledge_jobs (doc_id);
