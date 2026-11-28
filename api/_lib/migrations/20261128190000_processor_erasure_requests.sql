-- Migration: erasure requests owed to third-party processors after an account purge.
-- Apply: node scripts/apply-migrations.mjs --apply --file 20261128190000_processor_erasure_requests.sql
-- Idempotent.
--
-- GDPR Article 17(2) and Article 28: when an account is erased, the processors
-- that hold data about it must erase it too. PostHog holds product analytics
-- (events, person properties, session recordings) under the account id for
-- anyone who accepted analytics cookies.
--
-- api/_lib/account-purge.js inserts one row here, inside the purge transaction,
-- for each processor that may hold the account (processor, subject = the
-- processor's identifier for the person, which for PostHog is the account id
-- it was identified with). api/_lib/processor-erasure.js, run by
-- api/cron/purge-deleted-accounts.js, sends the deletion and DELETES the row
-- once the processor accepts it, so a completed request leaves nothing behind.
-- A row exists only while an erasure is still owed. It carries no foreign key:
-- it must outlive the users row it was written for.

create table if not exists processor_erasure_requests (
	id              bigserial   primary key,
	processor       text        not null,
	subject         text        not null,
	requested_at    timestamptz not null default now(),
	attempts        int         not null default 0,
	last_error      text,
	last_attempt_at timestamptz,
	unique (processor, subject)
);

create index if not exists processor_erasure_requests_queue_idx
	on processor_erasure_requests (processor, attempts, requested_at);
