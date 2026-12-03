-- Post-quantum co-signatures on stored attestations (docs/security/post-quantum.md).
-- Apply: npm run db:status, then node scripts/apply-migrations.mjs --apply --file 20261203120000_pq_cosignatures.sql
-- Idempotent and additive: one nullable jsonb column per signed table, holding the
-- ML-DSA-87 co-signature { v, alg, kid, sig } that sits beside the ed25519
-- signature. Null means the row was signed classical-only (before the platform
-- key was configured, or before this change); npm run pq:backfill co-signs those
-- rows so PQ_COSIGN_REQUIRED=1 can be turned on without failing old records.
-- Writers: api/_lib/run-receipt-store.js, api/_lib/trust/hire-attestations.js.

ALTER TABLE run_receipts ADD COLUMN IF NOT EXISTS pq jsonb;
ALTER TABLE hire_attestations ADD COLUMN IF NOT EXISTS pq jsonb;
