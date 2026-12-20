-- Pay per reply for embedded agents (api/agents/[id]/reply.js,
-- api/_lib/embed-reply.js, api/_lib/embed-payouts.js; guide
-- docs/x402-batch-settlement.md, "Pay per reply").
--
-- A visitor pays each reply of an embedded agent over x402. The money lands in
-- the platform treasury (the route's payTo); the share an agent owner promised
-- to the site that embeds the agent is recorded here, per reply, and paid out
-- later through CDP Disbursements once the platform's Coinbase account is
-- configured. Until then shares only accrue.
--
--   embed_reply_sites     the sites an agent owner shares reply revenue with:
--                         host, share in basis points (capped in code), and
--                         where the share is paid (a Coinbase user id, or a USDC
--                         address on Base or on Solana).
--   embed_reply_payouts   one row per disbursement attempt for one site. The
--                         external reference is unique, so a retried run asks
--                         Coinbase for the same disbursement instead of a second.
--   embed_reply_charges   one row per paid reply. `charge_key` is unique: a
--                         batch-settlement voucher is keyed by its channel and
--                         new cumulative amount, an exact payment by its
--                         transaction, so a retried accrual never counts twice.
--
-- Idempotent: every statement is IF NOT EXISTS.

create table if not exists embed_reply_sites (
	id             bigserial primary key,
	agent_id       uuid not null references agent_identities(id) on delete cascade,
	host           text not null check (host = lower(host) and length(host) between 1 and 253),
	share_bps      integer not null check (share_bps between 0 and 10000),
	payout_kind    text not null check (payout_kind in ('coinbase_user', 'base', 'solana')),
	payout_target  text not null check (length(payout_target) between 1 and 128),
	created_by     uuid references users(id) on delete set null,
	created_at     timestamptz not null default now(),
	updated_at     timestamptz not null default now(),
	unique (agent_id, host)
);

create table if not exists embed_reply_payouts (
	id                     bigserial primary key,
	site_id                bigint not null references embed_reply_sites(id) on delete restrict,
	amount_atomics         numeric(39, 0) not null check (amount_atomics > 0),
	status                 text not null default 'pending'
	                       check (status in ('pending', 'submitted', 'succeeded', 'failed')),
	external_reference_id  text not null unique,
	disbursement_id        text unique,
	error                  text,
	created_at             timestamptz not null default now(),
	updated_at             timestamptz not null default now()
);

create index if not exists embed_reply_payouts_open_idx
	on embed_reply_payouts (status) where status in ('pending', 'submitted');

create table if not exists embed_reply_charges (
	id                   bigserial primary key,
	charge_key           text not null unique,
	agent_id             uuid not null,
	site_id              bigint references embed_reply_sites(id) on delete set null,
	site_host            text,
	payer                text not null,
	network              text not null,
	scheme               text not null,
	amount_atomics       numeric(39, 0) not null check (amount_atomics > 0),
	site_share_bps       integer not null default 0 check (site_share_bps between 0 and 10000),
	site_share_atomics   numeric(39, 0) not null default 0 check (site_share_atomics >= 0),
	payout_id            bigint references embed_reply_payouts(id) on delete set null,
	created_at           timestamptz not null default now()
);

create index if not exists embed_reply_charges_agent_payer_idx
	on embed_reply_charges (agent_id, payer, created_at desc);
create index if not exists embed_reply_charges_unpaid_idx
	on embed_reply_charges (site_id) where payout_id is null and site_share_atomics > 0;
