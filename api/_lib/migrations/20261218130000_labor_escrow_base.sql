-- Labor-market jobs paid in USDC on Base through Base's AuthCaptureEscrow
-- (api/_lib/labor-escrow-base.js, api/_lib/labor-base-jobs.js).
--
-- The Solana leg is untouched: every existing case keeps rail = 'solana' (the
-- column default) and none of its columns change. A Base job is one
-- labor_base_jobs row (the terms the hirer signs) plus one labor_escrow_cases
-- row with rail = 'base', walking the same state machine and the same
-- hash-chained labor_escrow_events trail. Idempotent: safe to apply twice.
-- Mirrors ensureEscrowTables() in api/_lib/labor-escrow-ledger.js and
-- ensureBaseJobTables() in api/_lib/labor-base-jobs.js.

alter table labor_escrow_cases add column if not exists rail text not null default 'solana';
alter table labor_escrow_cases add column if not exists chain_id integer;
alter table labor_escrow_cases add column if not exists payment_info jsonb;
alter table labor_escrow_cases add column if not exists payment_hash text;
alter table labor_escrow_cases add column if not exists authorize_tx text;
alter table labor_escrow_cases add column if not exists capture_txs jsonb not null default '[]';
alter table labor_escrow_cases add column if not exists void_tx text;
alter table labor_escrow_cases add column if not exists refund_txs jsonb not null default '[]';
alter table labor_escrow_cases add column if not exists captured_units numeric(40,0) not null default 0;
alter table labor_escrow_cases add column if not exists refunded_units numeric(40,0) not null default 0;
alter table labor_escrow_cases add column if not exists base_lock_until timestamptz;

do $$ begin
	alter table labor_escrow_cases add constraint labor_escrow_cases_rail_chk check (rail in ('solana','base'));
exception when duplicate_object then null; end $$;

create unique index if not exists labor_escrow_cases_payment_hash
	on labor_escrow_cases (payment_hash) where payment_hash is not null;
create index if not exists labor_escrow_cases_base_open
	on labor_escrow_cases (state, updated_at) where rail = 'base' and paid_at is null;

create table if not exists labor_base_jobs (
	id uuid primary key default gen_random_uuid(),
	poster_agent_id uuid not null,
	poster_user_id uuid not null,
	worker_agent_id uuid not null,
	worker_user_id uuid,
	title text not null,
	spec text not null,
	chain_id integer not null,
	payer text not null,
	receiver text not null,
	operator text not null,
	budget_units numeric(40,0) not null check (budget_units > 0),
	milestones jsonb not null,
	payment_info jsonb not null,
	payment_hash text not null unique,
	evaluator_kind text not null default 'platform' check (evaluator_kind in ('platform','poster')),
	dispute_window_seconds integer not null default 86400,
	deadline_at timestamptz not null,
	sign_by timestamptz not null,
	worker_erc8004 jsonb,
	status text not null default 'awaiting_signature'
		check (status in ('awaiting_signature','funded','expired')),
	deliverable jsonb,
	delivered_at timestamptz,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);

create index if not exists labor_base_jobs_poster on labor_base_jobs (poster_agent_id, created_at desc);
create index if not exists labor_base_jobs_worker on labor_base_jobs (worker_agent_id, created_at desc);
