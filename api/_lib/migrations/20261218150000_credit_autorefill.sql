-- Credits that refill themselves under a Coinbase mandate (api/_lib/credit-autorefill.js).
--
-- credit_autorefill: one row per person. The mandate is their standing approval
-- (a cap per charge and a cap per month, approved on Coinbase's page); the row
-- holds the threshold under which a refill is due and how much one adds.
-- refill_requested_at is set by a debit that takes the balance under the
-- threshold and cleared once a refill lands.
--
-- credit_autorefill_charges: one row per charge. The idempotency key is sent to
-- Coinbase on every call for that charge, and the payment session id is unique,
-- so credits land at most once per session. At most one charge per person is in
-- flight at a time (the partial unique index), so concurrent passes cannot
-- charge twice for one low balance.

create table if not exists credit_autorefill (
	user_id               uuid primary key references users(id) on delete cascade,
	mandate_id            text unique,
	status                text not null default 'pending_approval'
	                        check (status in ('pending_approval', 'active', 'paused', 'canceled', 'failed')),
	approval_url          text,
	threshold_usd         numeric(12, 2) not null check (threshold_usd >= 0),
	refill_usd            numeric(12, 2) not null check (refill_usd > 0),
	monthly_cap_usd       numeric(12, 2) not null check (monthly_cap_usd >= refill_usd),
	refill_requested_at   timestamptz,
	last_error            text,
	sandbox               boolean not null default false,
	approved_at           timestamptz,
	created_at            timestamptz not null default now(),
	updated_at            timestamptz not null default now()
);

create index if not exists credit_autorefill_due_idx
	on credit_autorefill (status, refill_requested_at);

create table if not exists credit_autorefill_charges (
	id                  uuid primary key,
	user_id             uuid not null references users(id) on delete cascade,
	mandate_id          text not null,
	idempotency_key     text not null unique,
	payment_session_id  text unique,
	amount_usd          numeric(12, 2) not null check (amount_usd > 0),
	status              text not null default 'pending'
	                      check (status in ('pending', 'authorized', 'captured', 'credited', 'declined', 'failed')),
	credit_ledger_id    uuid,
	error               text,
	created_at          timestamptz not null default now(),
	updated_at          timestamptz not null default now()
);

create unique index if not exists credit_autorefill_charges_one_open
	on credit_autorefill_charges (user_id)
	where status in ('pending', 'authorized', 'captured');

create index if not exists credit_autorefill_charges_user_idx
	on credit_autorefill_charges (user_id, created_at desc);
